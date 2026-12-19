// The link to a Module that lights each LED, over the real Output queue on a simulated MasterHub whose Modules run the open
// firmware and referee every report.
import { afterEach, expect, test } from "bun:test";
import { FAST, until } from "./harness";
import { BLINK, cleanup, GREEN, knobWith, nulls, rig, src, u32 } from "./leds-rig";

afterEach(cleanup);

test("at an attach the Module's bus time is set, and a second Module of the MasterHub is set to agree with the first", async () => {
  const r = await rig();
  r.join("knob");
  await r.link.settled("knob");
  expect(r.fake.busTimeOf("knob").set).toBe(true);
  expect(r.sent("FAKE-knob").slice(0, 2)).toEqual(["82", "82"]); // asked, then set
  r.join("fader");
  await r.link.settled("fader");
  expect(r.fake.busTimeOf("fader").set).toBe(true);
  expect(r.sent("FAKE-fader")[0]).toBe("82");
  expect(r.sent("FAKE-fader").filter((c) => c === "82")).toHaveLength(1); // only set: the group's bus time is known
  const [a, b] = [r.fake.busTimeOf("knob").time, r.fake.busTimeOf("fader").time];
  expect(Math.abs(a - b)).toBeLessThanOrEqual(3);
  expect(r.logs).toEqual([]);
});

test("everything wanted is staged and committed: one Timeline, one run of LEDs, one commit", async () => {
  const r = await rig();
  r.join("knob");
  await r.link.settled("knob");
  // what the attach itself sent: bus time, then everything, which is every LED back on its Light
  expect(r.sent("FAKE-knob")).toEqual(["82", "82", "85", "84", "85"]);
  expect(r.got("FAKE-knob").filter((x) => x.bytes[1] === 0x85)[0].bytes[2]).toBe(2); // forget first
  const before = r.sent("FAKE-knob").length;
  r.link.want("knob", knobWith({ 3: src(BLINK, 0), 4: src(BLINK, 250), 5: src(BLINK, 500) }));
  await r.link.settled("knob");
  expect(r.sent("FAKE-knob").slice(before)).toEqual(["83", "84", "85"]);
  const held = r.fake.ledSources("knob");
  expect(held.map((s) => s?.phase ?? null)).toEqual([null, null, null, 0, 250, 500, null, null, null]);
  expect(new Set(held.slice(3, 6).map((s) => s!.slot)).size).toBe(1);
  expect(new Set(held.slice(3, 6).map((s) => s!.start)).size).toBe(1);
  expect(r.fake.leds("knob").slice(3, 6).every((c) => c === "#ff0000" || c === "#000000")).toBe(true);
});

test("Timelines equal by value share a slot; a change of one phase is one 84 and a commit; nothing changed, nothing sent", async () => {
  const r = await rig();
  r.join("knob");
  r.link.want("knob", knobWith({ 0: src(structuredClone(BLINK)), 8: src(structuredClone(BLINK), 100), 4: src(GREEN) }));
  await r.link.settled("knob");
  const held = r.fake.ledSources("knob");
  expect(held[0]!.slot).toBe(held[8]!.slot);
  expect(held[4]!.slot).not.toBe(held[0]!.slot);
  expect(r.sent("FAKE-knob").filter((c) => c === "83")).toHaveLength(2);
  expect(r.fake.leds("knob")[4]).toBe("#00ff00");

  let before = r.sent("FAKE-knob").length;
  r.link.want("knob", knobWith({ 0: src(BLINK), 8: src(BLINK, 300), 4: src(GREEN) }));
  await r.link.settled("knob");
  expect(r.sent("FAKE-knob").slice(before)).toEqual(["84", "85"]);
  expect(r.fake.ledSources("knob")[8]!.phase).toBe(300);

  before = r.sent("FAKE-knob").length;
  r.link.want("knob", knobWith({ 0: src(BLINK), 8: src(BLINK, 300), 4: src(GREEN) }));
  await r.link.settled("knob");
  await Bun.sleep(40);
  expect(r.sent("FAKE-knob").slice(before)).toEqual([]);

  r.link.want("knob", nulls(9));
  await r.link.settled("knob");
  expect(r.sent("FAKE-knob").slice(before)).toEqual(["84", "84", "84", "85"]); // LEDs 0, 4 and 8 are no neighbours: a report each
  expect(r.fake.ledSources("knob")).toEqual(nulls(9));
});

test("LEDs given back in separate runs take a report each, and a run on a Timeline is cut at 27 LEDs", async () => {
  const r = await rig();
  r.join("fader");
  r.link.want("fader", Array.from({ length: 40 }, (_, i) => src(BLINK, i * 10)));
  await r.link.settled("fader");
  const runs = r.got("FAKE-fader").filter((x) => x.bytes[1] === 0x84 && x.bytes[4] === 1).map((x) => [x.bytes[2], x.bytes[3]]);
  expect(runs).toEqual([[0, 27], [27, 13]]);
  expect(r.fake.ledSources("fader").map((s) => s!.phase)).toEqual(Array.from({ length: 40 }, (_, i) => i * 10));
  const before = r.got("FAKE-fader").length;
  r.link.want("fader", Array.from({ length: 40 }, (_, i) => (i === 3 || i === 20 ? null : src(BLINK, i * 10))));
  await r.link.settled("fader");
  expect(r.got("FAKE-fader").slice(before).map((x) => [...x.bytes.subarray(1, 5)])).toEqual([[0x84, 3, 1, 0], [0x84, 20, 1, 0], [0x85, 0, expect.any(Number), expect.any(Number)]]);
});

test("a source's start on the wire is the bus time at which the shared clock read it, the same on every Module of the group", async () => {
  const r = await rig();
  r.clock.ms = 5000;
  r.join("knob");
  r.join("fader");
  r.join("base");
  r.link.want("knob", knobWith({ 0: src(BLINK, 0, 0), 1: src(BLINK, 0, 4000) }));
  r.link.want("fader", [src(BLINK, 0, 0), ...nulls(39)]);
  r.link.want("base", [src(BLINK, 7, 0), ...nulls(21)]);
  await Promise.all(["knob", "fader", "base"].map((m) => r.link.settled(m)));
  const now = r.fake.busTimeOf("knob").time;
  const knob = r.fake.ledSources("knob");
  expect((knob[1]!.start - knob[0]!.start) >>> 0).toBe(4000);
  expect(r.fake.ledSources("fader")[0]!.start).toBe(knob[0]!.start);
  expect(r.fake.ledSources("base")[0]!.start).toBe(knob[0]!.start);
  // so two Modules show the same instant of the same Timeline
  const T = now + 10_000;
  expect(r.fake.leds("fader", T)[0]).toBe(r.fake.leds("knob", T)[0]);
});

test("the start is the bus time at which the shared clock read it: 5000 ms before the group's bus time was fixed", async () => {
  const r = await rig();
  r.clock.ms = 5000; // and it stands there throughout
  const b0 = r.fake.busTimeOf("knob").time; // the first Module of a group is set to its own count, so its bus time does not jump
  r.join("knob");
  r.link.want("knob", knobWith({ 0: src(BLINK, 0, 0), 1: src(BLINK, 0, 5000) }));
  await r.link.settled("knob");
  const b1 = r.fake.busTimeOf("knob").time;
  const [zero, now] = r.fake.ledSources("knob").slice(0, 2).map((s) => s!.start);
  expect((now - zero) >>> 0).toBe(5000);
  expect(now).toBeGreaterThanOrEqual(b0 - 1); // a start of "the clock's now" is a bus time between the join and the commit
  expect(now).toBeLessThanOrEqual(b1);
});

test("Review Focus 2: a change that arrives while a commit waits is not sent until that commit has passed, and then only the newest is", async () => {
  const r = await rig(undefined, { ledLeadMs: 150 }); // a commit far enough ahead that a busy machine does not let it pass between two lines here
  r.join("knob");
  await r.link.settled("knob");
  const first = r.got("FAKE-knob").length;
  r.link.want("knob", knobWith({ 0: src(BLINK, 100) }));
  await until(() => r.got("FAKE-knob").length >= first + 3); // 83, 84, 85: the first batch has been sent
  await Bun.sleep(1);
  r.link.want("knob", knobWith({ 0: src(BLINK, 200) }));
  await Bun.sleep(1);
  r.link.want("knob", knobWith({ 0: src(BLINK, 300) }));
  await r.link.settled("knob");
  const log = r.got("FAKE-knob").slice(first);
  expect(log.map((x) => x.bytes[1].toString(16))).toEqual(["83", "84", "85", "84", "85"]); // the phase 200 was never sent
  expect(log[3].bytes[10] | (log[3].bytes[11] << 8)).toBe(300);
  expect(r.fake.ledSources("knob")[0]!.phase).toBe(300);
  // Nothing of the second batch reached the Module before the first commit's bus time had passed by a frame.
  const C1 = u32(log[2].bytes, 3), C2 = u32(log[4].bytes, 3);
  const offset = r.fake.busTimeOf("knob").time - performance.now(); // bus time less performance.now(), to a ms
  expect(log[3].at + offset).toBeGreaterThanOrEqual(C1 + 20 - 2);
  expect(C2 - C1).toBeGreaterThanOrEqual(20 + 150);
});

test("Review Focus 1: a Module that leaves and joins again is set its bus time again and sent everything, the given-back LEDs too", async () => {
  const r = await rig();
  r.join("knob");
  r.join("fader"); // it never leaves: the MasterHub's bus time is kept by it
  const wanted = knobWith({ 2: src(BLINK, 100), 3: src(BLINK, 200), 7: src(GREEN) });
  r.link.want("knob", wanted);
  r.link.want("fader", [src(BLINK, 100), ...nulls(39)]);
  await Promise.all([r.link.settled("knob"), r.link.settled("fader")]);
  const before = r.fake.ledSources("knob");
  r.fake.unplug("knob");
  r.leave("knob");
  r.fake.plug("knob");
  expect(r.fake.busTimeOf("knob").set).toBe(false);
  expect(r.fake.ledSources("knob")).toEqual(nulls(9));
  r.join("knob");
  await r.link.settled("knob");
  expect(r.fake.busTimeOf("knob").set).toBe(true);
  const log = r.got("FAKE-knob").filter((x) => x.type === "output");
  expect(log.map((x) => x.bytes[1].toString(16))).toEqual(["82", "85", "83", "83", "84", "84", "84", "84", "84", "85"]);
  expect(log[1].bytes[2]).toBe(2); // 85 forget
  // every LED was named: 0-1 back, 2-3 the blink (two phases, one run), 4-6 back, 7 green, 8 back
  expect(log.filter((x) => x.bytes[1] === 0x84).map((x) => [x.bytes[2], x.bytes[3], x.bytes[4]])).toEqual([[0, 2, 0], [2, 2, 1], [4, 3, 0], [7, 1, 1], [8, 1, 0]]);
  const after = r.fake.ledSources("knob");
  expect(after.map((s) => s && { start: s.start, phase: s.phase })).toEqual(before.map((s) => s && { start: s.start, phase: s.phase })); // in step with the Module that never left
  expect(after[2]!.start).toBe(r.fake.ledSources("fader")[0]!.start);
});

test("Review Focus 1: after a write that failed in the middle of a batch, the next batch sends everything", async () => {
  const r = await rig();
  r.join("knob");
  r.link.want("knob", knobWith({ 2: src(BLINK, 100) }));
  await r.link.settled("knob");
  const before = r.got("FAKE-knob").length;
  r.fake.failWrites("knob", 1);
  r.link.want("knob", knobWith({ 2: src(BLINK, 100), 5: src(GREEN) }));
  await until(() => r.logs.some((l) => l.includes("failed")));
  await r.link.settled("knob");
  const log = r.got("FAKE-knob").slice(before).map((x) => x.bytes);
  // the first report of the batch (83, the green) never reached the Module; then everything: forget, both slots, every LED, commit
  expect(log.map((x) => x[1].toString(16))).toEqual(["85", "83", "83", "84", "84", "84", "84", "84", "85"]);
  expect(log[0][2]).toBe(2);
  expect(r.fake.ledSources("knob").map((s) => s?.phase ?? null)).toEqual([null, null, 100, null, null, 0, null, null, null]);
  expect(r.fake.leds("knob")[5]).toBe("#00ff00");
  expect(r.logs).toEqual(["write to knob failed: write to knob-3 failed"].map(() => expect.stringContaining("failed")));
});

test("Modules of one group changed in one turn carry the same commit time, far enough ahead for the busiest of them", async () => {
  const r = await rig(undefined, { ledReportMs: 3, ledMarginMs: 30 }); // the real numbers: 33 reports need 3 x 33 + 30 = 129 ms, far over the 15 ms every commit gets
  r.join("knob");
  r.join("fader");
  await Promise.all([r.link.settled("knob"), r.link.settled("fader")]);
  const [k, f] = [r.got("FAKE-knob").length, r.got("FAKE-fader").length];
  r.link.want("knob", knobWith({ 0: src(BLINK) }));
  // 16 Timelines on the Fader module's LEDs: 16 reports 83, 16 runs, and the given-back LEDs between
  r.link.want("fader", Array.from({ length: 40 }, (_, i) => (i < 16 ? src({ period: 100 + i, keyframes: BLINK.keyframes.slice(0, 1) }) : null)));
  await Promise.all([r.link.settled("knob"), r.link.settled("fader")]);
  const knob = r.got("FAKE-knob").slice(k), fader = r.got("FAKE-fader").slice(f);
  expect(knob.map((x) => x.bytes[1])).toEqual([0x83, 0x84, 0x85]);
  expect(fader).toHaveLength(16 + 16 + 1);
  const C = u32(knob[2].bytes, 3);
  expect(u32(fader.at(-1)!.bytes, 3)).toBe(C);
  const offset = r.fake.busTimeOf("knob").time - performance.now();
  // What a report costs (3 ms, and what the timer and the write add to it: little here) x reports + the margin, from when the
  // batch was built; its first report reached the Module a moment after that.
  expect(C - (fader[0].at + offset)).toBeGreaterThan(FAST.ledLeadMs); // far over the least lead, however late a busy machine delivered that first report
  expect(C - (fader[0].at + offset)).toBeLessThanOrEqual(2 * (3 * 33 + 30)); // and no multiple of it
  expect(r.fake.ledSources("fader").filter((s) => s !== null)).toHaveLength(16);
  expect(new Set(r.fake.ledSources("fader").slice(0, 16).map((s) => s!.slot)).size).toBe(16);
});

test("two MasterHubs keep a bus time each", async () => {
  const r = await rig([["base", "knob"], ["base", "knob"]]);
  r.join("knob", "FAKE-knob", "base");
  r.join("knob2", "FAKE-knob-2", "base2");
  r.link.want("knob", knobWith({ 0: src(BLINK) }));
  r.link.want("knob2", knobWith({ 0: src(BLINK) }));
  await Promise.all([r.link.settled("knob"), r.link.settled("knob2")]);
  expect(r.sent("FAKE-knob-2").slice(0, 2)).toEqual(["82", "82"]); // asked for itself
  const [a, b] = [r.fake.busTimeOf("FAKE-knob"), r.fake.busTimeOf("FAKE-knob-2")];
  expect(a.set && b.set).toBe(true);
  expect((a.time - b.time) & 0x7ff).not.toBe(0);
  // each start is the same moment of the shared clock on its own bus: the two LEDs change together to within a few ms
  const [sa, sb] = [r.fake.ledSources("FAKE-knob")[0]!.start, r.fake.ledSources("FAKE-knob-2")[0]!.start];
  expect(Math.abs((((a.time - sa) - (b.time - sb)) | 0))).toBeLessThanOrEqual(6);
  expect(r.logs).toEqual([]);
});

test("a Module set to a bus time it does not take (it is on another clock than its group) is logged and kept by itself", async () => {
  const r = await rig([["base", "knob"], ["base", "knob"]]);
  r.join("knob", "FAKE-knob", "base");
  await r.link.settled("knob");
  r.join("knob2", "FAKE-knob-2", "base"); // said to share the first MasterHub's clock, and it does not: its frame number is another
  r.link.want("knob2", knobWith({ 0: src(BLINK) }));
  await r.link.settled("knob2");
  expect(r.logs).toHaveLength(1);
  expect(r.logs[0]).toStartWith("knob2: its bus time is ");
  expect(r.fake.ledSources("FAKE-knob-2")[0]).not.toBeNull(); // and it is driven all the same, on its own bus time
});

test("a Module that never answers 82 is logged once and sent nothing more until it is attached again", async () => {
  const r = await rig();
  r.deaf.add("knob");
  r.join("knob");
  r.link.want("knob", knobWith({ 0: src(BLINK) }));
  await r.link.settled("knob");
  expect(r.logs).toEqual(["knob did not answer for its bus time within 500 ms: its LEDs are left as they are until it joins again"]);
  r.link.want("knob", knobWith({ 1: src(BLINK) }));
  r.link.lost("knob");
  await r.link.settled("knob");
  await Bun.sleep(30);
  expect(r.sent("FAKE-knob")).toEqual(["82"]);
  // a Module of the same group that does answer is not held up by it
  r.join("fader");
  r.link.want("fader", [src(BLINK), ...nulls(39)]);
  await r.link.settled("fader");
  expect(r.fake.ledSources("fader")[0]).not.toBeNull();
  // attached again, it is asked again
  r.deaf.delete("knob");
  r.leave("knob");
  r.join("knob");
  await r.link.settled("knob");
  expect(r.fake.ledSources("knob")[1]).not.toBeNull();
  expect(r.logs).toHaveLength(1);
});

test("more than 16 Timelines for one Module never reaches the link; if it does, it is logged and those LEDs stay on their Lights", async () => {
  const r = await rig();
  r.join("fader");
  r.link.want("fader", Array.from({ length: 40 }, (_, i) => (i < 18 ? src({ period: 100 + i, keyframes: BLINK.keyframes.slice(0, 1) }) : null)));
  await r.link.settled("fader");
  expect(r.logs).toEqual(["fader is asked for 18 Timelines and holds 16: the LEDs of the last 2 are left on their Lights"]);
  expect(r.fake.ledSources("fader").map((s) => s !== null)).toEqual(Array.from({ length: 40 }, (_, i) => i < 16));
});

test("a slot is used again once nothing plays its Timeline, so a Module never runs out while 16 are wanted", async () => {
  const r = await rig();
  r.join("fader");
  for (let round = 0; round < 3; round++) {
    r.link.want("fader", Array.from({ length: 40 }, (_, i) => (i < 16 ? src({ period: 100 + 16 * round + i, keyframes: BLINK.keyframes.slice(0, 1) }) : null)));
    await r.link.settled("fader");
  }
  expect(r.logs).toEqual([]);
  expect(new Set(r.fake.ledSources("fader").slice(0, 16).map((s) => s!.slot)).size).toBe(16);
  expect(r.fake.leds("fader").slice(0, 16)).toEqual(Array(16).fill("#ff0000"));
});

test("stop gives every LED of every attached Module back at once, and nothing is sent after it", async () => {
  const r = await rig();
  r.join("knob");
  r.join("fader");
  r.link.want("knob", knobWith({ 0: src(BLINK), 8: src(GREEN) }));
  r.link.want("fader", Array.from({ length: 40 }, () => src(BLINK)));
  await Promise.all([r.link.settled("knob"), r.link.settled("fader")]);
  r.link.want("fader", Array.from({ length: 40 }, () => src(GREEN))); // a batch on its way, a commit waiting
  await Bun.sleep(3);
  await r.link.stop();
  expect(r.fake.ledSources("knob")).toEqual(nulls(9));
  expect(r.fake.ledSources("fader")).toEqual(nulls(40));
  const [k, f] = [r.sent("FAKE-knob").length, r.sent("FAKE-fader").length];
  r.link.want("knob", knobWith({ 0: src(BLINK) }));
  r.link.lost("fader");
  await r.link.settled("knob");
  await Bun.sleep(40);
  expect([r.sent("FAKE-knob").length, r.sent("FAKE-fader").length]).toEqual([k, f]);
  expect(r.fake.ledSources("fader")).toEqual(nulls(40)); // the commit that was waiting did not bring anything back
});

test("heard takes a bus time report and nothing else", async () => {
  const r = await rig();
  r.join("knob");
  await r.link.settled("knob");
  const turn = new Uint8Array(64); turn.set([0x01, 0x2a, 0x05, 0x00, 0x00, 0x03, 0x01, 0xff, 0xff]);
  expect(r.link.heard("knob", turn)).toBe(false);
  const answer = new Uint8Array(64); answer.set([0x01, 0x82, 0x09, 0x00, 0x01, 0, 0, 0, 0, 0, 1, 16, 8]);
  expect(r.link.heard("knob", answer)).toBe(true); // not asked for, and still no Control's report
  expect(r.link.heard("nothing", answer)).toBe(true);
});

test("the commit lies far enough ahead for writes that take time: 40 LEDs a report each, 2 ms a write, and the commit report still arrives before its bus time", async () => {
  const r = await rig(undefined, { ledReportMs: 3, ledLeadMs: 50, ledMarginMs: 60 }); // the real pace, and twice the real margin for a busy machine
  r.fake.slowWrites("fader", 2);
  r.join("knob");
  r.join("fader");
  await Promise.all([r.link.settled("knob"), r.link.settled("fader")]);
  const [k, f] = [r.got("FAKE-knob").length, r.got("FAKE-fader").length];
  r.link.want("knob", knobWith({ 0: src(BLINK) }));
  r.link.want("fader", Array.from({ length: 40 }, (_, i) => src(BLINK, 0, i))); // a start each: a report each
  await Promise.all([r.link.settled("knob"), r.link.settled("fader")]);
  const knob = r.got("FAKE-knob").slice(k), fader = r.got("FAKE-fader").slice(f);
  expect(fader.map((x) => x.bytes[1])).toEqual([0x83, ...Array(40).fill(0x84), 0x85]);
  const C = u32(fader.at(-1)!.bytes, 3);
  expect(u32(knob.at(-1)!.bytes, 3)).toBe(C);
  // Without the write time the lead is 3 ms x 42 + the margin, and the commit report, 5 ms and more after the one before it, comes after C.
  expect((C - r.busAt("FAKE-fader", fader.at(-1)!.at)) | 0).toBeGreaterThan(0);
});

test("one change over two Modules lands at one instant also while one of them has a commit waiting: the group waits for it and goes together", async () => {
  const r = await rig(undefined, { ledLeadMs: 150 }); // the first commit certainly still waits when the change comes
  r.join("knob");
  r.join("base");
  await Promise.all([r.link.settled("knob"), r.link.settled("base")]);
  const [k, b] = [r.got("FAKE-knob").length, r.got("FAKE-base").length];
  r.link.want("knob", knobWith({ 0: src(GREEN) })); // a batch for the Knob module alone: its commit waits 150 ms
  await until(() => r.got("FAKE-knob").length >= k + 3);
  // one change, two Modules, one turn
  r.link.want("knob", knobWith({ 0: src(GREEN), 1: src(BLINK) }));
  r.link.want("base", [src(BLINK), ...nulls(21)]);
  await Bun.sleep(20);
  expect(r.got("FAKE-base").length).toBe(b); // the Base, which could go at once, waits for the Knob module
  await Promise.all([r.link.settled("knob"), r.link.settled("base")]);
  const knob = r.got("FAKE-knob").slice(k), base = r.got("FAKE-base").slice(b);
  expect(knob.map((x) => x.bytes[1])).toEqual([0x83, 0x84, 0x85, 0x83, 0x84, 0x85]);
  expect(base.map((x) => x.bytes[1])).toEqual([0x83, 0x84, 0x85]);
  const C = u32(knob[5].bytes, 3);
  expect(u32(base[2].bytes, 3)).toBe(C);
  // so both show it from the same drawn frame on
  const frame = Math.ceil(C / 20) * 20;
  expect([r.fake.leds("knob", frame)[1], r.fake.leds("base", frame)[0]].every((c) => c !== null)).toBe(true);
  expect(r.fake.stagedWhileWaiting("knob")).toBe(0);
});
