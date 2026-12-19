// The Output queue: newest wins per target, so a slow Module never builds a backlog. Every Module has a queue of its own, by
// its Module name. Per Screen: one picture in flight and one pending, and the same for brightness. Per Module with Lighting: pending values
// per (Light, property) in first-queued order, one report per lightIntervalMs, equal values on every Light folded into one "all" report.
// Beside the Lighting lane a Module with Lighting has a lane for the reports of every LED its own (`reports`): nothing is
// folded there, since the caller (leds/link.ts) has built a batch that must arrive whole and in order; they go ledReportMs
// apart, which is what binds the open firmware. Neither lane waits for what the other has queued. But a Module on the open
// firmware takes one output report every ledReportMs whatever the report, so to such an attachment (attach says which) the
// two lanes write one report at a time between them, each ledReportMs after the last of either was written. To an attachment
// on the vendor firmware the Lighting lane goes exactly as it did before there was another.
import { LIGHT_COUNT, type Timings } from "./constants";
import type { Effect, LightKind, ScreenKind } from "./messages";
import { kindOfName, type ModuleName } from "./modules";
import { brightnessReport, imageReports, lightReport, type LightProp } from "./protocol/reports";
import { Refused, type Transport } from "./transport/types";

export interface Output {
  /** Module writable from now. `each`: it is on the open firmware (it lights each LED), which takes one output report every ledReportMs, of whichever lane. */
  attach(module: ModuleName, id: string, each?: boolean): void;
  detach(module: ModuleName): void; // drop its pending work; an in-flight write may still settle
  attached(module: ModuleName): boolean; // the Module is attached and the queue is running: writes are queued from attach, not from the announce
  light(module: ModuleName, index: number, prop: LightProp, value: Effect | string | number): void; // a Base, a Fader module or a Knob module
  picture(module: ModuleName, jpeg: Uint8Array): void; // a Key module or a Dial module
  brightness(module: ModuleName, level: number): void; // a Key module or a Dial module
  drained(module: ModuleName): Promise<void>; // resolves when nothing is pending or in flight for it (reports are not counted: whoever sent them holds the promise)
  /**
   * Writes these output reports to the Module, in order, one at a time and at least ledReportMs apart. Resolves true once all
   * are written; false when the Module is not attached, when it was detached or the queue stopped meanwhile, or when a write
   * failed (which is told as `lost`, as any failed write is) or the Transport refused a report (which is not: only the
   * caller is told, by this false): what was not yet written then never is, nor is anything queued
   * behind it. Calls for one Module run one after another, in the order made. It does not wait for what the Lighting lane
   * has queued, nor that lane for it; to an attachment on the open firmware the two keep ledReportMs between any two
   * reports of theirs. `began` is called as each report is handed to the Transport, so a caller can
   * time an answer from when its question really went out, however long it stood in the queue.
   */
  reports(module: ModuleName, reports: Uint8Array[], began?: () => void): Promise<boolean>;
  /**
   * What one report of `reports` has cost that Module lately, in ms, from one being handed over to the next: the wait of
   * ledReportMs (or longer, when the timer was late) and the time the write itself took, as a mean over the last
   * REPORT_COSTS of them to this attachment. ledReportMs before any was written. Whoever must know when a batch of n
   * reports will have arrived reckons with n of these.
   */
  reportMs(module: ModuleName): number;
  /**
   * Resolves once no write handed to the Transport for that attachment (its Transport id) is still under way, whatever name it
   * was sent under; at once when there is none. It never rejects. A Module whose name has just been taken from it is detached,
   * so nothing more is handed over for it, but what was on its way may still be going out.
   */
  quiet(id: string): Promise<void>;
  stop(): Promise<void>; // drop all pending; wait for in-flight up to handBackWaitMs; every call after is a no-op
}

/** Over how many of the last reports to a Module what one costs is taken (see reportMs). */
export const REPORT_COSTS = 16;

interface Slot<T> { busy: boolean; pending?: T }
interface PendingLight { index: number; prop: LightProp; value: Effect | string | number }
interface State {
  module: ModuleName;
  id?: string;
  /** The attachment is on the open firmware: one output report at a time, of either lane, ledReportMs after the last (see wire). */
  each: boolean;
  /** The end of the line of the writes to such an attachment: whoever writes next waits for it. */
  wire: Promise<void>;
  epoch: number; // changes on attach and detach, so a failure of an old write cannot drop a new Module's work
  picture: Slot<Uint8Array>;
  level: Slot<number>;
  lights: { busy: boolean; queue: Map<string, PendingLight>; lastAt: number }; // lastAt: when the last Lighting write settled
  /** The lane of `reports`: the tail of the calls made, when its last write settled, and a count that changes whenever what is queued is dropped. */
  led: { tail: Promise<unknown>; lastAt: number; dropped: number; costs: number[] };
  waiters: (() => void)[];
}

/**
 * `lost` is told when a Module's pending work is dropped while it stays attached (a failed write, or Lighting the reports
 * refuse), so whoever queued it stops counting on the Module holding it.
 */
export function createOutput(t: Transport, timings: Timings, log: (l: string) => void, lost?: (module: ModuleName) => void): Output {
  let stopped = false;
  let stopping: Promise<void> | undefined;
  const states = new Map<ModuleName, State>();
  const inflight = new Set<Promise<unknown>>();
  // By attachment (its Transport id): how many writes to it are under way and who waits for them to end (see quiet), and when
  // the last Lighting write to it settled. A name can pass to another attachment (a swap), so the pacing is kept for the
  // attachment as well as for the name (lights.lastAt): a report goes out only when both have waited lightIntervalMs. With a
  // name that never changes hands the two say the same.
  const flying = new Map<string, { writes: number; waiters: (() => void)[] }>();
  const litAt = new Map<string, number>();
  const ledAt = new Map<string, number>(); // likewise for the lane of `reports`, held to ledReportMs
  const sleepers = new Set<() => void>();

  const state = (module: ModuleName): State => {
    let s = states.get(module);
    if (!s) {
      s = { module, each: false, wire: Promise.resolve(), epoch: 0, picture: { busy: false }, level: { busy: false }, lights: { busy: false, queue: new Map(), lastAt: -Infinity }, led: { tail: Promise.resolve(), lastAt: -Infinity, dropped: 0, costs: [] }, waiters: [] };
      states.set(module, s);
    }
    return s;
  };
  const litKind = (module: ModuleName) => kindOfName(module) as LightKind, screenKind = (module: ModuleName) => kindOfName(module) as ScreenKind;
  const idle = (s: State) => !s.picture.busy && !s.level.busy && !s.lights.busy;
  const dropAll = (s: State) => { s.picture.pending = undefined; s.level.pending = undefined; s.lights.queue.clear(); s.led.dropped++; };
  const settle = (s: State) => { if (idle(s)) for (const w of s.waiters.splice(0)) w(); };

  /** Resolves after ms, or at once when the queue stops. */
  const sleep = (ms: number) => new Promise<void>((resolve) => {
    const done = () => { clearTimeout(h); sleepers.delete(done); resolve(); };
    const h = setTimeout(done, ms);
    sleepers.add(done);
  });

  /** One write, tracked so stop() can wait for it. A failure drops everything pending for that Module, unless the Module has changed since. Resolves to whether it was written. */
  async function send(s: State, what: string, run: (id: string) => Promise<void>): Promise<boolean> {
    const id = s.id!, epoch = s.epoch;
    const p = (async () => run(id))();
    inflight.add(p);
    let f = flying.get(id);
    if (!f) flying.set(id, (f = { writes: 0, waiters: [] }));
    f.writes++;
    try { await p; return true; } catch (e) {
      // A report the Transport refused to send (it has said so itself) was not written, and that is all: the Module is
      // there, nothing else queued for it is the worse for it, and whoever sent the report is told by the false.
      if (e instanceof Refused) return false;
      log(`write to ${what} failed: ${(e as Error).message}`);
      if (s.epoch === epoch) { dropAll(s); lost?.(s.module); }
      return false;
    } finally {
      inflight.delete(p);
      if (--f.writes === 0) {
        flying.delete(id);
        for (const w of f.waiters) w();
      }
    }
  }

  async function runSlot<T>(s: State, slot: Slot<T>, what: string, run: (id: string, v: T) => Promise<void>): Promise<void> {
    slot.busy = true;
    try {
      while (!stopped && s.id && slot.pending !== undefined) {
        const v = slot.pending;
        slot.pending = undefined;
        await send(s, what, (id) => run(id, v));
      }
    } finally { slot.busy = false; settle(s); }
  }

  /** The oldest pending value, or one "all" report when every Light of the Module holds an equal pending value for that property. */
  function nextLighting(s: State): Uint8Array {
    const q = s.lights.queue, kind = litKind(s.module);
    const [key, first] = q.entries().next().value as [string, PendingLight];
    const keys = Array.from({ length: LIGHT_COUNT[kind] }, (_, i) => `${i}:${first.prop}`);
    if (keys.every((k) => q.get(k)?.value === first.value)) {
      for (const k of keys) q.delete(k);
      return lightReport(kind, "all", first.prop, first.value);
    }
    q.delete(key);
    return lightReport(kind, first.index, first.prop, first.value);
  }

  async function runLights(s: State): Promise<void> {
    const l = s.lights;
    try {
      while (!stopped && s.id && l.queue.size > 0) {
        const id = s.id; // the attachment this report goes to: the name may be another's by the time the write settles
        const wait = timings.lightIntervalMs - (performance.now() - Math.max(l.lastAt, litAt.get(id) ?? -Infinity));
        if (wait > 0) { await sleep(wait); continue; } // look again: the queue may have been dropped meanwhile
        // To an attachment on the open firmware: this lane's turn on the wire, ledReportMs after the last report of either lane.
        // What is queued may have been dropped, or the Module gone, while it waited: then look again.
        const release = s.each ? await wire(s) : undefined;
        if (release && (stopped || s.id !== id || l.queue.size === 0)) { release(); continue; }
        const report = (() => { try { return nextLighting(s); } catch (e) { log(`Lighting for ${s.module} refused: ${(e as Error).message}`); l.queue.clear(); lost?.(s.module); } })();
        if (!report) { release?.(); break; }
        try { await send(s, s.module, (id) => t.write(id, [report])); } finally {
          if (release) { s.led.lastAt = performance.now(); ledAt.set(id, s.led.lastAt); release(); }
        }
        // The interval runs from when the write settled, not from when it was handed over: a hidraw write is taken to return
        // once the transfer is done (from the kernel source; not measured), so the Module has the report by then, however late
        // it reached it (a pause on this thread, the Transport's queue), and the next one reaches it at least lightIntervalMs
        // after this one did. Were that wrong, timing from the settle can only widen the gap between two reports, never narrow it.
        l.lastAt = performance.now();
        litAt.set(id, l.lastAt);
      }
    } finally { l.busy = false; settle(s); }
  }

  /**
   * A turn to write one report where reports go ledReportMs apart: the lane of `reports` always, and the Lighting lane to an
   * attachment on the open firmware. Resolves, once every turn asked for before it is over and ledReportMs have passed since
   * the last such report to this name and to this attachment was written, to the function that ends the turn. It resolves
   * at once, the wait cut short, when the queue stops or the Module goes: the caller looks before it writes.
   */
  async function wire(s: State): Promise<() => void> {
    let release!: () => void;
    const before = s.wire;
    s.wire = new Promise<void>((resolve) => { release = resolve; });
    await before;
    const epoch = s.epoch;
    while (!stopped && s.id && s.epoch === epoch) {
      const wait = timings.ledReportMs - (performance.now() - Math.max(s.led.lastAt, ledAt.get(s.id) ?? -Infinity));
      if (wait <= 0) break;
      await sleep(wait);
    }
    return release;
  }

  /** One call of `reports`: each report in turn, unless what is queued was dropped meanwhile (a detach, a new attachment, a failed write, the stop). */
  async function runReports(s: State, reports: Uint8Array[], dropped: number, began?: () => void): Promise<boolean> {
    for (const report of reports) {
      const asked = performance.now();
      const release = await wire(s); // its turn, ledReportMs after the last report (of either lane, to an attachment on the open firmware)
      const id = s.id, epoch = s.epoch, handed = performance.now(), waited = handed - asked;
      if (stopped || !id || s.led.dropped !== dropped) { release(); return false; }
      began?.();
      let written = false;
      try { written = await send(s, s.module, (to) => t.write(to, [report])); } finally {
        s.led.lastAt = performance.now(); // from when the write settled, as the Lighting lane counts
        ledAt.set(id, s.led.lastAt);
        release();
      }
      if (!written) return false;
      // What this report cost: the wait before it (the whole of ledReportMs is counted where the lane had stood idle, since
      // in a batch every report but the first waits it out) and its write.
      if (s.epoch === epoch) {
        s.led.costs.push(Math.max(timings.ledReportMs, waited) + (s.led.lastAt - handed));
        if (s.led.costs.length > REPORT_COSTS) s.led.costs.shift();
      }
    }
    return !stopped && s.led.dropped === dropped;
  }

  return {
    attach(module, id, each = false) {
      if (stopped) return;
      const s = state(module);
      dropAll(s);
      s.id = id;
      s.each = each;
      s.epoch++;
      s.led.costs = []; // another attachment: what a write to it takes is not known yet
      // A time lightIntervalMs past holds nothing back any more, so it is dropped here: the times kept are those of the
      // attachments written to lately, however many have come and gone.
      const past = performance.now() - timings.lightIntervalMs;
      for (const [other, at] of litAt) if (at <= past) litAt.delete(other);
      for (const [other, at] of ledAt) if (at <= past) ledAt.delete(other);
    },
    detach(module) {
      const s = state(module);
      dropAll(s);
      s.id = undefined;
      s.epoch++;
    },
    attached(module) { return !stopped && state(module).id !== undefined; },
    light(module, index, prop, value) {
      const s = state(module);
      if (stopped || !s.id) return;
      s.lights.queue.set(`${index}:${prop}`, { index, prop, value }); // an existing key keeps its place in the order
      if (!s.lights.busy) {
        s.lights.busy = true;
        queueMicrotask(() => void runLights(s)); // not at once: the caller queues a Module's whole set first, so equal values can fold
      }
    },
    picture(module, jpeg) {
      const s = state(module);
      if (stopped || !s.id) return;
      s.picture.pending = jpeg;
      if (!s.picture.busy) void runSlot(s, s.picture, module, (id, v) => t.write(id, imageReports(screenKind(module), v)));
    },
    brightness(module, level) {
      const s = state(module);
      if (stopped || !s.id) return;
      s.level.pending = level;
      if (!s.level.busy) void runSlot(s, s.level, module, (id, v) => t.setFeature(id, brightnessReport(screenKind(module), v)));
    },
    reports(module, reports, began) {
      const s = state(module);
      if (stopped || !s.id) return Promise.resolve(false);
      const dropped = s.led.dropped;
      const p = s.led.tail.then(() => runReports(s, reports, dropped, began));
      s.led.tail = p.catch(() => {});
      return p;
    },
    reportMs(module) {
      const costs = state(module).led.costs;
      return costs.length === 0 ? timings.ledReportMs : costs.reduce((sum, c) => sum + c, 0) / costs.length;
    },
    drained(module) {
      const s = state(module);
      if (idle(s)) return Promise.resolve();
      return new Promise<void>((resolve) => s.waiters.push(resolve));
    },
    quiet(id) {
      const f = flying.get(id);
      if (!f) return Promise.resolve();
      return new Promise<void>((resolve) => f.waiters.push(resolve));
    },
    stop() {
      stopping ??= (async () => {
        stopped = true;
        for (const s of states.values()) dropAll(s);
        for (const wake of [...sleepers]) wake();
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          Promise.allSettled([...inflight]),
          new Promise<void>((r) => { timer = setTimeout(r, timings.handBackWaitMs); }),
        ]);
        clearTimeout(timer);
        for (const s of states.values()) for (const w of s.waiters.splice(0)) w();
        for (const f of flying.values()) for (const w of f.waiters.splice(0)) w(); // a write that outlasted the wait holds no one
      })();
      return stopping;
    },
  };
}
