// The Output queue on its own, over a stand-in Transport that records when each report reaches the Module.
import { expect, test } from "bun:test";
import type { Timings } from "../src/constants";
import { createOutput } from "../src/output";
import { Refused, type Transport } from "../src/transport/types";
import { FAST } from "./harness";

test("Lighting reports reach a Module at least lightIntervalMs apart, even when one reaches it late", async () => {
  const timings: Timings = { ...FAST, lightIntervalMs: 50 };
  // The first write reaches the Module 40 ms after it is handed over (a pause on the thread, a queue in the Transport), the
  // second at once. Each settles only once the Module has it, as a hidraw write returns only once the transfer is done.
  const late = [40];
  const arrived: number[] = [];
  const transport = {
    write: async () => {
      const ms = late.shift();
      if (ms) await Bun.sleep(ms);
      arrived.push(performance.now());
    },
  } as unknown as Transport;
  const output = createOutput(transport, timings, () => {});
  output.attach("knob", "knob-1");
  output.light("knob", 0, "brightness", 4);
  output.light("knob", 1, "brightness", 5); // a different value: two reports, not one "all" report
  await output.drained("knob");
  expect(arrived).toHaveLength(2);
  expect(arrived[1] - arrived[0]).toBeGreaterThanOrEqual(timings.lightIntervalMs);
  await output.stop();
});

test("the pacing goes with the attachment: a Module driven under another name is still sent Lighting no sooner than lightIntervalMs after its last", async () => {
  const timings: Timings = { ...FAST, lightIntervalMs: 50 };
  const arrived: { id: string; at: number }[] = [];
  const transport = { write: async (id: string) => { arrived.push({ id, at: performance.now() }); } } as unknown as Transport;
  const output = createOutput(transport, timings, () => {});
  output.attach("fader", "one");
  output.attach("fader2", "two");
  output.light("fader", 0, "brightness", 4);
  await output.drained("fader");
  // The two names change hands: the attachment that was just sent a report is `fader2` now, whose own last report was never.
  output.detach("fader");
  output.detach("fader2");
  output.attach("fader2", "one");
  output.attach("fader", "two");
  output.light("fader2", 0, "brightness", 5);
  output.light("fader", 0, "brightness", 6);
  await Promise.all([output.drained("fader"), output.drained("fader2")]);
  const to = (id: string) => arrived.filter((a) => a.id === id).map((a) => a.at);
  expect(to("one")).toHaveLength(2);
  expect(to("one")[1] - to("one")[0]).toBeGreaterThanOrEqual(timings.lightIntervalMs);
  expect(to("two")).toHaveLength(1);
  await output.stop();
});

test("quiet resolves once no write handed over for that attachment is still under way, whatever name it was sent under", async () => {
  const ends: Record<string, (() => void)[]> = {};
  const transport = {
    write: (id: string) => new Promise<void>((resolve) => { (ends[id] ??= []).push(resolve); }),
    setFeature: (id: string) => new Promise<void>((resolve) => { (ends[id] ??= []).push(resolve); }),
  } as unknown as Transport;
  const output = createOutput(transport, FAST, () => {});
  let quiet = false;
  await output.quiet("one"); // nothing was ever sent to it
  output.attach("key", "one");
  output.attach("key2", "two");
  output.picture("key", new Uint8Array(400));
  output.brightness("key", 50);
  output.picture("key2", new Uint8Array(400));
  output.detach("key"); // as when its name is taken away: what is under way may still end
  void output.quiet("one").then(() => { quiet = true; });
  await Bun.sleep(5);
  expect(quiet).toBe(false);
  ends.one[0]();
  await Bun.sleep(5);
  expect(quiet).toBe(false); // the brightness SET is still under way
  ends.one[1]();
  await Bun.sleep(5);
  expect(quiet).toBe(true); // the write to the other attachment does not hold it up
  // A stop lets a waiter go once it has waited handBackWaitMs for a write that has still not ended.
  const waiting = output.quiet("two");
  const stopped = output.stop();
  await waiting;
  ends.two[0]();
  await stopped;
});

// --- reports: the reports of every LED its own, in order, ledReportMs apart, beside the Lighting lane ---

const report = (n: number) => { const r = new Uint8Array(64); r[0] = 0x02; r[1] = 0x83; r[2] = n; return r; };

test("reports writes them in order, one at a time and ledReportMs apart, and calls for one Module run in the order made", async () => {
  const timings: Timings = { ...FAST, ledReportMs: 8 };
  const arrived: { n: number; at: number }[] = [];
  const transport = { write: async (_id: string, reports: Uint8Array[]) => { for (const r of reports) arrived.push({ n: r[2], at: performance.now() }); } } as unknown as Transport;
  const output = createOutput(transport, timings, () => {});
  expect(await output.reports("knob", [report(0)])).toBe(false); // not attached
  output.attach("knob", "knob-1");
  const first = output.reports("knob", [report(1), report(2), report(3)]);
  const second = output.reports("knob", [report(4), report(5)]);
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(arrived.map((a) => a.n)).toEqual([1, 2, 3, 4, 5]);
  for (let i = 1; i < arrived.length; i++) expect(arrived[i].at - arrived[i - 1].at).toBeGreaterThanOrEqual(timings.ledReportMs - 1);
  expect(await output.reports("knob", [])).toBe(true);
  await output.stop();
});

test("reportMs is what a report has cost that attachment lately: the wait and the write; ledReportMs before any was written, and again for a new attachment", async () => {
  const timings: Timings = { ...FAST, ledReportMs: 4 };
  const transport = { write: async () => { await Bun.sleep(6); } } as unknown as Transport;
  const output = createOutput(transport, timings, () => {});
  expect(output.reportMs("knob")).toBe(4);
  output.attach("knob", "knob-1");
  expect(await output.reports("knob", [report(1)])).toBe(true); // one alone, the lane idle before it: counted as a wait and a write all the same
  expect(output.reportMs("knob")).toBeGreaterThanOrEqual(4 + 6 - 1);
  expect(await output.reports("knob", [report(2), report(3), report(4)])).toBe(true);
  expect(output.reportMs("knob")).toBeGreaterThanOrEqual(4 + 6 - 1);
  expect(output.reportMs("knob")).toBeLessThan(40);
  output.attach("knob", "knob-2");
  expect(output.reportMs("knob")).toBe(4);
  await output.stop();
});

test("reports does not wait for the Lighting lane, nor the Lighting lane for it", async () => {
  const timings: Timings = { ...FAST, lightIntervalMs: 400, ledReportMs: 1 };
  const arrived: { cmd: number; at: number }[] = [];
  const transport = { write: async (_id: string, reports: Uint8Array[]) => { for (const r of reports) arrived.push({ cmd: r[1], at: performance.now() }); } } as unknown as Transport;
  const output = createOutput(transport, timings, () => {});
  output.attach("knob", "knob-1");
  output.light("knob", 0, "brightness", 4);
  output.light("knob", 1, "brightness", 5);
  await Bun.sleep(5); // the first Lighting report has gone; the second waits out its 400 ms
  expect(await output.reports("knob", [report(1), report(2), report(3)])).toBe(true); // long before that
  expect(arrived.map((a) => a.cmd)).toEqual([0x2e, 0x83, 0x83, 0x83]);
  await output.drained("knob");
  expect(arrived.map((a) => a.cmd)).toEqual([0x2e, 0x83, 0x83, 0x83, 0x2e]);
  expect(arrived[4].at - arrived[0].at).toBeGreaterThanOrEqual(timings.lightIntervalMs - 1);
  await output.stop();
});

test("to an attachment on the open firmware one output report goes every ledReportMs, whichever lane it is of", async () => {
  const timings: Timings = { ...FAST, lightIntervalMs: 20, ledReportMs: 8 };
  const arrived: { cmd: number; at: number; done: number }[] = [];
  const transport = { write: async (_id: string, reports: Uint8Array[]) => { const a = { cmd: reports[0][1], at: performance.now(), done: 0 }; arrived.push(a); await Bun.sleep(2); a.done = performance.now(); } } as unknown as Transport;
  const output = createOutput(transport, timings, () => {});
  output.attach("knob", "knob-1", true);
  // in one turn: three Lighting reports (20 ms apart, as ever) and a batch of ten
  output.light("knob", 0, "brightness", 4);
  output.light("knob", 1, "brightness", 5);
  output.light("knob", 2, "brightness", 6);
  const batch = output.reports("knob", Array.from({ length: 10 }, (_, i) => report(i)));
  await Promise.all([batch, output.drained("knob")]);
  expect(arrived.filter((a) => a.cmd === 0x2e)).toHaveLength(3);
  expect(arrived.filter((a) => a.cmd === 0x83)).toHaveLength(10);
  // every report was handed over ledReportMs or more after the one before it had been written, of either lane
  for (let i = 1; i < arrived.length; i++) expect(arrived[i].at - arrived[i - 1].done).toBeGreaterThanOrEqual(timings.ledReportMs - 1);
  // and the Lighting reports came in among the batch, not after it: neither lane waits for the other's queue
  expect(arrived.findLastIndex((a) => a.cmd === 0x2e)).toBeLessThan(arrived.length - 1);
  const lit = arrived.filter((a) => a.cmd === 0x2e);
  for (let i = 1; i < lit.length; i++) expect(lit[i].at - lit[i - 1].done).toBeGreaterThanOrEqual(timings.lightIntervalMs - 1);
  await output.stop();
});

test("to an attachment on the vendor firmware Lighting goes as it always did: nothing of ledReportMs holds it", async () => {
  const timings: Timings = { ...FAST, lightIntervalMs: 10, ledReportMs: 200 };
  const arrived: number[] = [];
  const transport = { write: async () => { arrived.push(performance.now()); } } as unknown as Transport;
  const output = createOutput(transport, timings, () => {});
  output.attach("knob", "knob-1");
  const from = performance.now();
  output.light("knob", 0, "brightness", 4);
  output.light("knob", 1, "brightness", 5);
  output.light("knob", 2, "brightness", 6);
  await output.drained("knob");
  expect(arrived).toHaveLength(3);
  expect(arrived[2] - from).toBeLessThan(150);
  await output.stop();
});

test("a report the Transport's guard refused does not count as written: reports resolves false, and nothing else of the Module's is dropped or told lost", async () => {
  const timings: Timings = { ...FAST, lightIntervalMs: 30 };
  const written: number[] = [], logs: string[] = [], lost: string[] = [];
  const transport = { write: async (_id: string, reports: Uint8Array[]) => { if (reports[0][1] === 0x83) throw new Refused("output 02 83 is for a Module on the open firmware, and this one has not said it is"); written.push(reports[0][1]); } } as unknown as Transport;
  const output = createOutput(transport, timings, (l) => logs.push(l), (m) => lost.push(m));
  output.attach("knob", "knob-1");
  output.light("knob", 0, "brightness", 4);
  output.light("knob", 1, "brightness", 5); // goes 30 ms after the first: still pending when the refusal comes
  expect(await output.reports("knob", [report(1), report(2)])).toBe(false);
  await output.drained("knob");
  expect(written).toEqual([0x2e, 0x2e]); // neither refused report was written, and the pending Lighting was not dropped
  expect(lost).toEqual([]);
  expect(logs).toEqual([]); // the Transport has said what it refused: no "write failed" beside it
  await output.stop();
});

test("reports resolves false when the Module is detached or the queue stops meanwhile, and what was not written never is", async () => {
  const timings: Timings = { ...FAST, ledReportMs: 50 };
  const written: number[] = [];
  const transport = { write: async (_id: string, reports: Uint8Array[]) => { for (const r of reports) written.push(r[2]); } } as unknown as Transport;
  const output = createOutput(transport, timings, () => {});
  output.attach("knob", "knob-1");
  const going = output.reports("knob", [report(1), report(2), report(3)]);
  const queued = output.reports("knob", [report(4)]);
  await Bun.sleep(3);
  output.detach("knob");
  expect(await Promise.all([going, queued])).toEqual([false, false]);
  expect(written).toEqual([1]);
  output.attach("knob", "knob-2");
  const again = output.reports("knob", [report(5), report(6)]);
  await Bun.sleep(3);
  await output.stop();
  expect(await again).toBe(false);
  expect(written).toEqual([1, 5]);
  expect(await output.reports("knob", [report(7)])).toBe(false); // every call after a stop is a no-op
});

test("a write of reports that fails resolves false, drops what was queued behind it, and is told as lost; quiet covers a write under way", async () => {
  const ends: (() => void)[] = [];
  let fail = true;
  const transport = {
    write: () => (fail ? Promise.reject(new Error("refused")) : new Promise<void>((resolve) => { ends.push(resolve); })),
  } as unknown as Transport;
  const logs: string[] = [], lost: string[] = [];
  const output = createOutput(transport, FAST, (l) => logs.push(l), (module) => lost.push(module));
  output.attach("base", "base-1");
  const failing = output.reports("base", [report(1), report(2)]);
  const behind = output.reports("base", [report(3)]);
  expect(await Promise.all([failing, behind])).toEqual([false, false]);
  expect(lost).toEqual(["base"]);
  expect(logs).toEqual(["write to base failed: refused"]);
  fail = false;
  const slow = output.reports("base", [report(4)]);
  await Bun.sleep(5);
  let quiet = false;
  void output.quiet("base-1").then(() => { quiet = true; });
  await Bun.sleep(5);
  expect(quiet).toBe(false);
  ends[0]();
  expect(await slow).toBe(true);
  await Bun.sleep(1);
  expect(quiet).toBe(true);
  await output.stop();
});
