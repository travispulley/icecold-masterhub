/**
 * Spike: can Bun do what the Service needs on a hidraw node?
 *
 *     bun probes/bun-hidraw.ts
 *
 * Part 1, Key module only. Sends exactly three reports, in this order:
 *   feature SET 03 3a 01   software mode            (HIDIOCSFEATURE)
 *   feature GET 3b         Key geometry             (HIDIOCGFEATURE)
 *   feature SET 03 3a 00   hand back, in `finally`  (HIDIOCSFEATURE)
 * and reads input report 1 for a few seconds in between. The GET goes out only
 * while `softwareMode` is true: a GET to a Key or Dial module in hardware mode
 * wedges it (docs/protocol.md).
 * No output report is written.
 *
 * Part 2, all five Modules, read-only (O_RDONLY, nothing sent): many small
 * reads on five nodes at once, three ways.
 */

import { dlopen, FFIType, ptr, read as peek } from "bun:ffi";
import { closeSync, constants, openSync, read as fsRead, readdirSync, readFileSync } from "node:fs";

const VENDOR = 0x2516;
const MODULES: Record<number, string> = { 0x01f6: "base", 0x01fe: "key", 0x0200: "fader", 0x0202: "knob", 0x0204: "roller", 0x0206: "dial" };

// The only feature SETs this file can send, and the only GET.
const SOFTWARE_MODE = Uint8Array.of(0x03, 0x3a, 0x01);
const HARDWARE_MODE = Uint8Array.of(0x03, 0x3a, 0x00);
const KEY_GEOMETRY = 0x3b;
const FEATURE_LEN = 32;

// _IOC(_IOC_READ|_IOC_WRITE, 'H', nr, len). Above 2^31, so the ioctl request is declared u64.
const hidioc = (nr: number, len: number) => ((3 << 30) | (len << 16) | (0x48 << 8) | nr) >>> 0;
const HIDIOCSFEATURE = (len: number) => hidioc(0x06, len);
const HIDIOCGFEATURE = (len: number) => hidioc(0x07, len);

const POLLIN = 0x0001;
const EAGAIN = 11;

const libc = dlopen("libc.so.6", {
  // ioctl is variadic; on x86-64 and aarch64 Linux a fixed (int, unsigned long, void*) call matches.
  ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
  read: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
  poll: { args: [FFIType.ptr, FFIType.u64, FFIType.i32], returns: FFIType.i32 },
  __errno_location: { args: [], returns: FFIType.ptr },
}).symbols;

const errno = () => peek.i32(libc.__errno_location()!, 0);
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");
const now = () => performance.now();

/** Module name -> /dev/hidrawN, found by vendor and product id (as probes/mh.py does). */
function findNodes(): Record<string, string> {
  const found: Record<string, string> = {};
  for (const dev of readdirSync("/sys/class/hidraw").sort()) {
    const m = readFileSync(`/sys/class/hidraw/${dev}/device/uevent`, "utf8").match(/^HID_ID=\w+:(\w+):(\w+)$/m);
    if (!m) continue;
    const [vendor, product] = [parseInt(m[1], 16), parseInt(m[2], 16)];
    if (vendor === VENDOR && product in MODULES) found[MODULES[product]] = `/dev/${dev}`;
  }
  return found;
}

function setFeature(fd: number, report: Uint8Array): number {
  if (report !== SOFTWARE_MODE && report !== HARDWARE_MODE) throw new Error("only the software-mode reports are allowed");
  const buf = new Uint8Array(FEATURE_LEN); // zero padded, report id in byte 0
  buf.set(report);
  const n = libc.ioctl(fd, HIDIOCSFEATURE(buf.length), ptr(buf));
  if (n < 0) throw new Error(`HIDIOCSFEATURE ${hex(report)} failed, errno ${errno()}`);
  return n;
}

function getFeature(fd: number, reportId: number): Uint8Array {
  if (reportId !== KEY_GEOMETRY) throw new Error("only the Key geometry GET is allowed");
  const buf = new Uint8Array(FEATURE_LEN);
  buf[0] = reportId; // the kernel takes the report id from byte 0 and fills the buffer
  const n = libc.ioctl(fd, HIDIOCGFEATURE(buf.length), ptr(buf));
  if (n < 0) throw new Error(`HIDIOCGFEATURE ${reportId.toString(16)} failed, errno ${errno()}`);
  console.log(`  ioctl returned ${n}`);
  return buf;
}

/** One non-blocking read through libc. null = nothing waiting (EAGAIN). */
const scratch = new Uint8Array(512);
function readReport(fd: number): Uint8Array | null {
  const n = Number(libc.read(fd, ptr(scratch), scratch.length));
  if (n < 0) {
    const e = errno();
    if (e === EAGAIN) return null;
    throw new Error(`read failed, errno ${e}`);
  }
  // Trim to the declared payload: 01 tag len16le payload
  const want = n >= 4 ? 4 + (scratch[2] | (scratch[3] << 8)) : n;
  return scratch.slice(0, Math.min(n, want));
}

/** poll(2) over the fds; returns the indexes that are readable. timeoutMs 0 never blocks. */
function pollReadable(fds: number[], timeoutMs: number): number[] {
  const pfds = new Uint8Array(8 * fds.length); // struct pollfd { int fd; short events; short revents; }
  const view = new DataView(pfds.buffer);
  fds.forEach((fd, i) => {
    view.setInt32(i * 8, fd, true);
    view.setInt16(i * 8 + 4, POLLIN, true);
  });
  const n = libc.poll(ptr(pfds), fds.length, timeoutMs);
  if (n < 0) throw new Error(`poll failed, errno ${errno()}`);
  return fds.map((_, i) => i).filter((i) => view.getInt16(i * 8 + 6, true) & POLLIN);
}

// ---------------------------------------------------------------- part 1: Key module

async function keyModule(path: string) {
  console.log(`\n== Part 1: Key module at ${path}`);
  const fd = openSync(path, constants.O_RDWR | constants.O_NONBLOCK);
  let softwareMode = false;
  const handBack = () => {
    // Always sent, even if the software-mode SET threw part-way: a repeated hardware-mode SET is harmless.
    softwareMode = false;
    const n = setFeature(fd, HARDWARE_MODE);
    console.log(`SET ${hex(HARDWARE_MODE)} (hardware mode) -> ioctl returned ${n}`);
  };
  const onSignal = () => {
    try { handBack(); } finally { process.exit(130); }
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    const n = setFeature(fd, SOFTWARE_MODE);
    softwareMode = true;
    console.log(`SET ${hex(SOFTWARE_MODE)} (software mode) -> ioctl returned ${n}`);
    await Bun.sleep(600); // same settle as probes/panel.py

    if (!softwareMode) throw new Error("refusing a feature GET outside software mode");
    console.log(`GET ${KEY_GEOMETRY.toString(16)} (Key geometry)`);
    const geometry = getFeature(fd, KEY_GEOMETRY);
    console.log(`  bytes: ${hex(geometry)}`);

    // Input: poll(timeout 0) from a timer, so the event loop stays free.
    const seconds = 3;
    let reports = 0, ticks = 0;
    const start = now();
    while (now() - start < seconds * 1000) {
      ticks++;
      if (pollReadable([fd], 0).length) {
        for (let r = readReport(fd); r; r = readReport(fd)) {
          reports++;
          console.log(`  ${((now() - start) / 1000).toFixed(3)} in ${hex(r)}`);
        }
      }
      await Bun.sleep(5);
    }
    console.log(`input: ${reports} reports in ${seconds} s over ${ticks} poll ticks (nobody pressed a Key: 0 is expected)`);
    console.log("output: not exercised (no fixed proven-harmless output report exists for the Key module)");
  } finally {
    try {
      handBack();
    } finally {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      closeSync(fd);
    }
  }
}

// ---------------------------------------------------------------- part 2: five nodes, read-only

async function fiveNodes(nodes: Record<string, string>) {
  const names = Object.keys(nodes);
  console.log(`\n== Part 2: ${names.length} nodes read-only: ${names.join(", ")}`);
  const seen: Record<string, number> = Object.fromEntries(names.map((n) => [n, 0]));
  const drain = (fds: number[], ready: number[], last: Record<string, string>, start: number) => {
    for (const i of ready) {
      for (let r = readReport(fds[i]); r; r = readReport(fds[i])) {
        seen[names[i]]++;
        const h = hex(r);
        if (last[names[i]] !== h) console.log(`  ${((now() - start) / 1000).toFixed(3)} ${names[i].padEnd(5)} in ${h}`);
        last[names[i]] = h;
      }
    }
  };

  // A. One poll(2) over all five, timeout 0, from a 2 ms timer. Measures how late the timer runs.
  {
    const fds = names.map((n) => openSync(nodes[n], constants.O_RDONLY | constants.O_NONBLOCK));
    const start = now();
    let ticks = 0, worstLag = 0, pollCost = 0, prev = start;
    const last: Record<string, string> = {};
    while (now() - start < 3000) {
      const t0 = now();
      worstLag = Math.max(worstLag, t0 - prev - 2);
      const ready = pollReadable(fds, 0);
      pollCost += now() - t0;
      drain(fds, ready, last, start);
      ticks++;
      prev = now();
      await Bun.sleep(2);
    }
    fds.forEach(closeSync);
    console.log(`A. poll(timeout 0) on a 2 ms timer: ${ticks} ticks in 3 s, mean poll ${(pollCost / ticks * 1000).toFixed(1)} us, worst timer lateness ${worstLag.toFixed(2)} ms, reports ${JSON.stringify(seen)}`);
  }

  // B. One poll(2) that blocks up to 100 ms. Works, but nothing else in the process runs meanwhile.
  {
    for (const n of names) seen[n] = 0;
    const fds = names.map((n) => openSync(nodes[n], constants.O_RDONLY | constants.O_NONBLOCK));
    const start = now();
    let calls = 0, timerRan = 0;
    const timer = setInterval(() => timerRan++, 10);
    const last: Record<string, string> = {};
    while (now() - start < 2000) {
      drain(fds, pollReadable(fds, 100), last, start);
      calls++;
      await Promise.resolve(); // microtask only: timers get no turn
    }
    clearInterval(timer);
    fds.forEach(closeSync);
    console.log(`B. blocking poll(100 ms) on the main thread: ${calls} calls in 2 s, reports ${JSON.stringify(seen)}; a 10 ms timer ran ${timerRan} times meanwhile (200 if the loop were free)`);
  }

  // C. One reader per node: node:fs async read on a blocking fd (thread pool).
  {
    for (const n of names) seen[n] = 0;
    const fds = names.map((n) => openSync(nodes[n], constants.O_RDONLY));
    const start = now();
    let stop = false, timerRan = 0, errors = 0;
    const timer = setInterval(() => timerRan++, 10);
    const pending = new Set<string>();
    names.forEach((name, i) => {
      const buf = new Uint8Array(512);
      const next = () => {
        pending.add(name);
        fsRead(fds[i], buf, 0, buf.length, null, (err, n) => {
          pending.delete(name);
          if (err) { errors++; console.log(`  ${name} read error: ${err.message}`); return; }
          seen[name]++;
          if (seen[name] <= 2) console.log(`  ${((now() - start) / 1000).toFixed(3)} ${name.padEnd(5)} in ${hex(buf.subarray(0, Math.min(n, 4 + (buf[2] | (buf[3] << 8)))))}`);
          if (!stop) next();
        });
      };
      next();
    });
    await Bun.sleep(2000);
    stop = true;
    clearInterval(timer);
    console.log(`C. fs.read per node on blocking fds: reports ${JSON.stringify(seen)}, errors ${errors}; a 10 ms timer ran ${timerRan} times in 2 s; reads still parked at the end: ${[...pending].join(", ") || "none"}`);
    // A parked blocking read cannot be cancelled and close() does not wake it: leave the fds to process exit.
    return pending.size;
  }
}

const nodes = findNodes();
console.log(`bun ${Bun.version} on ${process.platform}/${process.arch}`);
console.log("nodes:", nodes);
if (!nodes.key) throw new Error("no Key module (2516:01fe) found");
console.log(`HIDIOCSFEATURE(32) = 0x${HIDIOCSFEATURE(32).toString(16)}, HIDIOCGFEATURE(32) = 0x${HIDIOCGFEATURE(32).toString(16)}`);

await keyModule(nodes.key);
const parked = await fiveNodes(nodes);
console.log(`\ndone${parked ? ` (${parked} parked reads: exiting with process.exit)` : ""}`);
process.exit(0);
