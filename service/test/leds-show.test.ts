// The layer that holds what each LED shows, over a link that only records what it is asked.
import { expect, test } from "bun:test";
import type { LedLink, LedSource } from "../src/leds/link";
import { createLeds, type Leds } from "../src/leds/show";
import type { Timeline } from "../src/leds/timeline";
import type { LedMessage } from "../src/messages";

const BLINK: Timeline = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
const GREEN: Timeline = { period: 1, keyframes: [{ at: 0, colour: "#00ff00", fade: false }] };
const WHITE: Timeline = { period: 1, keyframes: [{ at: 0, colour: "#ffffff", fade: false }] };
const steadyOf = (colour: string): Timeline => ({ period: 1, keyframes: [{ at: 0, colour, fade: false }] });
/** The n-th of many distinct Timelines. */
const nth = (n: number): Timeline => ({ period: 100 + n, keyframes: [{ at: 0, colour: "#010101", fade: false }] });
const show = (timeline: Timeline, phase = 0, start = 0) => ({ timeline, phase, start });

interface Rig {
  leds: Leds;
  told: LedMessage[];
  steady: [string, number][];
  logs: string[];
  /** What the link was asked, in order: `attach knob base`, `detach knob`, `lost knob`, `want knob`. */
  calls: string[];
  /** The newest list wanted of each Module. */
  wants: Map<string, (LedSource | null)[]>;
  /** Told messages and calls since the last take. */
  take(): { told: LedMessage[]; calls: string[]; steady: [string, number][] };
}

function rig(): Rig {
  const told: LedMessage[] = [], steady: [string, number][] = [], logs: string[] = [], calls: string[] = [], wants = new Map<string, (LedSource | null)[]>();
  const link: LedLink = {
    attach: (module, group) => { calls.push(`attach ${module} ${group}`); },
    detach: (module) => { calls.push(`detach ${module}`); },
    want: (module, list) => { calls.push(`want ${module}`); wants.set(module, list.map((l) => l && structuredClone(l))); },
    heard: () => false,
    lost: (module) => { calls.push(`lost ${module}`); },
    settled: async () => {},
    stop: async () => { calls.push("stop"); },
  };
  const leds = createLeds({ link, log: (l) => logs.push(l), tell: (m) => told.push(structuredClone(m)), steadyChanged: (module, light) => steady.push([module, light]) });
  return { leds, told, steady, logs, calls, wants, take: () => ({ told: told.splice(0), calls: calls.splice(0), steady: steady.splice(0) }) };
}

/** A rig with an open-firmware Knob module joined. */
function open(module = "knob"): Rig {
  const r = rig();
  r.leds.firmware(module, "90.00.01.00");
  r.leds.restore(module, "base");
  return r;
}

test("a join of a Module that lights each LED attaches the link and wants what it is to show; one that lights whole Lights is left to its Lights", () => {
  const r = rig();
  expect(r.leds.each("knob")).toBe(false); // before the first join
  r.leds.firmware("knob", "90.00.01.00");
  expect(r.leds.each("knob")).toBe(true);
  r.leds.restore("knob", "base");
  expect(r.take().calls).toEqual(["attach knob base", "want knob"]);
  expect(r.wants.get("knob")).toEqual(Array(9).fill(null));
  r.leds.firmware("fader", "01.00.05.00");
  r.leds.restore("fader", "base");
  expect(r.leds.each("fader")).toBe(false);
  expect(r.take().calls).toEqual([]);
  r.leds.lost("knob"); r.leds.lost("fader");
  expect(r.take().calls).toEqual(["lost knob"]);
  r.leds.left("knob"); r.leds.left("fader");
  expect(r.take().calls).toEqual(["detach knob"]);
});

test("two layers: what the LED's own holder plays is over what the Light's holder plays, which shows again when the first goes", () => {
  const r = open();
  r.take();
  expect(r.leds.play("ring", "knob:0.1", "light", show(GREEN))).toBeUndefined();
  expect(r.take()).toEqual({ told: [{ type: "led", place: "knob:0.1", show: { timeline: GREEN, phase: 0, start: 0, placement: "ring" } }], calls: ["want knob"], steady: [] });
  expect(r.wants.get("knob")![1]).toEqual({ timeline: GREEN, phase: 0, start: 0 });
  expect(r.leds.play("one", "knob:0.1", "led", show(BLINK, 250, 77))).toBeUndefined();
  expect(r.take().told).toEqual([{ type: "led", place: "knob:0.1", show: { timeline: BLINK, phase: 250, start: 77, placement: "one" } }]);
  expect(r.wants.get("knob")![1]).toEqual({ timeline: BLINK, phase: 250, start: 77 });
  // the covered layer changes: Clients are told nothing, and nothing new is wanted
  expect(r.leds.play("ring", "knob:0.1", "light", show(steadyOf("#0000ff")))).toBeUndefined();
  expect(r.take()).toEqual({ told: [], calls: [], steady: [] });
  expect(r.leds.shows()).toEqual([{ place: "knob:0.1", show: { timeline: BLINK, phase: 250, start: 77, placement: "one" } }]);
  // the LED's holder goes: what the Light's holder set last shows
  r.leds.clear("one");
  expect(r.take().told).toEqual([{ type: "led", place: "knob:0.1", show: { timeline: steadyOf("#0000ff"), phase: 0, start: 0, placement: "ring" } }]);
  expect(r.wants.get("knob")![1]).toEqual({ timeline: steadyOf("#0000ff"), phase: 0, start: 0 });
  r.leds.clear("ring");
  expect(r.take().told).toEqual([{ type: "led", place: "knob:0.1", show: null }]);
  expect(r.wants.get("knob")).toEqual(Array(9).fill(null));
  expect(r.leds.shows()).toEqual([]);
});

test("a play of null takes away what that Placement set in that layer, and only that", () => {
  const r = open();
  r.leds.play("ring", "knob:1.0", "light", show(GREEN));
  r.leds.play("one", "knob:1.0", "led", show(BLINK));
  r.take();
  expect(r.leds.play("other", "knob:1.0", "led", null)).toBeUndefined(); // not its own
  expect(r.leds.play("one", "knob:1.0", "light", null)).toBeUndefined(); // not that layer
  expect(r.take()).toEqual({ told: [], calls: [], steady: [] });
  r.leds.play("one", "knob:1.0", "led", null);
  expect(r.take().told).toEqual([{ type: "led", place: "knob:1.0", show: { timeline: GREEN, phase: 0, start: 0, placement: "ring" } }]);
  // the same again shows nothing new
  r.leds.play("ring", "knob:1.0", "light", show(structuredClone(GREEN)));
  expect(r.take()).toEqual({ told: [], calls: [], steady: [] });
});

test("a Timeline goes through the share when it is taken: what is held, told and wanted is the colour sent", () => {
  const r = open();
  r.leds.play("one", "knob:2.2", "led", show(WHITE));
  const shared = steadyOf("#6e6e6e");
  expect(r.leds.shows()).toEqual([{ place: "knob:2.2", show: { timeline: shared, phase: 0, start: 0, placement: "one" } }]);
  expect(r.told.at(-1)).toEqual({ type: "led", place: "knob:2.2", show: { timeline: shared, phase: 0, start: 0, placement: "one" } });
  expect(r.wants.get("knob")![8]).toEqual({ timeline: shared, phase: 0, start: 0 });
  const given = show(WHITE);
  r.leds.play("one", "knob:2.1", "led", given);
  expect(given.timeline.keyframes[0].colour).toBe("#ffffff"); // the caller's own is not changed
});

test("only an LED Place plays", () => {
  const r = open();
  expect(r.leds.play("one", "knob:0", "led", show(GREEN))).toBe("knob:0 is not an LED");
  expect(r.leds.play("one", "key:0", "led", show(GREEN))).toBe("key:0 is not an LED");
  expect(r.leds.play("one", "knob:0.3", "led", show(GREEN))).toBe("knob:0.3 is not an LED");
  expect(r.leds.shows()).toEqual([]);
});

for (const firmware of ["90.00.01.00", "01.00.05.00"]) {
  test(`Review Focus 3: a 17th Timeline on one Module is refused, counting what is held underneath (firmware ${firmware})`, () => {
    const r = rig();
    r.leds.firmware("base", firmware);
    r.leds.restore("base", "base");
    // 16 distinct Timelines across both layers: ten that show, and six underneath LEDs that show another
    for (let i = 0; i < 10; i++) expect(r.leds.play("top", `base.${i}`, "led", show(nth(i)))).toBeUndefined();
    for (let i = 0; i < 6; i++) expect(r.leds.play("under", `base.${i}`, "light", show(nth(10 + i)))).toBeUndefined();
    const before = structuredClone(r.leds.shows());
    r.take();
    const refusal = "base can hold 16 Timelines, and this would be the 17th: the LED keeps what it showed";
    expect(r.leds.play("top", "base.20", "led", show(nth(16)))).toBe(refusal);
    expect(r.leds.play("under", "base.20", "light", show(nth(16)))).toBe(refusal);
    expect(r.leds.shows()).toEqual(before);
    expect(r.take()).toEqual({ told: [], calls: [], steady: [] });
    // one that equals one of the 16 is taken, on any LED, in either layer
    expect(r.leds.play("top", "base.20", "led", show(structuredClone(nth(12)), 5))).toBeUndefined();
    expect(r.leds.play("under", "base.21", "light", show(nth(3)))).toBeUndefined();
    // and so is a new one in place of the only use of another
    expect(r.leds.play("under", "base.0", "light", show(nth(16)))).toBeUndefined(); // nth(10) was held there alone
    expect(r.leds.play("under", "base.0", "light", show(nth(10)))).toBeUndefined();
    // another Module has 16 of its own
    expect(r.leds.play("top", "knob:0.0", "led", show(nth(40)))).toBeUndefined();
    // when one goes, there is room again
    r.leds.clear("under");
    expect(r.leds.play("top", "base.19", "led", show(nth(17)))).toBeUndefined();
    expect(r.logs).toEqual([]);
  });
}

test("the share comes before the count: Timelines that are one after the share take one slot", () => {
  const r = open("base");
  for (let i = 0; i < 15; i++) r.leds.play("a", `base.${i}`, "led", show(nth(i)));
  expect(r.leds.play("a", "base.15", "led", show(steadyOf("#ffffff")))).toBeUndefined();
  expect(r.leds.play("a", "base.16", "led", show(steadyOf("#6e6e6e")))).toBeUndefined(); // what white is sent as
  expect(typeof r.leds.play("a", "base.17", "led", show(steadyOf("#6e6e6f")))).toBe("string");
});

test("dark: every Module that lights each LED is wanted all on its Lights, and waking wants what is in force, with the same starts; Clients are told nothing", () => {
  const r = open();
  r.leds.play("one", "knob:0.1", "led", show(BLINK, 100, 4242));
  r.leds.play("one", "knob:2.0", "led", show(GREEN));
  const awake = structuredClone(r.wants.get("knob"));
  r.take();
  r.leds.setDark(true);
  expect(r.take()).toEqual({ told: [], calls: ["want knob"], steady: [] });
  expect(r.wants.get("knob")).toEqual(Array(9).fill(null));
  // what is played in the dark is held and told, and not wanted of the Module
  r.leds.play("one", "knob:1.1", "led", show(GREEN));
  expect(r.wants.get("knob")).toEqual(Array(9).fill(null));
  expect(r.take().told).toHaveLength(1);
  expect(r.leds.shows()).toHaveLength(3);
  r.leds.play("one", "knob:1.1", "led", null);
  r.take();
  r.leds.setDark(false);
  expect(r.take()).toEqual({ told: [], calls: ["want knob"], steady: [] });
  expect(r.wants.get("knob")).toEqual(awake);
  r.leds.setDark(false);
  expect(r.take().calls).toEqual([]);
  // a Module that joins in the dark is brought up dark
  r.leds.setDark(true);
  r.leds.left("knob");
  r.leds.restore("knob", "base");
  expect(r.wants.get("knob")).toEqual(Array(9).fill(null));
});

test("a Module that lights whole Lights: a Light with an LED set alone is steady in the brightest keyframe of its lowest such LED", () => {
  const r = rig();
  r.leds.firmware("knob", "01.00.05.00");
  r.leds.restore("knob", "base");
  expect(r.leds.steady("knob", 1)).toBeUndefined();
  const dim: Timeline = { period: 100, keyframes: [{ at: 0, colour: "#000010", fade: false }, { at: 50, colour: "#001000", fade: true }] };
  r.leds.play("one", "knob:1.2", "led", show(dim));
  expect(r.leds.steady("knob", 1)).toBe("#000010"); // the first of the two as bright
  expect(r.take()).toMatchObject({ calls: [], steady: [["knob", 1]] });
  // a blink that begins dark still shows
  const late: Timeline = { period: 1000, keyframes: [{ at: 0, colour: "#000000", fade: false }, { at: 500, colour: "#ff0000", fade: false }] };
  r.leds.play("two", "knob:1.0", "led", show(late));
  expect(r.leds.steady("knob", 1)).toBe("#ff0000"); // the lower LED
  expect(r.take()).toMatchObject({ calls: [], steady: [["knob", 1]] });
  expect(r.leds.steady("knob", 0)).toBeUndefined();
  expect(r.leds.steady("knob", 2)).toBeUndefined();
  // a change that leaves the answer as it was calls nothing
  r.leds.play("one", "knob:1.2", "led", show(GREEN));
  expect(r.take().steady).toEqual([]);
  // an LED held underneath counts when it is what shows
  r.leds.play("ring", "knob:1.1", "light", show(steadyOf("#0000ff")));
  expect(r.take().steady).toEqual([]);
  r.leds.clear("two");
  expect(r.leds.steady("knob", 1)).toBe("#0000ff");
  expect(r.take().steady).toEqual([["knob", 1]]);
  r.leds.clear("ring");
  expect(r.leds.steady("knob", 1)).toBe("#00ff00");
  r.leds.clear("one");
  expect(r.leds.steady("knob", 1)).toBeUndefined();
  expect(r.take()).toMatchObject({ calls: [], steady: [["knob", 1], ["knob", 1]] });
  // over the share: the colour after it
  r.leds.play("one", "knob:0.0", "led", show({ period: 10, keyframes: [{ at: 0, colour: "#ffffff", fade: false }, { at: 5, colour: "#000000", fade: false }] }));
  expect(r.leds.steady("knob", 0)).toBe("#6e6e6e");
  // Clients are told each LED all the same: an arrangement is the same on either firmware
  expect(r.told.filter((m) => m.place === "knob:0.0")).toHaveLength(1);
});

test("a Module that comes back on the other firmware: both paths are settled again", () => {
  const r = open();
  r.leds.play("one", "knob:1.1", "led", show(BLINK));
  r.leds.play("one", "knob:2.0", "led", show(GREEN));
  expect(r.leds.steady("knob", 1)).toBeUndefined(); // it lights each LED
  r.leds.left("knob");
  r.take();
  // back on the vendor firmware: its Lights go steady, and nothing goes to the link
  r.leds.firmware("knob", "01.00.05.00");
  expect(r.leds.each("knob")).toBe(false);
  expect(r.leds.steady("knob", 1)).toBe("#ff0000");
  expect(r.leds.steady("knob", 2)).toBe("#00ff00");
  r.leds.restore("knob", "base");
  let t = r.take();
  expect(t.calls.filter((c) => c !== "detach knob")).toEqual([]);
  expect(t.steady.sort()).toEqual([["knob", 1], ["knob", 2]]);
  // while attached on the open firmware and told the vendor's at a re-join with no leave between (a resume): the link is let go
  r.leds.firmware("knob", "90.00.01.00");
  r.leds.restore("knob", "base");
  t = r.take();
  expect(t.calls).toEqual(["attach knob base", "want knob"]);
  expect(t.steady.sort()).toEqual([["knob", 1], ["knob", 2]]); // its Lights go back to what they were
  expect(r.leds.steady("knob", 1)).toBeUndefined();
  expect(r.wants.get("knob")!.map((l) => l !== null)).toEqual([false, false, false, false, true, false, true, false, false]);
  r.leds.firmware("knob", "01.00.05.00");
  expect(r.take().calls).toEqual(["detach knob"]);
  expect(r.leds.steady("knob", 1)).toBe("#ff0000");
});

test("shows lists every LED that is not simply its Light, in Place order; a forgotten Module's layers go; stop stops the link", async () => {
  const r = open();
  r.leds.firmware("base", "90.00.01.00");
  r.leds.restore("base", "base");
  r.leds.play("a", "base.3", "led", show(GREEN));
  r.leds.play("a", "knob:2.1", "led", show(GREEN));
  r.leds.play("a", "knob:0.0", "light", show(GREEN));
  r.leds.play("a", "fader:1.7", "led", show(GREEN)); // a Module that has never joined holds what it is to show
  expect(r.leds.shows().map((s) => s.place)).toEqual(["fader:1.7", "knob:0.0", "knob:2.1", "base.3"]);
  r.leds.left("knob");
  r.leds.drop("knob");
  expect(r.leds.shows().map((s) => s.place)).toEqual(["fader:1.7", "base.3"]);
  expect(r.leds.each("knob")).toBe(false);
  r.take();
  await r.leds.stop();
  expect(r.take().calls).toEqual(["stop"]);
  r.leds.play("a", "base.4", "led", show(GREEN));
  r.leds.setDark(true);
  expect(r.take().calls).toEqual([]); // nothing is wanted once it has stopped
});

test("a joined Module whose group becomes another (its Base became known) is attached again in that group, and wanted everything; the same group again asks nothing", () => {
  const r = rig();
  r.leds.firmware("knob", "90.00.01.00");
  r.leds.firmware("knob2", "01.00.05.00");
  r.leds.restore("knob", "knob"); // its Base not known: a group of its own
  r.leds.restore("knob2", "knob2");
  r.leds.play("p", "knob:0.1", "led", { timeline: BLINK, phase: 0, start: 0 });
  r.take();
  r.leds.regroup("knob", "knob");
  r.leds.regroup("fader", "base"); // not joined
  r.leds.regroup("knob2", "base"); // it lights whole Lights: the link does not hold it
  expect(r.take().calls).toEqual([]);
  r.leds.regroup("knob", "base");
  expect(r.take().calls).toEqual(["attach knob base", "want knob"]);
  r.leds.regroup("knob", "base");
  expect(r.take().calls).toEqual([]);
  // what it joined as is what a later join of the vendor-firmware one is grouped by too
  r.leds.firmware("knob2", "90.00.01.00");
  r.leds.restore("knob2", "base");
  expect(r.take().calls).toEqual(["attach knob2 base", "want knob2"]);
});
