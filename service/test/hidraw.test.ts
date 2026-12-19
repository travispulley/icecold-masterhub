// The real Transport against harmless character devices instead of hidraw nodes: a temp sysfs whose directory names
// are `null` and `full`, so the node is /dev/null (accepts writes, reads end of file) or /dev/full (every write fails).
// Nothing here opens /dev/hidraw*, so the MasterHub is untouched.
import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { TIMINGS } from "../src/constants";
import { Modules } from "../src/modules";
import { busTimeReport, commitReport, imageReports, lightReport, modeReport } from "../src/protocol/reports";
import { startService } from "../src/service";
import { createHidrawTransport } from "../src/transport/hidraw";
import { Refused, type Attached, type TransportListener } from "../src/transport/types";

const timings = { ...TIMINGS, rescanMs: 20, inputPollMs: 5 };

function sysfs(devs: Record<string, [string, string]>): string {
  const root = mkdtempSync(`${tmpdir()}/hidraw-`);
  for (const [name, [product, uniq]] of Object.entries(devs)) {
    mkdirSync(`${root}/${name}/device`, { recursive: true });
    writeFileSync(`${root}/${name}/device/uevent`, `HID_ID=0003:00002516:0000${product}\nHID_UNIQ=${uniq}\n`);
  }
  return root;
}

type Options = Parameters<typeof createHidrawTransport>[0];

function setup(root: string, t2: Partial<typeof timings> = {}, more: Partial<Options> = {}) {
  const logs: string[] = [], joined: Attached[] = [], left: string[] = [];
  const t = createHidrawTransport({ log: (l) => logs.push(l), timings: { ...timings, ...t2 }, root, ...more });
  const listener: TransportListener = { joined: (m) => joined.push(m), left: (id) => left.push(id), input: () => {} };
  const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await Bun.sleep(5); expect(f()).toBe(true); };
  return { t, logs, joined, left, listener, until };
}

test("a node found by the scan joins; the guard refuses and logs, and accepted reports are written", async () => {
  const root = sysfs({ null: ["01f6", "MHBS01"], zero: ["0299", "STRANGER"] });
  const { t, logs, joined, left, listener, until } = setup(root);
  await t.start(listener);
  await until(() => joined.length === 1);
  expect(joined).toEqual([{ id: "/dev/null#1", kind: "base", serial: "MHBS01", port: null }]); // a made-up device with no USB path behind it
  await Bun.sleep(80); // several scans: the unknown product is logged once, the known node is not opened twice
  expect(logs.filter((l) => l.startsWith("ignored unknown product"))).toEqual(["ignored unknown product 0299 serial=STRANGER"]);
  expect(joined.length).toBe(1);

  const id = joined[0].id;
  await t.write(id, [lightReport("base", 0, "brightness", 10)]);
  expect(logs.filter((l) => l.startsWith("refused"))).toEqual([]);

  const never = new Uint8Array(64); never[0] = 0x02; never[1] = 0x2f; // orientation calibration: writes flash
  await t.write(id, [never]); // dropped, still resolves
  await t.setFeature(id, Uint8Array.of(0x03, 0x34, 0x28)); // M0 takes no SET: dropped
  await expect(t.getFeature(id, 0x32)).rejects.toThrow(/refused GET/);
  expect(logs.filter((l) => l.startsWith("refused"))).toEqual([
    expect.stringMatching(/^refused base 02 2f 00 00 00 00 00 00: /),
    expect.stringMatching(/^refused base set 03 34 28: /),
    expect.stringMatching(/^refused base get 32: /),
  ]);

  // An allowed GET reaches the ioctl, which /dev/null does not implement: ENOTTY (25).
  await expect(t.getFeature(id, 0x2e)).rejects.toThrow(/errno 25/);

  rmSync(`${root}/null`, { recursive: true });
  await until(() => left.length === 1);
  expect(left).toEqual([id]);
  await expect(t.write(id, [lightReport("base", 0, "brightness", 10)])).rejects.toThrow(/gone/);
  await t.stop();
});

test("a failed write closes the Module, announces it and rejects", async () => {
  const root = sysfs({ full: ["0202", "MHKB03"] });
  // /dev/full reads zeros forever, so the input poll must not run (a real hidraw node answers EAGAIN).
  const { t, joined, left, listener, until } = setup(root, { inputPollMs: 3_600_000 });
  await t.start(listener);
  await until(() => joined.length === 1);
  await expect(t.write(joined[0].id, [lightReport("knob", "all", "brightness", 4)])).rejects.toThrow();
  expect(left).toEqual([joined[0].id]);
  await t.stop();
});

test("a node that goes away and comes back rejoins under a new id", async () => {
  const root = sysfs({ null: ["01f6", "A"] });
  const { t, joined, left, listener, until } = setup(root);
  await t.start(listener);
  await until(() => joined.length === 1);
  rmSync(`${root}/null`, { recursive: true });
  await until(() => left.length === 1);
  mkdirSync(`${root}/null/device`, { recursive: true });
  writeFileSync(`${root}/null/device/uevent`, "HID_ID=0003:00002516:000001F6\nHID_UNIQ=A\n");
  await until(() => joined.length === 2);
  expect(joined.map((j) => j.id)).toEqual(["/dev/null#1", "/dev/null#2"]);
  await t.stop();
});

test("each attachment has its own guard: software mode on one Key module never unlocks a GET to another", async () => {
  // Two Key-product nodes (/dev/full and /dev/null). The feature ioctl is faked to succeed, since no other node accepts it.
  const root = sysfs({ full: ["01fe", "KEY-B"], null: ["01fe", "KEY-A"] });
  const calls: string[] = [];
  const { t, logs, joined, left, listener, until } = setup(root, { inputPollMs: 3_600_000 }, { ioctl: (_fd, _request, buf) => { calls.push(buf[0] === 0x03 ? "set" : "get"); return 32; } });
  await t.start(listener);
  await until(() => joined.length === 2);
  const a = joined.find((j) => j.serial === "KEY-A")!.id, b = joined.find((j) => j.serial === "KEY-B")!.id;
  const software = modeReport("key", true);

  await t.setFeature(a, software);
  await t.getFeature(a, 0x3b); // A is in software mode: allowed
  await expect(t.getFeature(b, 0x3b)).rejects.toThrow(/refused GET/); // B never got a mode SET

  // A is unplugged and replugged while B stays open: the new attachment is in hardware mode, so no GET.
  rmSync(`${root}/null`, { recursive: true });
  await until(() => left.includes(a));
  mkdirSync(`${root}/null/device`, { recursive: true });
  writeFileSync(`${root}/null/device/uevent`, "HID_ID=0003:00002516:000001FE\nHID_UNIQ=KEY-A\n");
  await until(() => joined.length === 3);
  await expect(t.getFeature(joined[2].id, 0x3b)).rejects.toThrow(/refused GET/);
  expect(calls).toEqual(["set", "get"]); // only A's own SET and GET reached the ioctl
  expect(logs.filter((l) => l.startsWith("refused"))).toHaveLength(2);
  await t.stop();
});

test("an image write with a malformed middle chunk sends nothing", async () => {
  const root = sysfs({ null: ["01fe", "KEY-A"] });
  const { t, logs, joined, listener, until } = setup(root);
  await t.start(listener);
  await until(() => joined.length === 1);
  const chunks = imageReports("key", new Uint8Array(312 * 3).fill(1));
  expect(chunks).toHaveLength(3);
  const bad = chunks.map((c) => c.slice());
  bad[1][4] = 0x39; bad[1][5] = 0x01; // chunk length 313, over 312
  bad[2][4] = 0x39; bad[2][5] = 0x01; // and the last chunk too: a per-report check would log two refusals, a whole-image one logs one
  await t.write(joined[0].id, bad);
  const refused = logs.filter((l) => l.startsWith("refused"));
  expect(refused).toEqual([expect.stringMatching(/^refused key 02 35 01 00 39 01 00 00: image chunk carries 313 bytes/)]);
  await t.write(joined[0].id, chunks); // the good image goes through
  expect(logs.filter((l) => l.startsWith("refused"))).toHaveLength(1);
  await t.stop();
});

test("a node that refuses access is retried on every scan for as long as it exists, logged once, and joins once readable", async () => {
  // At boot the seat's ACL lands seconds after the Service starts: a mode-000 file stands in for the node until then.
  const root = sysfs({ hidraw7: ["01f6", "MHBS01"] });
  const dev = mkdtempSync(`${tmpdir()}/dev-`);
  writeFileSync(`${dev}/hidraw7`, "");
  chmodSync(`${dev}/hidraw7`, 0o000);
  const { t, logs, joined, listener, until } = setup(root, { accessQuietMs: 30 }, { dev });
  await t.start(listener);
  await Bun.sleep(200); // many scans, well past the quiet time
  expect(joined).toEqual([]);
  expect(logs).toEqual([`cannot open ${dev}/hidraw7 (base): EACCES`]);
  chmodSync(`${dev}/hidraw7`, 0o600); // the ACL lands
  await until(() => joined.length === 1);
  expect(joined[0]).toMatchObject({ kind: "base", serial: "MHBS01" });
  expect(logs).toHaveLength(1);
  await t.stop();
});

test("a feature call that holds the Worker for 300 ms leaves the event loop free", async () => {
  const root = sysfs({ null: ["01fe", "KEY-A"] });
  const { t, joined, listener, until } = setup(root, {}, { featureWorker: new URL("./fixtures/slow-feature-worker.ts", import.meta.url) });
  await t.start(listener);
  await until(() => joined.length === 1);
  let last = performance.now(), worst = 0, ticks = 0;
  const tick = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; ticks++; }, 5);
  const began = performance.now();
  await t.setFeature(joined[0].id, modeReport("key", true));
  const took = performance.now() - began, during = ticks;
  await Bun.sleep(20); // one more tick after the call, so a held-up loop shows as one long gap
  clearInterval(tick);
  expect(took).toBeGreaterThanOrEqual(300);
  expect(during).toBeGreaterThan(20); // a 5 ms timer ticks about 60 times in 300 ms; run inline, the call would let it tick none
  expect(worst).toBeLessThan(50);
  await t.stop();
});

test("a feature Worker that cannot load fails startService loudly, and no node is opened", async () => {
  const root = sysfs({ null: ["01f6", "MHBS01"] });
  const logs: string[] = [];
  const transport = createHidrawTransport({ log: (l) => logs.push(l), timings, root, featureWorker: new URL("./fixtures/broken-feature-worker.ts", import.meta.url) });
  await expect(startService({ transport, port: 0, timings, log: (l) => logs.push(l) })).rejects.toThrow(/feature Worker failed:[^]*no libc in this Worker/);
  await Bun.sleep(3 * timings.rescanMs);
  expect(logs.filter((l) => !l.startsWith("applets"))).toEqual([]); // no scan ran: nothing joined (the Applet host's lines aside)
});

test("a node closed after a failure is reopened rescanMs later, then twice as long each time, up to reopenMaxMs", async () => {
  const root = sysfs({ full: ["0202", "MHKB03"] }); // every write to /dev/full fails
  const { t, logs, joined, listener, until } = setup(root, { inputPollMs: 3_600_000, rescanMs: 20, reopenMaxMs: 80 });
  await t.start(listener);
  const reopened = () => logs.filter((l) => l.startsWith("reopening"));
  const failedAt: number[] = [];
  const failNext = async () => {
    const i = failedAt.length;
    await until(() => joined.length === i + 1);
    if (i > 0) expect(performance.now() - failedAt[i - 1]).toBeGreaterThanOrEqual([20, 40, 80, 80, 80][i - 1] - 1);
    await expect(t.write(joined[i].id, [lightReport("knob", "all", "brightness", 4)])).rejects.toThrow();
    failedAt.push(performance.now());
  };
  for (let i = 0; i < 6; i++) await failNext();
  expect(reopened()).toEqual([20, 40, 80, 80, 80].map((ms) => `reopening /dev/full (knob), ${ms} ms after it failed`));
  // An attachment that lasted reopenMaxMs before it failed starts again from rescanMs.
  await until(() => joined.length === 7);
  await Bun.sleep(100);
  await expect(t.write(joined[6].id, [lightReport("knob", "all", "brightness", 4)])).rejects.toThrow();
  await until(() => joined.length === 8);
  expect(reopened().slice(5)).toEqual(["reopening /dev/full (knob), 80 ms after it failed", "reopening /dev/full (knob), 20 ms after it failed"]);
  await t.stop();
});

test("each attachment carries its USB port path, read from where sysfs keeps the device: two MasterHubs, two Key modules on one", async () => {
  // A made-up tree in the shape of the kernel's: class/<node> holds a `device` link into devices/.../<port>/<port>:1.0/<hid id>,
  // and the last folder on that path named as a USB device is the Module's own. The nodes are /dev/null, so nothing is a hidraw device.
  const top = mkdtempSync(`${tmpdir()}/hidraw-`), root = `${top}/class`, dev = `${top}/dev`;
  mkdirSync(root); mkdirSync(dev);
  const plug = (node: string, product: string, uniq: string, port: string) => {
    const hubs = port.split(".").map((_, i, parts) => parts.slice(0, i + 1).join("."));
    const device = `${top}/devices/pci0000:00/0000:00:14.0/usb${port.split("-")[0]}/${hubs.join("/")}/${port}:1.0/0003:2516:${product.toUpperCase()}.00${node.length}`;
    mkdirSync(device, { recursive: true });
    writeFileSync(`${device}/uevent`, `HID_ID=0003:00002516:0000${product}\nHID_UNIQ=${uniq}\n`);
    mkdirSync(`${root}/${node}`);
    symlinkSync(device, `${root}/${node}/device`);
    symlinkSync("/dev/null", `${dev}/${node}`);
  };
  plug("a", "01f6", "BASE-1", "3-4.1.4.4");
  plug("b", "01fe", "KEY-1", "3-4.1.1.3");
  plug("c", "01fe", "KEY-2", "3-4.1.2.1");
  plug("d", "01f6", "BASE-2", "1-2.3.1.4.4");
  plug("e", "0206", "", "1-2.3.1.1.1"); // a Dial that reports no serial
  const { t, joined, listener, until } = setup(root, {}, { dev });
  await t.start(listener);
  await until(() => joined.length === 5);
  expect(joined.map(({ kind, serial, port }) => [kind, serial, port])).toEqual([
    ["base", "BASE-1", "3-4.1.4.4"], ["key", "KEY-1", "3-4.1.1.3"], ["key", "KEY-2", "3-4.1.2.1"], ["base", "BASE-2", "1-2.3.1.4.4"], ["dial", "", "1-2.3.1.1.1"],
  ]);
  // The names and seats the Service makes of them.
  const names = new Modules();
  const named = joined.map((m) => names.claim(m.kind, m.serial, m.port).name);
  expect(named).toEqual(["base", "key", "key2", "base2", "dial"]);
  expect(named.map((n) => names.seat(n))).toEqual([
    { hub: "base", pad: "1.4.4" }, { hub: "base", pad: "1.1.3" }, { hub: "base", pad: "1.2.1" }, { hub: "base2", pad: "1.4.4" }, { hub: "base2", pad: "1.1.1" },
  ]);
  expect(names.binding("dial")).toEqual({ serial: null, port: "1-2.3.1.1.1" }); // bound by its port
  await t.stop();
});

test("a report of every LED its own is refused to a Module that never answered as open firmware, and never written", async () => {
  const root = sysfs({ null: ["01f6", "MHBS01"] });
  const { t, logs, joined, listener, until } = setup(root);
  await t.start(listener);
  await until(() => joined.length === 1);
  // not written, and not counted as written: the write rejects, saying it was refused, so whoever sent it does not take the Module to hold it
  await expect(t.write(joined[0].id, [commitReport("now")])).rejects.toBeInstanceOf(Refused);
  await expect(t.write(joined[0].id, [busTimeReport("ask")])).rejects.toThrow("output 02 82 is for a Module on the open firmware, and this one has not said it is");
  await t.write(joined[0].id, [(() => { const r = new Uint8Array(64); r.set([0x02, 0x2f]); return r; })()]); // any other refused report is dropped and the write resolves, as ever
  expect(logs.filter((l) => l.startsWith("refused"))).toEqual([
    "refused base 02 85 01 00 00 00 00 00: output 02 85 is for a Module on the open firmware, and this one has not said it is",
    "refused base 02 82 00 00 00 00 00 00: output 02 82 is for a Module on the open firmware, and this one has not said it is",
    expect.stringMatching(/^refused base 02 2f /),
  ]);
  await t.stop();
});
