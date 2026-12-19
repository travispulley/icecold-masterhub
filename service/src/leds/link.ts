// The link to a Module that lights each LED (one on the open firmware): it keeps bus time for each MasterHub, gives the
// Timelines wanted of a Module its slots, and turns the difference between what the Module holds and what is wanted into the
// contract's reports (the firmware repository's docs/per-led.md): `83` for each slot, `84` for each run of LEDs, and one `85`
// that commits the lot at one bus time, the same on every Module of the MasterHub that changes in that turn; while one of
// them still has a batch on its way or a commit waiting, the others wait for it, so that a change over several Modules
// always lands at one instant. Nothing is sent while nothing changes but the question of bus time below: a Timeline runs
// on the Module by itself.
//
// Bus time against the computer's clock. A MasterHub's bus time is counted from its USB frame number, and that clock and
// this computer's do not run at one rate (tens of parts in a million apart is usual: seconds in a day). So the link never
// trusts its own reckoning for long:
// - For each MasterHub it keeps how far bus time is from the computer's monotonic clock (`offset`), and asks a Module of
//   the MasterHub its bus time (`82` ask) every ledAskMs, each Module in turn, moving the offset by the answer. Half of the
//   answer's round trip is allowed for, and an answer that was longer on its way than BUS_TIME_TRUST_MS is not used.
// - What never moves is `zero`, the bus time taken to be the shared clock's 0: a start sent to a Module is `zero` and the
//   start on the shared clock, the same number on every Module, every time it is sent. So the LEDs of one MasterHub are in
//   step with each other by their Modules' own clock alone, whatever the computer's clock does.
// - A Module that joins is compared with a bus time asked afresh of a Module that is running, not with the reckoning.
// - The time of a commit is reckoned from an offset no older than ledAskMs. Whether a commit has been carried out is asked
//   of the Module itself (the `waiting` flag and the `commits` count of an answer), and nothing of the next batch is sent
//   before it says so: that never rests on the reckoning.
// - An answer that says bus time is not set (a bus reset, a second without a start-of-frame) has the Module set again and
//   sent everything.
// What this leaves: the shared clock is the computer's, so a MasterHub's bus time slowly parts from it, by that same rate.
// The LEDs of a MasterHub stay in step with each other; a Client that draws a played LED from the shared clock, and a loop
// begun "now", are out against the device by as much as the two clocks have parted since the MasterHub's first Module
// joined (docs/service-messages.md, "LEDs").
//
// It decides nothing about what an LED shows (leds/show.ts does) and knows no Placement. It is only ever told of Modules on
// the open firmware; the Transport's guard is the backstop behind that.
import type { Timings } from "../constants";
import type { LightKind } from "../messages";
import { kindOfName, type ModuleName } from "../modules";
import type { Output } from "../output";
import { busTimeOf, busTimeReport, commitReport, sourceReport, SOURCE_LEDS_MAX, timelineReport, type BusTime } from "../protocol/reports";
import { LEDS } from "./layout";
import { FRAME_MS, SLOTS, timelineKey, type Timeline } from "./timeline";

/** What one LED is to show: a Timeline (already through the share), where its loop begins on the shared clock, and its phase. */
export interface LedSource { timeline: Timeline; start: number; phase: number }

export interface LedLink {
  /**
   * An open-firmware Module is attached: its bus time is set, then everything wanted is sent. `group`: the Modules that share
   * a USB clock (the Module name of its Base, or its own name when that is not known).
   */
  attach(module: ModuleName, group: string): void;
  detach(module: ModuleName): void;
  /** What every LED of that Module is to show from now on, by its number among the Module's LEDs; null: its Light. Newest wins. It is kept while the Module is away. */
  want(module: ModuleName, leds: readonly (LedSource | null)[]): void;
  /** An input report from that Module: true when it was a bus time report, which is then used and goes no further. */
  heard(module: ModuleName, report: Uint8Array): boolean;
  /** What was sent is no longer counted on: the next batch sends everything. */
  lost(module: ModuleName): void;
  /** Resolves when nothing is waiting to be sent or committed for that Module. */
  settled(module: ModuleName): Promise<void>;
  /** Every LED of every attached Module back to its Light, at once; resolves when sent, or after handBackWaitMs. Nothing is sent after it. */
  stop(): Promise<void>;
}

/** A Module that has not answered `82` this long after it was written is sent nothing more until it is attached again. */
export const BUS_TIME_ANSWER_MS = 500;
/** A Module whose answer to a set is further than this from its group's bus time is on another clock: it is kept by itself. */
export const BUS_TIME_APART_MS = 50;
/**
 * An answer heard longer than this after its question went out says too little of when it was made: it is not used for the
 * group's bus time. Half of it is the most an answer that is used can be wrong by.
 */
export const BUS_TIME_TRUST_MS = 20;
/** How many times in a row a Module is asked before an answer that cannot be trusted is made do with. */
const ASK_TRIES = 3;

/** What a Module's LED holds, as it was sent: its slot, its start as a bus time, its phase. */
interface HeldLed { slot: number; start: number; phase: number }
/** What a Module holds, as far as the link sent it: the Timeline (by its key) in each slot, and each LED's source. */
interface Held { slots: (string | null)[]; leds: (HeldLed | null)[] }

/** The Modules that share a USB clock, and that clock as the link knows it. */
interface Group {
  name: string;
  members: Set<ModuleName>;
  /** Bus time less performance.now(), in ms; undefined until a Module of the group has answered. Every answer that can be trusted moves it. */
  offset?: number;
  /** The bus time taken to be the shared clock's 0. Fixed once, with the first offset, and never moved: a start is the same number on every Module, every time. */
  zero: number;
  /** The Modules of the group have their bus time set one after another: the end of that line. */
  syncs: Promise<void>;
  /** Asks a Module of the group its bus time every ledAskMs, each in turn. */
  asker?: ReturnType<typeof setInterval>;
  turn: number;
  /** A turn in which the group's batches are built is queued. */
  queued: boolean;
}

interface Attached {
  module: ModuleName;
  count: number;
  group: Group;
  /** `syncing`: its bus time is being set. `ready`: batches go to it. `mute`: it did not answer, and is sent nothing. */
  state: "syncing" | "ready" | "mute";
  /** undefined: not known (after an attach, a `lost`, a write that failed, a bus time found not set), so the next batch sends everything. */
  held?: Held;
  /** What is wanted has not been compared with what is held since it last changed, or what is held was lost: a batch is due. */
  dirty: boolean;
  /** `lost` came while a batch was on its way: what that batch sent is not counted on either. */
  unsure: boolean;
  /** A batch is on its way, or the Module has not yet said its commit was carried out: the next is not built. */
  busy: boolean;
  /** Ends the wait for its commit's time at once: it left, or the link stops. */
  wake?: () => void;
  /** Whoever waits for the answer to the one `82` on its way to it. */
  answer?: (t: BusTime | undefined) => void;
  /** The `82`s for it go one at a time, each after the answer to the one before: the end of that line, and how many stand in it. */
  asks: Promise<unknown>;
  asking: number;
  /** How many commits it had carried out, by its last answer (modulo 256). */
  commits?: number;
  waiters: (() => void)[];
}

/** An answer to an `82`: what the Module said, when it was heard (performance.now()), and how long that was after its question went out. */
interface Answer { t: BusTime; at: number; took: number }
/** `unwritten`: the question never reached the Module (it left, a write failed, the link stopped). `silent`: it was written and not answered in time. */
type Asked = Answer | "unwritten" | "silent";

export function createLink(d: { output: Output; timings: Timings; log: (line: string) => void; clock: () => number }): LedLink {
  const { output, timings, log } = d;
  const attached = new Map<ModuleName, Attached>();
  const groups = new Map<string, Group>();
  const wants = new Map<ModuleName, (LedSource | null)[]>();
  let stopped = false;
  let stopping: Promise<void> | undefined;

  const countOf = (module: ModuleName) => LEDS[kindOfName(module) as LightKind].count;
  /** The group's bus time when performance.now() read `at`, as the link reckons it. */
  const busAt = (g: Group, at: number) => Math.floor(at + g.offset!) >>> 0;
  const busNow = (g: Group) => busAt(g, performance.now());
  /** Whether `a` is still that attachment: a Module that left and joined again is another. */
  const current = (a: Attached) => !stopped && attached.get(a.module) === a;
  const newGroup = (name: string): Group => ({ name, members: new Set(), zero: 0, syncs: Promise.resolve(), turn: 0, queued: false });
  const groupOf = (name: string): Group => {
    let g = groups.get(name);
    if (!g) groups.set(name, (g = newGroup(name)));
    return g;
  };
  /** The Modules of a group that batches go to, but for `not`. */
  const running = (g: Group, not?: Attached) => [...g.members].map((m) => attached.get(m)).filter((x): x is Attached => x !== undefined && x !== not && x.group === g && x.state === "ready");
  const leave = (a: Attached) => {
    const g = a.group;
    g.members.delete(a.module);
    if (g.members.size > 0) return;
    clearInterval(g.asker); // its bus time goes with its last Module
    g.asker = undefined;
    if (groups.get(g.name) === g) groups.delete(g.name);
  };
  /** Lets go whoever waits for that Module, once nothing is waiting to be sent or committed for it. */
  const check = (a: Attached) => {
    if (current(a) && (a.state === "syncing" || a.busy || (a.state === "ready" && a.dirty))) return;
    for (const w of a.waiters.splice(0)) w();
  };
  /** Waits `ms`, or until the Module leaves or the link stops. */
  const pause = (a: Attached, ms: number) => new Promise<void>((resolve) => {
    const done = () => { clearTimeout(h); if (a.wake === done) a.wake = undefined; resolve(); };
    const h = setTimeout(done, ms);
    a.wake = done;
  });
  /** What an answer that can be trusted says the group's offset is: the Module's bus time was that old, by half its round trip, when it was heard. */
  const offsetBy = (ans: Answer) => ans.t.time + ans.took / 2 - ans.at;
  const trusted = (ans: Answer) => ans.took <= BUS_TIME_TRUST_MS;

  /** Sends one `82`, after the answer to the one before it, and resolves to the Module's answer to it. */
  function ask(a: Attached, report: Uint8Array): Promise<Asked> {
    a.asking++;
    const p = a.asks.then(() => new Promise<Asked>((resolve) => {
      if (!current(a) || a.state === "mute") return resolve("unwritten");
      let began: number | undefined, timer: ReturnType<typeof setTimeout> | undefined, over = false;
      const done = (r: Asked) => { over = true; clearTimeout(timer); if (a.answer === heard) a.answer = undefined; resolve(r); };
      const heard = (t: BusTime | undefined) => { const at = performance.now(); done(t ? { t, at, took: at - (began ?? at) } : "unwritten"); };
      a.answer = heard;
      void output.reports(a.module, [report], () => { began = performance.now(); }).then((written) => {
        if (over) return;
        if (!written) return done("unwritten");
        timer = setTimeout(() => done("silent"), BUS_TIME_ANSWER_MS);
      });
    })).finally(() => { a.asking--; });
    a.asks = p;
    return p;
  }

  /** A Module that does not answer, or that the question could not be sent to (a write that failed, or that the Transport refused), is sent nothing more. */
  function silent(a: Attached, how: Asked = "silent"): void {
    if (!current(a) || a.state === "mute") return;
    a.state = "mute";
    log(how === "unwritten"
      ? `${a.module}: the question of its bus time could not be sent: its LEDs are left as they are until it joins again`
      : `${a.module} did not answer for its bus time within ${BUS_TIME_ANSWER_MS} ms: its LEDs are left as they are until it joins again`);
    check(a);
  }

  /** A running Module said its bus time is not set (a bus reset, a second without a start-of-frame): it is set again, and nothing it holds is counted on. */
  function unset(a: Attached): void {
    if (!current(a) || a.state !== "ready") return;
    log(`${a.module}: its bus time is not set any more: it is set again and sent everything`);
    a.state = "syncing";
    a.held = undefined;
    a.dirty = true;
    a.unsure = a.busy;
    a.wake?.();
    enqueue(a);
  }

  /**
   * What every answer of a running Module is used for, whoever asked: one that did not come mutes the Module, one that says
   * bus time is not set has it set again, and one that can be trusted moves the group's offset. Returns the answer when the
   * Module goes on as it was.
   */
  function use(a: Attached, ans: Asked): Answer | undefined {
    if (!current(a) || a.state !== "ready" || ans === "unwritten") return undefined;
    if (ans === "silent") { silent(a); return undefined; }
    if (!ans.t.set) { unset(a); return undefined; }
    a.commits = ans.t.commits;
    if (trusted(ans)) a.group.offset = offsetBy(ans);
    return ans;
  }

  /** Asks a Module its bus time until an answer can be trusted, ASK_TRIES times at most. `each` says whether to go on after an answer. */
  async function askWell(a: Attached, each: (ans: Asked) => boolean): Promise<Asked> {
    let ans: Asked = "unwritten";
    for (let i = 0; i < ASK_TRIES; i++) {
      ans = await ask(a, busTimeReport("ask"));
      if (!each(ans) || typeof ans === "string" || trusted(ans)) break;
    }
    return ans;
  }

  /** Every ledAskMs a running Module of the group is asked its bus time, each in turn: so the offset is never old, and a Module whose bus time is not set any more is found. */
  function watch(g: Group): void {
    if (g.asker || stopped) return;
    g.asker = setInterval(() => {
      const ready = running(g);
      if (ready.length === 0) return;
      const a = ready[g.turn++ % ready.length];
      if (a.asking > 0) return; // a question is on its way to it already
      void ask(a, busTimeReport("ask")).then((ans) => { use(a, ans); });
    }, timings.ledAskMs);
    (g.asker as { unref?: () => void }).unref?.();
  }

  /** The Modules of a group have their bus time set one at a time, in the order they came. */
  function enqueue(a: Attached): void {
    const g = a.group;
    g.syncs = g.syncs.then(() => sync(a)).catch((e) => log(`${a.module}: setting its bus time failed: ${(e as Error).message}`));
  }

  /**
   * Sets a Module's bus time. The first Module of a group is asked, and its answer is the group's bus time. Any later one is
   * set to the group's bus time as a Module of the group that is running has just said it, not as it was reckoned, and its
   * own answer is the check: one that is still far off is on another clock.
   */
  async function sync(a: Attached): Promise<void> {
    const mine = () => current(a) && a.state === "syncing";
    if (!mine()) return;
    const g = a.group;
    if (g.offset !== undefined) {
      for (const ref of running(g, a)) {
        if (!current(ref) || ref.state !== "ready") continue;
        const ans = await askWell(ref, (r) => use(ref, r) !== undefined);
        if (!mine()) return;
        if (typeof ans !== "string" && trusted(ans) && ref.state === "ready") break; // the group's offset is fresh now
      }
    }
    if (g.offset === undefined) {
      const ans = await askWell(a, mine);
      if (!mine()) return;
      if (typeof ans === "string") return silent(a, ans);
      g.offset = offsetBy(ans);
      g.zero = (busNow(g) - Math.floor(d.clock())) >>> 0;
    }
    const ans = await ask(a, busTimeReport("set", busNow(g)));
    if (!mine()) return;
    if (typeof ans === "string") return silent(a, ans);
    if (running(g, a).length === 0) {
      // No Module of the group is running to compare it with: it took the high bits nearest the reckoning, and its own count
      // is the group's bus time from here on. The starts stay the numbers they were.
      if (trusted(ans)) g.offset = offsetBy(ans);
    } else {
      const apart = ((ans.t.time - busAt(g, ans.at)) | 0) + ans.took / 2;
      if (Math.abs(apart) > BUS_TIME_APART_MS + ans.took / 2) {
        log(`${a.module}: its bus time is ${Math.round(Math.abs(apart))} ms from that of its group (${g.name}) after it was set: it is on another clock, and is kept by itself`);
        leave(a);
        a.group = newGroup(`${a.module} alone`);
        a.group.members.add(a.module);
        a.group.offset = offsetBy(ans);
        a.group.zero = (busNow(a.group) - Math.floor(d.clock())) >>> 0;
      }
    }
    a.commits = ans.t.commits;
    a.state = "ready";
    watch(a.group);
    schedule(a.group);
    check(a);
  }

  /** What `a` is to hold for what is wanted of it now: a slot for each Timeline, and each LED's source as it goes on the wire. */
  function target(a: Attached): { held: Held; timelines: Map<number, Timeline> } {
    const wanted = wants.get(a.module) ?? [];
    const before = a.held?.slots ?? Array<string | null>(SLOTS).fill(null);
    const keys = new Map<string, Timeline>();
    for (let i = 0; i < a.count; i++) { const w = wanted[i]; if (w) keys.set(timelineKey(w.timeline), w.timeline); }
    if (keys.size > SLOTS) {
      log(`${a.module} is asked for ${keys.size} Timelines and holds ${SLOTS}: the LEDs of the last ${keys.size - SLOTS} are left on their Lights`);
      for (const key of [...keys.keys()].slice(SLOTS)) keys.delete(key);
    }
    // A Timeline already held keeps its slot; the others take the slots nothing wanted is in, the empty ones first.
    const slots = Array<string | null>(SLOTS).fill(null), slotOf = new Map<string, number>(), timelines = new Map<number, Timeline>();
    before.forEach((key, slot) => { if (key !== null && keys.has(key) && !slotOf.has(key)) { slots[slot] = key; slotOf.set(key, slot); } });
    const free = [...before.keys()].filter((slot) => slots[slot] === null).sort((x, y) => Number(before[x] !== null) - Number(before[y] !== null) || x - y);
    for (const [key, timeline] of keys) {
      if (slotOf.has(key)) continue;
      const slot = free.shift()!;
      slots[slot] = key;
      slotOf.set(key, slot);
      timelines.set(slot, timeline);
    }
    // A slot nothing wanted is in keeps what it held: it is not emptied, and is taken first when the same Timeline comes back.
    before.forEach((key, slot) => { if (slots[slot] === null) slots[slot] = key; });
    const leds = Array.from({ length: a.count }, (_, i): HeldLed | null => {
      const w = wanted[i], slot = w ? slotOf.get(timelineKey(w.timeline)) : undefined;
      return w && slot !== undefined ? { slot, start: (a.group.zero + Math.floor(w.start)) >>> 0, phase: w.phase } : null;
    });
    return { held: { slots, leds }, timelines };
  }

  /** The reports that take `a` from what it holds to `to`, without the commit; none when nothing differs. */
  function difference(a: Attached, to: Held, timelines: Map<number, Timeline>): Uint8Array[] {
    const from = a.held, reports: Uint8Array[] = [];
    if (!from) reports.push(commitReport("forget")); // whatever was staged and never committed is dropped first
    if (from) for (const [slot, timeline] of timelines) reports.push(timelineReport(slot, timeline));
    else {
      // Nothing is known of the Module: every slot in use is sent, whether or not it was thought to be held.
      const byKey = new Map<string, Timeline>();
      for (const w of wants.get(a.module) ?? []) if (w) byKey.set(timelineKey(w.timeline), w.timeline);
      const used = new Set(to.leds.flatMap((l) => (l ? [l.slot] : [])));
      for (const slot of [...used].sort((x, y) => x - y)) reports.push(timelineReport(slot, byKey.get(to.slots[slot]!)!));
    }
    const differs = (i: number) => {
      if (!from) return true;
      const x = from.leds[i], y = to.leds[i];
      return x === null || y === null ? x !== y : x.slot !== y.slot || x.start !== y.start || x.phase !== y.phase;
    };
    for (let i = 0; i < a.count;) {
      if (!differs(i)) { i++; continue; }
      const first = to.leds[i];
      let end = i + 1;
      if (first === null) while (end < a.count && differs(end) && to.leds[end] === null) end++;
      else while (end < a.count && end - i < SOURCE_LEDS_MAX && differs(end) && to.leds[end]?.slot === first.slot && to.leds[end]?.start === first.start) end++;
      reports.push(sourceReport(i, end - i, first === null ? null : { slot: first.slot, start: first.start, phases: to.leds.slice(i, end).map((l) => l!.phase) }));
      i = end;
    }
    return reports;
  }

  /** Builds, in a turn of its own, the batches of every Module of the group that is due, so they share one commit (see flush). */
  function schedule(g: Group): void {
    if (stopped || g.queued) return;
    g.queued = true;
    queueMicrotask(() => { g.queued = false; flush(g); });
  }

  function flush(g: Group): void {
    if (stopped || g.offset === undefined) return;
    const members = running(g);
    // One change over several Modules lands at one instant: while a Module of the group has a batch on its way or a commit
    // waiting, nothing is built for any of them. When it is through, all that is due by then goes together, with one commit.
    if (members.some((a) => a.busy)) return;
    const batches: { a: Attached; to: Held; reports: Uint8Array[]; expect: number | undefined }[] = [];
    for (const a of members) {
      if (!a.dirty) continue;
      a.dirty = false;
      a.unsure = false;
      let built: { to: Held; reports: Uint8Array[] };
      try {
        const { held, timelines } = target(a);
        built = { to: held, reports: difference(a, held, timelines) };
      } catch (e) { // a value no report takes: nothing of it is sent, and the Module is left as it is
        log(`${a.module}: what its LEDs are to show cannot be sent: ${(e as Error).message}`);
        check(a);
        continue;
      }
      if (built.reports.length === 0) { a.held = built.to; check(a); continue; }
      // A batch that sends everything begins with a forget, and a commit left waiting from before may or may not have been
      // carried out by then: only after a difference is the Module's count of commits known to go up by one.
      batches.push({ a, ...built, expect: a.held ? a.commits : undefined });
    }
    if (batches.length === 0) return;
    // One instant for all of them: far enough ahead for the busiest Module to have its reports, the commit among them. A
    // report costs its Module the wait of ledReportMs and the time its write takes, which the Output has measured.
    const longest = Math.max(...batches.map((b) => (b.reports.length + 1) * output.reportMs(b.a.module)));
    const C = (busNow(g) + Math.max(timings.ledLeadMs, Math.ceil(longest) + timings.ledMarginMs)) >>> 0;
    for (const { a, to, reports, expect } of batches) {
      a.busy = true;
      void output.reports(a.module, [...reports, commitReport("at", C)]).then(async (written) => {
        if (!current(a)) return;
        // A batch that was not written whole may have reached the Module in part: nothing is counted on, and the next batch
        // (after a `lost`, or the next change) sends everything, beginning with a forget.
        if (!written) a.held = undefined;
        else {
          const sure = !a.unsure;
          a.held = sure ? to : undefined;
          await passed(a, C, sure ? expect : undefined);
          if (!current(a)) return;
        }
        a.busy = false;
        schedule(a.group); // whatever the group held back for this Module goes now
        check(a);
      });
    }
  }

  /**
   * Resolves once the Module itself has said that its commit at `C` was carried out: the next batch is not built before, so
   * no LED ever shows half of two batches. The wait until a frame past `C` is reckoned; that it is over is asked, since the
   * Module's clock and the reckoning may differ. `expect`: the commits it had carried out before, when that is known.
   */
  async function passed(a: Attached, C: number, expect: number | undefined): Promise<void> {
    const going = () => current(a) && a.state === "ready";
    const wait = ((C + FRAME_MS - busNow(a.group)) | 0) + 1;
    if (wait > 0) await pause(a, wait);
    while (going()) {
      const ans = use(a, await ask(a, busTimeReport("ask")));
      if (!ans) {
        if (going()) { a.held = undefined; a.dirty = true; } // the question was not written: nor is the batch counted on
        return;
      }
      if (!ans.t.waiting) {
        if (expect !== undefined && ans.t.commits !== ((expect + 1) & 0xff)) {
          log(`${a.module} has carried out ${(ans.t.commits - expect) & 0xff} commits since its last batch, not one: what it holds is not counted on, and everything is sent again`);
          a.held = undefined;
          a.dirty = true;
        }
        return;
      }
      // Its commit still waits: its clock is behind the reckoning. Its own bus time says for how much longer.
      await pause(a, Math.max(((C + FRAME_MS - ans.t.time) | 0) + 1, 2 * timings.ledReportMs));
    }
  }

  const gone = (a: Attached) => { a.wake?.(); a.answer?.(undefined); leave(a); };

  return {
    attach(module, group) {
      if (stopped) return;
      const old = attached.get(module);
      if (old) { attached.delete(module); gone(old); check(old); }
      const g = groupOf(group);
      g.members.add(module);
      const a: Attached = { module, count: countOf(module), group: g, state: "syncing", dirty: true, unsure: false, busy: false, asks: Promise.resolve(), asking: 0, waiters: [] };
      attached.set(module, a);
      enqueue(a);
    },
    detach(module) {
      const a = attached.get(module);
      if (!a) return;
      attached.delete(module);
      gone(a);
      check(a);
    },
    want(module, leds) {
      wants.set(module, leds.map((l) => l && { timeline: l.timeline, start: l.start, phase: l.phase }));
      const a = attached.get(module);
      if (!a || stopped) return;
      a.dirty = true;
      if (a.state === "ready") schedule(a.group);
    },
    heard(module, report) {
      const t = busTimeOf(report);
      if (!t) return false;
      attached.get(module)?.answer?.(t);
      return true;
    },
    lost(module) {
      const a = attached.get(module);
      if (!a || stopped) return;
      a.held = undefined;
      a.dirty = true;
      a.unsure = a.busy; // a batch on its way is not counted on when it ends
      if (a.state === "ready") schedule(a.group);
    },
    settled(module) {
      const a = attached.get(module);
      if (!a || stopped) return Promise.resolve();
      return new Promise<void>((resolve) => { a.waiters.push(resolve); check(a); });
    },
    stop() {
      stopping ??= (async () => {
        const all = [...attached.values()];
        stopped = true;
        for (const a of all) { clearInterval(a.group.asker); a.wake?.(); a.answer?.(undefined); }
        // Every LED back to its Light at once. A commit that was waiting is replaced by this one; a batch still being written
        // goes first, since reports to one Module go in the order made.
        const sent = all.filter((a) => a.state !== "mute").map((a) => output.reports(a.module, [sourceReport(0, a.count, null), commitReport("now")]));
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([Promise.allSettled(sent), new Promise<void>((r) => { timer = setTimeout(r, timings.handBackWaitMs); })]);
        clearTimeout(timer);
        for (const a of all) for (const w of a.waiters.splice(0)) w();
      })();
      return stopping;
    },
  };
}
