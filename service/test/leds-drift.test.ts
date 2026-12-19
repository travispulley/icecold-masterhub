// The link against a MasterHub whose USB clock does not run at the computer's rate, as none does: the simulated MasterHub's
// frame clock is set 1 % fast or slow (a real host is out by tens of parts in a million: this is hundreds of times worse),
// and against one whose bus time becomes "not set" under the link.
import { afterEach, expect, test } from "bun:test";
import { createLink, type LedSource } from "../src/leds/link";
import { OpenUnit } from "../src/simulated/open-unit";
import type { Output } from "../src/output";
import { FAST, until } from "./harness";
import { BLINK, cleanup, GREEN, knobWith, nulls, rig, src, u32 } from "./leds-rig";

afterEach(cleanup);

/** Where an LED that plays BLINK from that start is in its loop at that bus time. */
const pos = (bus: number, start: number) => (((bus - start) | 0) % 1000 + 1000) % 1000;

async function drifting(rate: number): Promise<void> {
  const LEAD = 150;
  const r = await rig(undefined, { ledAskMs: 100, ledLeadMs: LEAD });
  r.fake.setFrameRate(rate);
  for (const m of ["base", "knob", "fader"]) r.join(m);
  r.link.want("base", [src(BLINK), ...nulls(21)]);
  r.link.want("knob", knobWith({ 0: src(BLINK) }));
  r.link.want("fader", [src(BLINK), ...nulls(39)]);
  await Promise.all(["base", "knob", "fader"].map((m) => r.link.settled(m)));
  const started = r.fake.ledSources("base")[0]!.start;
  expect(r.fake.ledSources("knob")[0]!.start).toBe(started);

  await Bun.sleep(6000); // the two clocks are 60 ms apart by now: more than the 50 by which a Module is taken to be on another clock

  // Review Focus 2 under drift: two changes one after the other on the Fader module, each many reports. When the link says
  // the first has settled, the Module has carried it out; and no report of the second reached it while the first still waited.
  const mixed = (k: number, c: string) => Array.from({ length: 40 }, (_, i): LedSource => (i % 2 === k ? src({ period: 1, keyframes: [{ at: 0, colour: c, fade: false }] }, i) : src(BLINK, i * 3)));
  r.link.want("fader", mixed(0, "#00ff00"));
  await r.link.settled("fader");
  expect(r.fake.ledSources("fader").map((s) => s?.phase)).toEqual(mixed(0, "").map((s) => s.phase)); // live: its commit has been carried out
  r.link.want("fader", mixed(1, "#0000ff"));
  await Bun.sleep(1);
  r.link.want("fader", mixed(0, "#0000ff"));
  await r.link.settled("fader");
  expect(r.fake.ledSources("fader").map((s) => s?.phase)).toEqual(mixed(0, "").map((s) => s.phase));
  expect(r.fake.leds("fader")[0]).toBe("#0000ff");
  expect(r.fake.stagedWhileWaiting("fader")).toBe(0);
  expect(r.fake.stagedWhileWaiting("knob")).toBe(0);

  // A commit is sent as far ahead of its time as the lead says, on the MasterHub's clock: not out by the 60 ms the two
  // clocks have parted. (A small batch and a long lead, so that a busy machine does not decide it.)
  r.link.want("knob", knobWith({ 0: src(BLINK), 5: src(BLINK, 50) }));
  await r.link.settled("knob");
  const commit = r.got("FAKE-knob").at(-1)!;
  expect(commit.bytes[1]).toBe(0x85);
  const ahead = (u32(commit.bytes, 3) - r.busAt("FAKE-knob", commit.at, rate)) | 0;
  expect(ahead).toBeGreaterThan(LEAD - 50);
  expect(ahead).toBeLessThanOrEqual(LEAD + 4);

  // The Knob module leaves and joins again, having lost power: it is in the MasterHub's step, not out by the drift.
  r.fake.unplug("knob");
  r.leave("knob");
  r.fake.plug("knob");
  r.join("knob");
  await r.link.settled("knob");
  expect(r.logs).toEqual([]); // above all: it is not "on another clock"
  expect(r.fake.ledSources("knob")[0]!.start).toBe(started);
  const [knob, base] = [r.fake.busTimeOf("knob").time, r.fake.busTimeOf("base").time];
  expect(Math.abs((knob - base) | 0)).toBeLessThanOrEqual(1);
  expect(pos(knob, r.fake.ledSources("knob")[0]!.start)).toBe(pos(base, r.fake.ledSources("base")[0]!.start));
  // and it still shares a commit time with the others
  r.link.want("knob", knobWith({ 0: src(BLINK), 1: src(GREEN) }));
  r.link.want("base", [src(BLINK), src(GREEN), ...nulls(20)]);
  await Promise.all([r.link.settled("knob"), r.link.settled("base")]);
  const [ck, cb] = [r.got("FAKE-knob").at(-1)!, r.got("FAKE-base").at(-1)!];
  expect([ck.bytes[1], cb.bytes[1]]).toEqual([0x85, 0x85]);
  expect(u32(ck.bytes, 3)).toBe(u32(cb.bytes, 3));
}

test("a MasterHub whose USB clock runs 1 % fast or slow: no half-made batch, commits ahead of their time, and a Module that joins again in step", async () => {
  await Promise.all([drifting(1.01), drifting(0.99)]);
}, 30_000);

test("the link asks its MasterHub's bus time now and then, of each Module in turn, and nothing else is sent while nothing changes", async () => {
  const r = await rig(undefined, { ledAskMs: 30 });
  r.join("knob");
  r.join("base");
  r.link.want("knob", knobWith({ 0: src(BLINK) }));
  await Promise.all([r.link.settled("knob"), r.link.settled("base")]);
  const asks = (serial: string) => r.fake.received(serial).filter((x) => x.bytes[1] === 0x82 && x.bytes[2] === 0).length;
  const [k, b, sk, sb] = [asks("FAKE-knob"), asks("FAKE-base"), r.sent("FAKE-knob"), r.sent("FAKE-base")];
  await until(() => asks("FAKE-knob") >= k + 2 && asks("FAKE-base") >= b + 2, 3000);
  expect(r.sent("FAKE-knob")).toEqual(sk);
  expect(r.sent("FAKE-base")).toEqual(sb);
  expect(r.logs).toEqual([]);
});

test("a Module whose bus time is not set any more is set again and sent everything, in step as before", async () => {
  const r = await rig(undefined, { ledAskMs: 30 });
  r.join("knob");
  r.join("base");
  r.link.want("knob", knobWith({ 2: src(BLINK, 100), 7: src(GREEN) }));
  r.link.want("base", [src(BLINK, 100), ...nulls(21)]);
  await Promise.all([r.link.settled("knob"), r.link.settled("base")]);
  const before = r.fake.ledSources("knob"), sent = r.got("FAKE-knob").length;
  r.fake.busReset("knob");
  expect(r.fake.busTimeOf("knob").set).toBe(false);
  await until(() => r.fake.busTimeOf("knob").set, 3000);
  await r.link.settled("knob");
  const log = r.got("FAKE-knob").slice(sent);
  expect(log.map((x) => x.bytes[1].toString(16))).toEqual(["82", "85", "83", "83", "84", "84", "84", "84", "84", "85"]);
  expect([log[0].bytes[2], log[1].bytes[2]]).toEqual([1, 2]); // set, then forget, then everything
  expect(r.fake.ledSources("knob")).toEqual(before);
  expect(Math.abs((r.fake.busTimeOf("knob").time - r.fake.busTimeOf("base").time) | 0)).toBeLessThanOrEqual(1);
  expect(r.logs).toEqual(["knob: its bus time is not set any more: it is set again and sent everything"]);
});

test("a whole MasterHub whose bus time is not set any more (a bus reset) is set again from the computer's clock, every start the same number", async () => {
  const r = await rig(undefined, { ledAskMs: 30 });
  for (const m of ["base", "knob", "fader"]) r.join(m);
  r.link.want("knob", knobWith({ 0: src(BLINK) }));
  r.link.want("base", [src(BLINK), ...nulls(21)]);
  r.link.want("fader", [src(BLINK), ...nulls(39)]);
  await Promise.all(["base", "knob", "fader"].map((m) => r.link.settled(m)));
  const started = r.fake.ledSources("base")[0]!.start, was = r.fake.busTimeOf("base").time, at = performance.now();
  for (const m of ["base", "knob", "fader"]) r.fake.busReset(m);
  await until(() => ["base", "knob", "fader"].every((m) => r.fake.busTimeOf(m).set), 3000);
  await Promise.all(["base", "knob", "fader"].map((m) => r.link.settled(m)));
  for (const m of ["base", "knob", "fader"]) expect(r.fake.ledSources(m)[0]!.start).toBe(started);
  const now = r.fake.busTimeOf("base").time;
  expect(Math.abs(((now - was) | 0) - (performance.now() - at))).toBeLessThanOrEqual(3); // bus time went on from where it was
  expect(Math.abs((r.fake.busTimeOf("knob").time - now) | 0)).toBeLessThanOrEqual(1);
  expect(Math.abs((r.fake.busTimeOf("fader").time - now) | 0)).toBeLessThanOrEqual(1);
});

// --- How an answer is used: over an Output of the test's own, which hands each report to a unit after a wait and the answer back after another ---

function slowRig() {
  const t0 = performance.now(), unit = new OpenUnit(9, () => Math.floor(performance.now() - t0 + 777) & 0x7ff);
  const ticking = setInterval(() => unit.tick(), 100);
  const path = { out: 0, back: 0 }, built: { at: number; bus: number; report: Uint8Array }[] = [], logs: string[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  const output = {
    reports(_module: string, reports: Uint8Array[], began?: () => void) {
      for (const report of reports) built.push({ at: performance.now(), bus: unit.busTime(), report });
      const run = async () => {
        for (const report of reports) {
          began?.();
          if (path.out > 0) await Bun.sleep(path.out);
          const { reply, violation } = unit.output(report);
          if (violation) logs.push(violation);
          const back = path.back;
          if (reply) setTimeout(() => link.heard("knob", reply), back);
        }
        return true;
      };
      return (tail = tail.then(run)) as Promise<boolean>;
    },
    reportMs: () => FAST.ledReportMs,
  } as unknown as Output;
  const link = createLink({ output, timings: { ...FAST, ledAskMs: 25 }, log: (l) => logs.push(l), clock: () => 0 });
  return { unit, path, built, logs, link, stop: async () => { clearInterval(ticking); await link.stop(); } };
}
/** How far ahead of the unit's bus time, when the batch was built, the last commit sent lies. */
const lead = (r: ReturnType<typeof slowRig>) => { const c = r.built.findLast((b) => b.report[1] === 0x85 && b.report[2] === 0)!; return (u32(c.report, 3) - c.bus) | 0; };
const asked = (r: ReturnType<typeof slowRig>) => r.built.filter((b) => b.report[1] === 0x82 && b.report[2] === 0).length;

test("half of an answer's round trip is allowed for", async () => {
  const r = slowRig();
  try {
    r.path.out = 8; r.path.back = 8; // every answer is 8 ms old when it is heard
    r.link.attach("knob", "base");
    await r.link.settled("knob");
    const n = asked(r);
    await until(() => asked(r) >= n + 3, 3000);
    r.link.want("knob", knobWith({ 0: src(BLINK) }));
    await r.link.settled("knob");
    expect(Math.abs(lead(r) - FAST.ledLeadMs)).toBeLessThanOrEqual(4);
    expect(r.logs).toEqual([]);
  } finally { await r.stop(); }
});

test("an answer that took too long to trust does not move the link's bus time", async () => {
  const r = slowRig();
  try {
    r.link.attach("knob", "base");
    await r.link.settled("knob");
    r.path.out = 60; // from now on a report is a long time on its way, and its answer says nothing of when it was made
    const n = asked(r);
    await until(() => asked(r) >= n + 3, 3000);
    await Bun.sleep(70);
    r.path.out = 0;
    const commits = () => r.built.filter((b) => b.report[1] === 0x85 && b.report[2] === 0).length, c = commits();
    r.link.want("knob", knobWith({ 0: src(BLINK) }));
    await until(() => commits() > c);
    expect(Math.abs(lead(r) - FAST.ledLeadMs)).toBeLessThanOrEqual(3);
    await r.link.settled("knob");
    expect(r.logs).toEqual([]);
  } finally { await r.stop(); }
});

test("a Module whose bus time could not be sent (a write the Transport refused or that failed) is logged once and sent nothing more", async () => {
  const logs: string[] = [], calls: Uint8Array[][] = [];
  const output = { reports: async (_m: string, reports: Uint8Array[]) => { calls.push(reports); return false; }, reportMs: () => 1 } as unknown as Output;
  const link = createLink({ output, timings: { ...FAST, ledAskMs: 20 }, log: (l) => logs.push(l), clock: () => 0 });
  link.attach("knob", "base");
  link.want("knob", knobWith({ 0: src(BLINK) }));
  await link.settled("knob");
  link.want("knob", knobWith({ 1: src(BLINK) }));
  link.lost("knob");
  await Bun.sleep(60);
  expect(calls).toHaveLength(1);
  expect(logs).toEqual(["knob: the question of its bus time could not be sent: its LEDs are left as they are until it joins again"]);
  await link.stop();
});
