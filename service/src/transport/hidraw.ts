// The real Transport: Linux hidraw through bun:ffi, behind the safety guard.
// Input is a zero-timeout poll on a timer; output writes go through the libuv thread pool (node:fs), chained per fd
// so they stay in order; the feature ioctls run in a Worker (features.ts), one at a time per fd. No call here can block the event loop for long.
// Run only against the real MasterHub by Task 10's checks; tests never open a hidraw node.
import { closeSync, constants, openSync, write as fsWrite } from "node:fs";
import type { Timings } from "../constants";
import type { Kind } from "../messages";
import { hex } from "../protocol/reports";
import { inlineFeatures, startFeatureWorker, type FeatureCalls, type Ioctl } from "./features";
import { createGuard, type Guard } from "./guard";
import { EAGAIN, EINTR, errno, HIDIOCGFEATURE, HIDIOCSFEATURE, POLLERR, POLLHUP, POLLIN, POLLNVAL, pollNow, readInto } from "./libc";
import { findModules, type Found } from "./sysfs";
import { Refused, type Transport, type TransportListener } from "./types";

const FEATURE_LEN = 32;

interface Open {
  id: string;
  node: string;
  kind: Kind;
  fd: number;
  openedAt: number;
  /** One guard per attachment: its mode and Lighting window start fresh on every open and are never shared with another node of the kind. */
  guard: Guard;
  closed: boolean;
  /** Tail of this fd's write chain; never rejects. */
  chain: Promise<void>;
  /** Tail of this fd's feature calls; never rejects. Each call waits for the one before, so the guard sees every SET's outcome before it checks the next call. */
  features: Promise<void>;
}

/** A node that cannot be opened (EACCES, say): when it first refused, and whether that was logged. It is retried on every scan. */
interface Refusal { since: number; logged: boolean }

/** A node closed after a failure while still in sysfs: not reopened before `at`; `delay` doubles with each failure. */
interface Backoff { at: number; delay: number; tried: boolean }

export interface HidrawOptions {
  log: (l: string) => void;
  timings: Timings;
  /** Test-only: the sysfs class directory and the directory its nodes live in, in place of /sys/class/hidraw and /dev. */
  root?: string;
  dev?: string;
  /** Test-only: runs on the main thread in place of the feature Worker (nothing else can make a feature SET succeed on a non-hidraw node). */
  ioctl?: Ioctl;
  /** Test-only: the Worker script that makes the feature ioctls. */
  featureWorker?: URL;
}

export function createHidrawTransport(o: HidrawOptions): Transport {
  const { log, timings } = o;
  const byId = new Map<string, Open>();
  const byNode = new Map<string, Open>();
  const refusals = new Map<string, Refusal>(); // by node
  const backoffs = new Map<string, Backoff>(); // by node
  const ignored = new Set<string>(); // nodes of an unknown product, already logged
  const closing = new Set<Promise<void>>(); // fds waiting for their calls to settle before they are closed
  let calls: FeatureCalls | undefined;
  let listener: TransportListener | undefined;
  let seq = 0;
  let timers: ReturnType<typeof setInterval>[] = [];
  let pollFds = new Uint8Array(0); // struct pollfd array over `polled`, rebuilt when the open set changes
  let polled: Open[] = [];
  let dirty = true;
  let pollFailLogged = false;
  const scratch = new Uint8Array(512);

  const gone = (id: string) => new Error(`Module ${id} is gone`);

  /**
   * Drops a Module: out of the poll set now; its fd is closed once its writes and feature calls have settled, so none of
   * them meets a closed fd, or a reused one. A `failure` close of a node still in sysfs backs off before reopening it:
   * rescanMs, then double each time up to reopenMaxMs; an attachment that lasted reopenMaxMs starts again from rescanMs.
   */
  function close(m: Open, announce: boolean, failure = false): void {
    if (m.closed) return;
    m.closed = true;
    byId.delete(m.id);
    byNode.delete(m.node);
    dirty = true;
    if (failure) {
      const now = performance.now();
      const last = backoffs.get(m.node);
      const delay = last && now - m.openedAt < timings.reopenMaxMs ? Math.min(last.delay * 2, timings.reopenMaxMs) : timings.rescanMs;
      backoffs.set(m.node, { at: now + delay, delay, tried: false });
    }
    const done = Promise.all([m.chain, m.features]).then(() => { try { closeSync(m.fd); } catch { /* already gone */ } });
    closing.add(done);
    void done.then(() => closing.delete(done));
    if (announce) listener?.left(m.id);
  }

  function tryOpen(f: Found & { kind: Kind }): void {
    let fd: number;
    try {
      fd = openSync(f.node, constants.O_RDWR | constants.O_NONBLOCK);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? String(e);
      const now = performance.now();
      const r = refusals.get(f.node) ?? { since: now, logged: false };
      refusals.set(f.node, r);
      // At boot the seat's ACL lands seconds after the Service starts, so a refusal is retried on every scan for as long as the node exists.
      if (!r.logged && (code !== "EACCES" || now - r.since >= timings.accessQuietMs)) { r.logged = true; log(`cannot open ${f.node} (${f.kind}): ${code}`); }
      return;
    }
    refusals.delete(f.node);
    const m: Open = {
      id: `${f.node}#${++seq}`, node: f.node, kind: f.kind, fd, openedAt: performance.now(), guard: createGuard(),
      closed: false, chain: Promise.resolve(), features: Promise.resolve(),
    };
    byId.set(m.id, m);
    byNode.set(m.node, m);
    dirty = true;
    listener?.joined({ id: m.id, kind: m.kind, serial: f.serial, port: f.port });
  }

  function scan(): void {
    const found = findModules(o.root, o.dev);
    const nodes = new Set(found.map((f) => f.node));
    for (const m of [...byId.values()]) if (!nodes.has(m.node)) close(m, true);
    for (const n of [...refusals.keys()]) if (!nodes.has(n)) refusals.delete(n);
    for (const n of [...backoffs.keys()]) if (!nodes.has(n)) backoffs.delete(n); // a replug starts afresh
    for (const n of [...ignored]) if (!nodes.has(n)) ignored.delete(n);
    const now = performance.now();
    for (const f of found) {
      if (byNode.has(f.node)) continue;
      if (f.kind === null) {
        if (!ignored.has(f.node)) { ignored.add(f.node); log(`ignored unknown product ${f.product.toString(16).padStart(4, "0")} serial=${f.serial}`); }
        continue;
      }
      const b = backoffs.get(f.node);
      if (b && now < b.at) continue;
      if (b && !b.tried) { b.tried = true; log(`reopening ${f.node} (${f.kind}), ${b.delay} ms after it failed`); }
      tryOpen({ ...f, kind: f.kind });
    }
  }

  function rebuildPollSet(): void {
    polled = [...byId.values()];
    pollFds = new Uint8Array(8 * polled.length);
    const view = new DataView(pollFds.buffer);
    polled.forEach((m, i) => { view.setInt32(i * 8, m.fd, true); view.setInt16(i * 8 + 4, POLLIN, true); });
    dirty = false;
  }

  /** Reads every report waiting on `m`; false when the fd has failed. */
  function drain(m: Open): boolean {
    while (!m.closed) {
      const n = readInto(m.fd, scratch);
      if (n < 0) {
        const e = errno();
        if (e === EAGAIN || e === EINTR) return true;
        log(`read error ${e} on ${m.kind} ${m.node}`);
        return false;
      }
      if (n === 0) return true;
      // Trim to the declared payload: 01 tag len16le payload.
      const want = n >= 4 ? 4 + (scratch[2] | (scratch[3] << 8)) : n;
      listener?.input(m.id, scratch.slice(0, Math.min(n, want)));
    }
    return true;
  }

  function pollInput(): void {
    if (dirty) rebuildPollSet();
    if (polled.length === 0) return;
    const ready = pollNow(pollFds, polled.length);
    if (ready < 0) {
      const e = errno();
      if (e !== EINTR && !pollFailLogged) { pollFailLogged = true; log(`poll failed, errno ${e}`); }
      return;
    }
    if (ready === 0) return;
    const view = new DataView(pollFds.buffer);
    const batch = polled; // close() can rebuild `polled` mid-loop
    batch.forEach((m, i) => {
      const revents = view.getInt16(i * 8 + 6, true);
      if (!revents || m.closed) return;
      // Reports queued before an unplug are read first; POLLERR or POLLHUP then ends the Module.
      const ok = revents & POLLIN ? drain(m) : true;
      if (!ok || revents & (POLLERR | POLLHUP | POLLNVAL)) close(m, true, true);
    });
  }

  function writeFd(m: Open, buf: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
      fsWrite(m.fd, buf, 0, buf.length, null, (err, n) => {
        if (err) reject(err);
        else if (n !== buf.length) reject(new Error(`short write: ${n} of ${buf.length} bytes`));
        else resolve();
      });
    });
  }

  /** Runs `call` once every earlier feature call on `m` has settled. */
  function feature<T>(m: Open, call: () => Promise<T>): Promise<T> {
    const p = m.features.then(call);
    m.features = p.then(() => {}, () => {});
    return p;
  }

  return {
    async start(l) {
      // The Worker first: if it cannot run, the Service fails to start before any node is opened.
      calls = o.ioctl ? inlineFeatures(o.ioctl) : await startFeatureWorker(log, o.featureWorker);
      listener = l;
      // The first scan runs on a later turn, as the fake announces its Modules, so startService has finished starting before any joined().
      setTimeout(() => { if (listener === l) scan(); }, 0);
      timers = [setInterval(scan, timings.rescanMs), setInterval(pollInput, timings.inputPollMs)];
    },

    async stop() {
      for (const t of timers) clearInterval(t);
      timers = [];
      listener = undefined;
      for (const m of [...byId.values()]) close(m, false);
      await Promise.all([...closing]); // every fd closed, and every feature call answered, before the Worker ends
      calls?.stop();
      calls = undefined;
    },

    write(id, reports) {
      const m = byId.get(id);
      if (!m) return Promise.reject(gone(id));
      const run = async () => {
        if (m.kind === "key" || m.kind === "dial") {
          // An image is all or nothing: a Module never receives a JPEG with a hole in it (safety rule 6).
          for (const r of reports) {
            const why = m.guard.output(m.kind, r, performance.now());
            if (why !== null) { log(`refused ${m.kind} ${hex(r, 8)}: ${why}`); return; }
          }
        }
        for (const r of reports) {
          if (m.closed) throw gone(id);
          const why = m.guard.output(m.kind, r, performance.now());
          if (why !== null) {
            log(`refused ${m.kind} ${hex(r, 8)}: ${why}`);
            // A report of every LED its own that was not sent must not count as written: the link reckons what the Module
            // holds from what it wrote. Any other refused report is dropped, as ever.
            if ((m.kind === "base" || m.kind === "fader" || m.kind === "knob") && r[1] >= 0x80 && r[1] <= 0x85) throw new Refused(why);
            continue;
          }
          try {
            await writeFd(m, r);
          } catch (e) {
            log(`write error on ${m.kind} ${m.node}: ${(e as Error).message}`);
            close(m, true, true);
            throw e;
          }
        }
      };
      const p = m.chain.then(run);
      m.chain = p.catch(() => {});
      return p;
    },

    async setFeature(id, report) {
      const m = byId.get(id);
      if (!m) throw gone(id);
      return feature(m, async () => {
        if (m.closed || !calls) throw gone(id);
        const why = m.guard.set(m.kind, report);
        if (why !== null) { log(`refused ${m.kind} set ${hex(report, 8)}: ${why}`); return; }
        const buf = new Uint8Array(FEATURE_LEN); // zero padded, report id in byte 0; copied in the same turn as the check
        buf.set(report.subarray(0, FEATURE_LEN));
        const r = await calls.ioctl(m.fd, HIDIOCSFEATURE(FEATURE_LEN), buf);
        if (r.n < 0) {
          m.guard.reset(m.kind); // the Module's mode is now unknown, so no GET until a SET succeeds
          throw new Error(`HIDIOCSFEATURE ${hex(report, 3)} failed, errno ${r.errno}`);
        }
      });
    },

    async getFeature(id, reportId) {
      const m = byId.get(id);
      if (!m) throw gone(id);
      return feature(m, async () => {
        if (m.closed || !calls) throw gone(id);
        const why = m.guard.get(m.kind, reportId);
        if (why !== null) {
          log(`refused ${m.kind} get ${reportId.toString(16).padStart(2, "0")}: ${why}`);
          throw new Error(`refused GET ${reportId.toString(16)}: ${why}`);
        }
        const buf = new Uint8Array(FEATURE_LEN);
        buf[0] = reportId; // the kernel takes the report id from byte 0 and fills the buffer
        const r = await calls.ioctl(m.fd, HIDIOCGFEATURE(FEATURE_LEN), buf);
        if (r.n < 0) throw new Error(`HIDIOCGFEATURE ${reportId.toString(16)} failed, errno ${r.errno}`);
        m.guard.got(m.kind, reportId, r.buf); // the guard reads the firmware version for itself: see "open" there
        return r.buf;
      });
    },
  };
}
