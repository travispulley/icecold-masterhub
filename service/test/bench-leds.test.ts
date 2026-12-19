// What the Bench draws of every LED, pure (bench/leds.ts): the shared clock now, what an LED's dot shows on a Module that lights
// each LED and on one that lights whole Lights, when the page animates at all, where a dot sits on its Light however the
// Module is drawn turned, and the inspector's lines for an LED.
import { expect, test } from "bun:test";
import type { AppletInfo } from "../src/applets/definitions";
import { LEDS, ledSeats } from "../src/leds/layout";
import type { Timeline } from "../src/leds/timeline";
import type { Turn } from "../src/lie";
import type { Hello, LedShow, LightKind, PlacementInfo } from "../src/messages";
import type { PlaceName } from "../src/places";
import { aloneLine, anyMoves, anyWholeLights, BASE_TURN, clockNow, DOT_FLOOR, DOT_KNEE, dotAt, dotLook, dotOf, dotShade, ledFacts, lightWhole, setAlone, shade, wholeLightsLine } from "../bench/leds";
import { initial, type Mirror } from "../bench/mirror";

const BLINK: Timeline = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
const STEADY: Timeline = { period: 1, keyframes: [{ at: 0, colour: "#a5a500", fade: false }] };
const BREATHE: Timeline = { period: 3000, keyframes: [{ at: 0, colour: "#000000", fade: true }, { at: 1500, colour: "#ff0000", fade: true }] };
const show = (timeline: Timeline, more: Partial<LedShow> = {}): LedShow => ({ timeline, phase: 0, start: 0, placement: "ab12cd34", ...more });

const ON = { present: true, hub: "base", pad: null, cells: null, turn: null, serial: null };
const light = { colour: "#ffffff", brightness: 50, effect: "static" as const };
const lit = (kind: LightKind, each: boolean) => ({ firmware: each ? "90.00.01.00" : "01.00.05.00", leds: { count: LEDS[kind].count, each, seats: [...ledSeats(kind)] } });

/** A Mirror with a Base, a Fader module and a Knob module that light each LED (`each`) or whole Lights, playing these LEDs. */
function mirrorOf(leds: Partial<Record<PlaceName, LedShow>>, each = true, more: Partial<Mirror> = {}): Mirror {
  const modules = {
    base: { ...ON, ...lit("base", each), kind: "base", light },
    fader: { ...ON, ...lit("fader", each), kind: "fader", faders: Array.from({ length: 5 }, () => ({ at: 0, light })) },
    knob: { ...ON, ...lit("knob", each), kind: "knob", knobs: Array.from({ length: 3 }, () => ({ down: false, light })) },
  } as unknown as Hello["modules"];
  return { ...initial(), connected: true, modules, leds, clock: 0, hellos: 1, ...more };
}

test("the shared clock now is what the last hello said plus the time since it was heard, in whole ms; with no clock told there is none", () => {
  expect(clockNow(5000, 1000, 1250.7)).toBe(5250);
  expect(clockNow(5000, 1000, 1000)).toBe(5000);
  expect(clockNow(null, 0, 10)).toBeUndefined();
});

test("a played LED's dot shows the Timeline's colour at the shared clock, by the Service's own arithmetic", () => {
  const m = mirrorOf({ "knob:0.1": show(BLINK), "knob:0.2": show(BLINK, { phase: 250 }), "base.3": show(STEADY), "fader:2.0": show(BREATHE, { start: 400 }) });
  expect(dotOf(m, "knob:0.1", 499)).toEqual({ colour: "#ff0000", moves: true, set: true });
  expect(dotOf(m, "knob:0.1", 500)).toEqual({ colour: "#000000", moves: true, set: true });
  expect(dotOf(m, "knob:0.2", 260)).toEqual({ colour: "#000000", moves: true, set: true });
  expect(dotOf(m, "knob:0.2", 240)).toEqual({ colour: "#ff0000", moves: true, set: true });
  expect(dotOf(m, "base.3", 123456)).toEqual({ colour: "#a5a500", moves: false, set: true });
  // a fade, begun at its own moment: 750 ms into its loop it is half way up, the remainder dropped
  expect(dotOf(m, "fader:2.0", 1150)).toEqual({ colour: "#7f0000", moves: true, set: true });
  // an LED that is simply its Light's
  expect(dotOf(m, "knob:0.0", 499)).toEqual({ moves: false, set: false });
  // with no clock told, a played LED shows the beginning of its Timeline
  expect(dotOf(m, "knob:0.2", undefined)).toEqual({ colour: "#ff0000", moves: true, set: true });
});

test("a dot's colour comes from the clock alone: hours on, and past where a 32-bit time would wrap, it is where the loop is", () => {
  const m = mirrorOf({ "knob:0.1": show(BLINK, { phase: 250 }) });
  for (const T of [4_000_000_000, 4_000_000_300, 4_294_967_295, 4_294_967_296 + 700, 12 * 3600 * 1000 + 499]) {
    expect(dotOf(m, "knob:0.1", T)).toEqual(dotOf(m, "knob:0.1", T - 1000));
  }
  // the contract reads a time as 32 bits: 4 000 000 000 is 294 967 296 ms before the wrap, so with the phase 954 ms into the loop
  expect(dotOf(m, "knob:0.1", 4_000_000_000).colour).toBe("#000000");
  expect(dotOf(m, "knob:0.1", 4_000_000_300).colour).toBe("#ff0000"); // 254 ms
});

test("on a Module that lights whole Lights an LED set alone is marked and shows no colour of its own, and nothing moves", () => {
  const leds = { "knob:0.1": show(BLINK), "base.3": show(BREATHE) };
  const m = mirrorOf(leds, false);
  expect(dotOf(m, "knob:0.1", 499)).toEqual({ moves: false, set: true });
  expect(dotOf(m, "base.3", 700)).toEqual({ moves: false, set: true });
  expect(dotOf(m, "knob:0.0", 499)).toEqual({ moves: false, set: false });
  expect(anyMoves(m)).toBe(false);
  expect(anyWholeLights(m)).toBe(true);
  expect(anyWholeLights(mirrorOf(leds, true))).toBe(false);
  // a Module that says nothing of its LEDs (a Service from before them) is drawn as its Light, and is not said to light whole Lights
  const older = mirrorOf(leds, true);
  for (const e of Object.values(older.modules!)) { delete (e as any).leds; delete (e as any).firmware; }
  expect(dotOf(older, "knob:0.1", 499)).toEqual({ moves: false, set: true });
  expect(anyMoves(older)).toBe(false);
  expect(anyWholeLights(older)).toBe(false);
  expect(wholeLightsLine(older, "knob")).toBeUndefined();
});

test("the page animates only while an LED of a present Module that lights each LED plays a Timeline of more than one keyframe", () => {
  expect(anyMoves(initial())).toBe(false);
  expect(anyMoves(mirrorOf({}))).toBe(false);
  expect(anyMoves(mirrorOf({ "base.3": show(STEADY), "knob:1.1": show(STEADY) }))).toBe(false);
  expect(anyMoves(mirrorOf({ "base.3": show(STEADY), "knob:1.1": show(BLINK) }))).toBe(true);
  // its Module pulled out, or no longer listed at all
  const out = mirrorOf({ "knob:1.1": show(BLINK) });
  (out.modules!.knob as any).present = false;
  expect(anyMoves(out)).toBe(false);
  const gone = mirrorOf({ "knob2:1.1": show(BLINK) });
  expect(anyMoves(gone)).toBe(false);
  expect(dotOf(gone, "knob2:1.1", 0)).toEqual({ moves: false, set: true });
  expect(dotOf(gone, "nothing", 0)).toEqual({ moves: false, set: false });
});

const TURNS: Turn[] = [0, 90, 180, 270];
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.01);

test("a Knob's three dots are on its ring's edge a third of a turn apart, LED 0 at the top of the Knob however it is turned", () => {
  for (const knob of [0, 1, 2]) {
    const top = dotAt("knob", knob, 0, 0);
    near(top.left, 50); near(top.top, 0);
    const right = dotAt("knob", knob, 0, 90);
    near(right.left, 100); near(right.top, 50);
    const bottom = dotAt("knob", knob, 0, 180);
    near(bottom.left, 50); near(bottom.top, 100);
    const left = dotAt("knob", knob, 0, 270);
    near(left.left, 0); near(left.top, 50);
    for (const turn of TURNS) {
      const angles = [0, 1, 2].map((led) => { const d = dotAt("knob", knob, led, turn); return Math.atan2(d.left - 50, 50 - d.top); }); // clockwise from the top
      for (const led of [0, 1, 2]) {
        const d = dotAt("knob", knob, led, turn);
        near(Math.hypot(d.left - 50, d.top - 50), 50);
        const step = (angles[(led + 1) % 3] - angles[led] + 4 * Math.PI) % (2 * Math.PI);
        expect(Math.abs(step - (2 * Math.PI) / 3)).toBeLessThan(1e-6); // LED 1 is a third of a turn clockwise of LED 0, LED 2 of LED 1
      }
    }
  }
});

test("a Fader's eight dots run along its track in even steps, LED 0 at the end its fill grows from at every turn", () => {
  for (const fader of [0, 1, 2, 3, 4]) {
    const at = (turn: Turn) => Array.from({ length: 8 }, (_, led) => dotAt("fader", fader, led, turn));
    const even = (v: number[]) => { for (let i = 1; i < 8; i++) near(v[i] - v[i - 1], v[1] - v[0]); };
    // the right way up the fill grows from the bottom
    let d = at(0);
    for (const x of d) near(x.left, 50);
    expect(d[0].top).toBeGreaterThan(d[7].top);
    near(d[0].top, 93.75); near(d[7].top, 6.25);
    even(d.map((x) => x.top));
    // turned a quarter clockwise, from the left
    d = at(90);
    for (const x of d) near(x.top, 50);
    near(d[0].left, 6.25); near(d[7].left, 93.75);
    even(d.map((x) => x.left));
    // half a turn, from the top
    d = at(180);
    for (const x of d) near(x.left, 50);
    near(d[0].top, 6.25); near(d[7].top, 93.75);
    even(d.map((x) => x.top));
    // a quarter anticlockwise, from the right
    d = at(270);
    for (const x of d) near(x.top, 50);
    near(d[0].left, 93.75); near(d[7].left, 6.25);
    even(d.map((x) => x.left));
  }
});

test("the Base's twenty-two dots are on the rim's edges, six along each long edge and five along each short one, and turn with it", () => {
  const at = (turn: Turn) => Array.from({ length: 22 }, (_, led) => dotAt("base", 0, led, turn));
  const count = (d: { left: number; top: number }[], side: "left" | "top", v: number) => d.filter((x) => Math.abs(x[side] - v) < 0.01).length;
  let d = at(0);
  expect([count(d, "top", 0), count(d, "top", 100), count(d, "left", 0), count(d, "left", 100)]).toEqual([6, 6, 5, 5]);
  near(d[0].top, 0); near(d[0].left, 100 / 12); // LED 0 at the left end of the top edge
  d = at(90);
  expect([count(d, "left", 100), count(d, "left", 0), count(d, "top", 0), count(d, "top", 100)]).toEqual([6, 6, 5, 5]);
  near(d[0].left, 100); near(d[0].top, 100 / 12); // the top edge is now the right one, LED 0 at its top
  d = at(180);
  near(d[0].top, 100); near(d[0].left, 100 - 100 / 12);
  d = at(270);
  near(d[0].left, 0); near(d[0].top, 100 - 100 / 12);
  expect(BASE_TURN).toBe(90); // the table's long edges are the top and the bottom; the face the page draws is 4 cells wide and 6 tall
});

test("every dot of every Light lies within its Light's element, at every turn, and no two of a Light in one spot", () => {
  for (const kind of ["base", "fader", "knob"] as LightKind[]) {
    const { count, perLight } = LEDS[kind];
    for (const turn of TURNS) for (let light = 0; light < count / perLight; light++) {
      const dots = Array.from({ length: perLight }, (_, led) => dotAt(kind, light, led, turn));
      for (const d of dots) {
        expect(d.left).toBeGreaterThanOrEqual(-1e-9); expect(d.left).toBeLessThanOrEqual(100 + 1e-9);
        expect(d.top).toBeGreaterThanOrEqual(-1e-9); expect(d.top).toBeLessThanOrEqual(100 + 1e-9);
      }
      expect(new Set(dots.map((d) => `${d.left.toFixed(3)} ${d.top.toFixed(3)}`)).size).toBe(perLight);
    }
  }
  expect(() => dotAt("knob", 0, 3, 0)).toThrow(RangeError);
});

const BEACON: AppletInfo = { applet: "beacon", name: "Beacon", description: "", places: { leds: { min: 1, max: 22 } }, settings: {}, builtin: false, example: true };
const CHASE: AppletInfo = { ...BEACON, applet: "chase", name: "Chase" };
const placement = (applet: string): PlacementInfo => ({ placement: "ab12cd34", applet, places: [], settings: {}, pinned: false, state: "running", error: null });
const told = (applet: string): Partial<Mirror> => ({ applets: [BEACON, CHASE], placements: [placement(applet)], appletOf: { ab12cd34: applet } });

test("the inspector's lines for an LED: its name, its Light, what it plays and who set it", () => {
  expect(ledFacts(mirrorOf({}), "knob:0.2")).toEqual(["LED 2 of Knob 0", "One of the 3 LEDs of the Light of Knob 0.", "It is its Light's: nothing is set on it alone."]);
  expect(ledFacts(mirrorOf({}), "base.14").slice(0, 2)).toEqual(["LED 14 of the Base", "One of the 22 LEDs of the Light of the Base."]);
  expect(ledFacts(mirrorOf({}), "fader:3.7").slice(0, 2)).toEqual(["LED 7 of Fader 3", "One of the 8 LEDs of the Light of Fader 3."]);
  const facts = (s: LedShow, applet: string, each = true) => ledFacts(mirrorOf({ "base.14": s }, each, told(applet)), "base.14").slice(2);
  expect(facts(show(STEADY), "beacon")).toEqual(["Shows #a5a500, set by Beacon (ab12cd34)."]);
  expect(facts(show(BREATHE), "chase")).toEqual(["Plays a Timeline of 3000 ms with 2 keyframes, in step with the shared clock, set by Chase (ab12cd34)."]);
  expect(facts(show(BREATHE, { phase: 250 }), "chase")).toEqual(["Plays a Timeline of 3000 ms shifted by 250 ms with 2 keyframes, in step with the shared clock, set by Chase (ab12cd34)."]);
  expect(facts(show(BREATHE, { start: 81234 }), "chase")).toEqual(["Plays a Timeline of 3000 ms with 2 keyframes, begun at its own moment, set by Chase (ab12cd34)."]);
  expect(facts(show(BREATHE, { phase: 250, start: 81234 }), "chase")).toEqual(["Plays a Timeline of 3000 ms shifted by 250 ms with 2 keyframes, begun at its own moment, set by Chase (ab12cd34)."]);
  // an Applet that is not listed goes by its id; a Placement the Mirror was never told of by its own alone
  expect(facts(show(STEADY), "glow")).toEqual(["Shows #a5a500, set by glow (ab12cd34)."]);
  expect(ledFacts(mirrorOf({ "base.14": show(STEADY) }), "base.14")[2]).toBe("Shows #a5a500, set by the Placement ab12cd34.");
});

test("on a Module that lights whole Lights the lines end by saying so, set alone or not", () => {
  const WHOLE = "This Module lights whole Lights: its LEDs show as one, in one steady colour while any is set alone.";
  expect(ledFacts(mirrorOf({ "base.14": show(BREATHE) }, false, told("chase")), "base.14")).toEqual([
    "LED 14 of the Base", "One of the 22 LEDs of the Light of the Base.",
    "Plays a Timeline of 3000 ms with 2 keyframes, in step with the shared clock, set by Chase (ab12cd34).", WHOLE,
  ]);
  expect(ledFacts(mirrorOf({}, false), "knob:1.0").at(-1)).toBe(WHOLE);
  expect(ledFacts(mirrorOf({}, true), "knob:1.0")).toHaveLength(3);
  expect(wholeLightsLine(mirrorOf({}, false), "fader")).toBe(WHOLE);
  expect(wholeLightsLine(mirrorOf({}, true), "fader")).toBeUndefined();
  expect(wholeLightsLine(mirrorOf({}, false), "key")).toBeUndefined();
  expect(ledFacts(mirrorOf({}), "knob:0")).toEqual([]); // not an LED
});

// ---------- review finding 2: a Light is drawn as the Module shows it ----------

test("a Light with an LED set alone, on a Module that lights each LED, is not drawn as a whole: its LEDs set alone are listed, in order", () => {
  const m = mirrorOf({ "knob:0.2": show(BLINK), "knob:0.0": show(STEADY), "fader:1.7": show(BLINK), "base.14": show(STEADY) });
  expect(setAlone(m, "knob:0")).toEqual(["knob:0.0", "knob:0.2"]);
  expect(setAlone(m, "knob:1")).toEqual([]);
  expect(setAlone(m, "fader:1")).toEqual(["fader:1.7"]);
  expect(setAlone(m, "base")).toEqual(["base.14"]);
  expect([lightWhole(m, "knob:0"), lightWhole(m, "knob:1"), lightWhole(m, "fader:1"), lightWhole(m, "fader:0"), lightWhole(m, "base")]).toEqual([false, true, false, true, false]);
  expect(lightWhole(mirrorOf({}), "base")).toBe(true);
  // a Light of another Module of the kind is its own
  expect(setAlone(mirrorOf({ "knob2:0.1": show(BLINK) }), "knob:0")).toEqual([]);
});

test("on a Module that lights whole Lights, or one that says nothing of its LEDs, a Light is always drawn as a whole: the Service tells its one steady colour", () => {
  const leds = { "knob:0.0": show(BLINK), "base.14": show(STEADY) };
  const vendor = mirrorOf(leds, false);
  expect(setAlone(vendor, "knob:0")).toEqual([]);
  expect(lightWhole(vendor, "knob:0")).toBe(true);
  expect(lightWhole(vendor, "base")).toBe(true);
  const older = mirrorOf(leds);
  delete (older.modules!.knob as { leds?: unknown }).leds;
  expect(lightWhole(older, "knob:0")).toBe(true);
  expect(lightWhole({ ...initial(), leds }, "knob:0")).toBe(true); // before any hello
  expect(lightWhole(mirrorOf(leds), "knob9:0")).toBe(true); // no such Module
  expect(lightWhole(mirrorOf(leds), "key:3")).toBe(true); // no Light at all
});

test("the inspector's line for a Light with LEDs set alone: how many, by which Placements, and where the Light's own colour still shows", () => {
  const both: Partial<Mirror> = {
    applets: [BEACON, CHASE],
    placements: [{ ...placement("chase"), placement: "cc000001" }, { ...placement("beacon"), placement: "bb000001" }],
    appletOf: { cc000001: "chase", bb000001: "beacon" },
  };
  const by = (id: string) => ({ placement: id });
  expect(aloneLine(mirrorOf({}), "knob:0")).toBeUndefined();
  expect(aloneLine(mirrorOf({ "knob:0.0": show(BLINK, by("cc000001")), "knob:0.1": show(BLINK, by("cc000001")), "knob:0.2": show(BLINK, by("cc000001")) }, true, both), "knob:0"))
    .toBe("All 3 LEDs of this Light are set alone, by Chase (cc000001): its colour and Effect show on none of them.");
  expect(aloneLine(mirrorOf({ "base.0": show(STEADY, by("bb000001")) }, true, both), "base"))
    .toBe("1 of the 22 LEDs of this Light is set alone, by Beacon (bb000001): its colour and Effect show on the other 21.");
  // several Placements, in the order of their first LED; one the Mirror was never told of goes by its id
  expect(aloneLine(mirrorOf({ "base.9": show(STEADY, by("bb000001")), "base.2": show(BLINK, by("cc000001")), "base.3": show(BLINK, by("cc000001")), "base.4": show(BLINK, by("ee000001")) }, true, both), "base"))
    .toBe("4 of the 22 LEDs of this Light are set alone, by Chase (cc000001), the Placement ee000001 and Beacon (bb000001): its colour and Effect show on the other 18.");
  expect(aloneLine(mirrorOf({ "fader:2.0": show(STEADY, by("bb000001")), "fader:2.1": show(BLINK, by("cc000001")) }, true, both), "fader:2"))
    .toBe("2 of the 8 LEDs of this Light are set alone, by Beacon (bb000001) and Chase (cc000001): its colour and Effect show on the other 6.");
  expect(aloneLine(mirrorOf({ "fader:2.0": show(STEADY) }, true, both), "fader:3")).toBeUndefined();
  // a Module that lights whole Lights has its own line (wholeLightsLine), and no Light of it is drawn in parts
  expect(aloneLine(mirrorOf({ "base.0": show(STEADY) }, false, both), "base")).toBeUndefined();
});

// ---------- which dots are drawn at all: an idle desk looks as it did before every LED its own ----------

test("a dot that is simply its Light's is not drawn on an idle desk; one set alone always is, on either firmware", () => {
  const idle = { pick: false, over: false };
  const m = mirrorOf({ "knob:0.1": show(BLINK), "base.14": show(STEADY) });
  expect(dotLook(mirrorOf({}), "knob:0.1", idle)).toBe("hidden");
  expect(dotLook(mirrorOf({}), "fader:4.7", idle)).toBe("hidden");
  expect(dotLook(mirrorOf({}), "base.0", idle)).toBe("hidden");
  expect(dotLook(m, "knob:0.1", idle)).toBe("shown");
  expect(dotLook(m, "base.14", idle)).toBe("shown");
  expect(dotLook(m, "knob:1.1", idle)).toBe("hidden"); // another Light of the Module
  expect(dotLook(m, "fader:0.0", idle)).toBe("hidden");
  const vendor = mirrorOf({ "knob:0.1": show(BLINK) }, false);
  expect(dotLook(vendor, "knob:0.1", idle)).toBe("shown");
  expect(dotLook(vendor, "knob:0.0", idle)).toBe("hidden"); // its Light is drawn as a whole there: the ring says it all
  expect(dotLook(m, "knob:0", idle)).toBe("hidden"); // no LED
});

test("a dot that is simply its Light's is drawn where its Light is drawn LED by LED: it carries the Light's colour", () => {
  const idle = { pick: false, over: false };
  const m = mirrorOf({ "knob:0.1": show(BLINK), "base.14": show(STEADY) });
  expect(dotLook(m, "knob:0.0", idle)).toBe("shown");
  expect(dotLook(m, "knob:0.2", idle)).toBe("shown");
  expect(Array.from({ length: 22 }, (_, led) => dotLook(m, `base.${led}`, idle)).every((look) => look === "shown")).toBe(true);
});

test("and in a pick of an Applet that takes LEDs, while an LED of its Light is selected, and, faint, while the pointer is over its Module's tile", () => {
  const m = mirrorOf({});
  expect(dotLook(m, "fader:2.3", { pick: true, over: false })).toBe("shown");
  expect(dotLook(m, "base.5", { pick: true, over: true })).toBe("shown");
  // the selection: every dot of that Light, and of no other
  expect(dotLook(m, "knob:1.0", { pick: false, over: false, selected: "knob:1.0" })).toBe("shown");
  expect(dotLook(m, "knob:1.2", { pick: false, over: false, selected: "knob:1.0" })).toBe("shown");
  expect(dotLook(m, "knob:0.2", { pick: false, over: false, selected: "knob:1.0" })).toBe("hidden");
  expect(dotLook(m, "knob:1.2", { pick: false, over: false, selected: "knob:1" })).toBe("hidden"); // the Light selected, not an LED
  expect(dotLook(m, "knob:1.2", { pick: false, over: false, selected: "knob2:1.0" })).toBe("hidden");
  expect(dotLook(m, "base.3", { pick: false, over: false, selected: "base.21" })).toBe("shown");
  // the pointer
  expect(dotLook(m, "knob:1.2", { pick: false, over: true })).toBe("faint");
  expect(dotLook(m, "knob:1.2", { pick: false, over: true, selected: "knob:1.0" })).toBe("shown");
  expect(dotLook(mirrorOf({ "knob:1.2": show(BLINK) }), "knob:1.2", { pick: false, over: true })).toBe("shown");
});

// ---------- how bright a dot is drawn: shade, and a floor under it ----------

const maxOf = (rgb: string) => Math.max(...rgb.match(/\d+/g)!.map(Number));

test("a Light's colour at its brightness is drawn between half and all of it; a dot's too, wherever that is bright enough", () => {
  expect(shade("#ff8000", 100)).toBe("rgb(255 128 0)");
  expect(shade("#ff8000", 50)).toBe("rgb(191 96 0)");
  expect(shade("#ff8000", 1)).toBe("rgb(129 65 0)");
  for (const [colour, brightness] of [["#ff8000", 100], ["#ff8000", 50], ["#00a0ff", 30], ["#ffffff", 30], ["#a0a0a0", 100]] as const) {
    expect(maxOf(shade(colour, brightness))).toBeGreaterThanOrEqual(DOT_KNEE);
    expect(dotShade(colour, brightness)).toBe(shade(colour, brightness));
  }
});

test("no dot that is lit is drawn below the floor: under the knee the colour is lifted, its hue kept, and a fade still fades", () => {
  expect([DOT_FLOOR, DOT_KNEE]).toEqual([80, 160]);
  expect(dotShade("#000000", 100)).toBe("rgb(0 0 0)"); // shows nothing: drawn black
  expect(dotShade("#000000", 1)).toBe("rgb(0 0 0)");
  expect(dotShade("#010000", 1)).toBe("rgb(80 0 0)"); // the faintest lit colour is at the floor
  // a white after the share of 330 (110 a channel) on a Knob at its default brightness of 4: shade alone gives 57
  expect(shade("#6e6e6e", 4)).toBe("rgb(57 57 57)");
  expect(dotShade("#6e6e6e", 4)).toBe("rgb(109 109 109)");
  // the hue is kept: every channel is lifted by the same factor
  expect(dotShade("#007fca", 4)).toBe("rgb(0 83 133)");
  expect(dotShade("#402000", 100)).toBe("rgb(112 56 0)");
  // a fade from full to nothing never rises on the way down, never stands still for long, and is never under the floor while lit
  for (const brightness of [1, 4, 50, 100]) {
    let last = Infinity, same = 0;
    for (let v = 255; v >= 1; v--) {
      const drawn = maxOf(dotShade(`#${v.toString(16).padStart(2, "0")}0000`, brightness));
      expect(drawn).toBeLessThanOrEqual(last);
      expect(drawn).toBeGreaterThanOrEqual(DOT_FLOOR);
      same = drawn === last ? same + 1 : 0;
      expect(same).toBeLessThan(5);
      last = drawn;
    }
  }
});
