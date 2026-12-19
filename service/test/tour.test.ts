// The Tour, pure: the Stops as data, the way from one Arrangement to a Stop's, remembering and putting back an Arrangement, and
// the runner against a small stand-in for the Service that answers `place` and `placement` as the Service does: a missing
// Applet, a vanished Placement, a refused `place`, a Preset load or an undo bringing one back, and a pin moving one to a new id.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AppletInfo } from "../src/applets/definitions";
import type { PlacementEcho, PlacementInfo, PlaceWrite, PlacementWrite } from "../src/messages";
import { KEY_WINDOW_X, KEY_WINDOW_Y, keyWindow, parsePlace, type PlaceName } from "../src/places";
import { initial, type Mirror } from "../bench/mirror";
import {
  absent, absentLine, lineFor, parseState, plan, remember, same, slotList, STOPS, Tour, unfit, type Answer, type TourPlacement, type TourWrite,
} from "../bench/tour";
import { ledWords, placesText } from "../bench/words";

const REPO = join(import.meta.dir, "../..");

/** An Applet as listed, taking whatever its Places say (any Keys, every other kind optional unless given). */
const listed = (applet: string, places: AppletInfo["places"] = { keys: { min: 0, max: 15, shape: "any" }, faders: { min: 0, max: 5 }, knobs: { min: 0, max: 3 }, dial: "optional", base: "optional", leds: { min: 0, max: 40 } }): AppletInfo =>
  ({ applet, name: applet[0].toUpperCase() + applet.slice(1), description: "", places, settings: {}, builtin: false, example: true });

/** Every Applet the Stops place, listed so that each fits. */
const ALL = [...new Set(STOPS.flatMap((s) => s.placements.map((p) => p.applet)))].map((a) => listed(a));

const info = (placement: string, applet: string, places: PlaceName[], more: Partial<PlacementInfo> = {}): PlacementInfo =>
  ({ placement, applet, places, settings: {}, pinned: false, state: "running", error: null, ...more });

// ---------- the Stops ----------

test("about ten Stops, each with a title, text, something to try, and Placements that fit the five Modules with no Place used twice", () => {
  expect(STOPS.length).toBeGreaterThanOrEqual(9);
  expect(STOPS.length).toBeLessThanOrEqual(12);
  for (const stop of STOPS) {
    expect(stop.title.length).toBeGreaterThan(0);
    expect(lineFor(stop.text, false).length).toBeGreaterThan(0);
    expect(stop.tryThis.length).toBeGreaterThan(0);
    expect(stop.placements.length).toBeGreaterThan(0);
    const places = stop.placements.flatMap((p) => p.places);
    for (const p of places) expect(parsePlace(p)).toBeDefined();
    expect(new Set(places).size).toBe(places.length);
  }
});

test("each Applet a Stop places has one line on what it shows, naming its file, which is where its kind of Applet lives", () => {
  STOPS.slice(0, -1).forEach((stop, n) => {
    // a line for every Applet the Stop places; but for a Placement the Stop before made just so, which only stays where it is
    // (Command and Signal under the LEDs' Stop), a line is not asked for
    const carried = (tp: TourPlacement) => n > 0 && STOPS[n - 1].placements.some((was) => JSON.stringify(was) === JSON.stringify(tp));
    const placed = [...new Set(stop.placements.map((p) => p.applet))].sort();
    const fresh = [...new Set(stop.placements.filter((tp) => !carried(tp)).map((p) => p.applet))].sort();
    const shown = stop.shows.map((s) => s.applet).sort();
    expect(new Set(shown).size).toBe(shown.length);
    for (const applet of fresh) expect(shown).toContain(applet);
    for (const applet of shown) expect(placed).toContain(applet);
    if (stop.title !== "Every LED its own") expect(shown).toEqual(placed);
    for (const s of stop.shows) {
      expect(s.file).toMatch(new RegExp(`^service/(applets|examples/applets)/${s.applet}\\.ts$`));
      expect(existsSync(join(REPO, s.file))).toBe(true);
      expect(s.line.length).toBeGreaterThan(0);
    }
  });
  expect(STOPS.at(-1)!.shows).toEqual([]); // Where next places nothing new: what it keeps, the Stop before it had
  for (const tp of STOPS.at(-1)!.placements) expect(STOPS.at(-2)!.placements).toContainEqual(tp);
});

test("a line that reads differently on a simulated MasterHub has both, and they differ", () => {
  for (const stop of STOPS) {
    for (const line of [stop.text, ...stop.tryThis]) {
      if (typeof line === "string") continue;
      expect(line.device.length).toBeGreaterThan(0);
      expect(line.simulated).not.toBe(line.device);
      expect(lineFor(line, true)).toBe(line.simulated);
      expect(lineFor(line, false)).toBe(line.device);
    }
  }
});

test("the Tour names Controls by their numbers, as the Bench labels them, never by where they lie: a Module may lie turned or moved", () => {
  const lines = STOPS.flatMap((s) => [s.text, ...s.tryThis, ...s.shows.map((x) => x.line)]).flatMap((l) => [lineFor(l, false), lineFor(l, true)]);
  // Mixer takes the Knobs in the order it lists them: Knob 0 the hue, Knob 1 the saturation, Knob 2 the brightness.
  const knobs = lines.filter((l) => l.includes("hue"));
  expect(knobs.length).toBeGreaterThanOrEqual(2); // on the device and on the simulation
  for (const line of knobs) expect(line).toContain("Knob 0 sets the Base's hue, Knob 1 its saturation and Knob 2 its brightness");
  // Above, below, left, right, top or bottom on the device turns with the Module; on this page, or "left over", it does not.
  const page = /at the top of (this|the) page|the Messages log below|left over|left alone/g;
  for (const line of lines) expect(line.replace(page, "")).not.toMatch(/\b(left|right|top|bottom|above|below|lower|upper|rows?)\b/i);
});

test("no word the glossary says to avoid", () => {
  // "in step" is the glossary's own for Modules that play together (Bus time); a step is avoided for a Click. An LED is a word of the glossary now.
  const text = JSON.stringify(STOPS).toLowerCase().replaceAll("in step with", "");
  for (const word of ["scene", "profile", "plugin", "zone", "tick", "step", "bricked", "sw mode", "key display"]) expect(text).not.toMatch(new RegExp(`\\b${word}\\b`));
});

// ---------- the way to a Stop ----------

const stopNamed = (title: string) => STOPS.find((s) => s.title === title)!;

test("to the first Stop from an empty desk: everything placed, nothing removed", () => {
  const p = plan(STOPS[0], { placements: [], applets: ALL }, []);
  expect(p).toEqual({ remove: [], keep: [], place: STOPS[0].placements, missing: [] });
});

test("a Placement of the last Stop that the next makes just so stays; the rest of the Tour's go; a person's own are never touched", () => {
  const clocks = stopNamed("Telling the time").placements;
  const keysClock = clocks.find((c) => c.places.includes("key:0"))!;
  const placements = [
    info("aaaa0001", "clock", ["dial"]),
    info("aaaa0002", "clock", keysClock.places),
    info("bbbb0001", "level", ["fader:0"]), // the person's
  ];
  const p = plan(stopNamed("A timer"), { placements, applets: ALL }, ["aaaa0001", "aaaa0002"]);
  expect(p.keep).toEqual(["aaaa0002"]);
  expect(p.remove).toEqual(["aaaa0001"]);
  expect(p.place.map((x) => x.applet)).toEqual(["timer"]);
});

test("a Tour Placement the person changed, or one not running, is placed afresh; an id that has gone is not removed", () => {
  const keysClock = stopNamed("A timer").placements[0];
  const placements = [info("aaaa0002", "clock", keysClock.places, { settings: { colour: "#ff0000" } })];
  const p = plan(stopNamed("A timer"), { placements, applets: ALL }, ["aaaa0002", "gone0001"]);
  expect(p.remove).toEqual(["aaaa0002"]);
  expect(p.place.map((x) => x.applet)).toEqual(["clock", "timer"]);

  const failed = [info("aaaa0002", "clock", keysClock.places, { state: "failed", error: "it broke" })];
  expect(plan(stopNamed("A timer"), { placements: failed, applets: ALL }, ["aaaa0002"]).remove).toEqual(["aaaa0002"]);
});

test("the Tour's Pinned Placements are removed after its others", () => {
  const placements = [info("pppp0001", "preset-dial", ["dial"], { pinned: true }), info("aaaa0001", "marquee", ["key:0"])];
  expect(plan(STOPS[0], { placements, applets: ALL }, ["pppp0001", "aaaa0001"]).remove).toEqual(["aaaa0001", "pppp0001"]);
});

test("an Applet that is not listed, or listed with Places that no longer fit, is left out with a line saying so; the rest are placed", () => {
  const stop = stopNamed("Controls and Lights");
  const without = ALL.filter((a) => a.applet !== "tally");
  const p = plan(stop, { placements: [], applets: without }, []);
  expect(p.place.map((x) => x.applet)).toEqual(["level", "mixer"]);
  expect(p.missing).toEqual(["The Applet tally is not listed, so this Stop goes on without it."]);

  const narrow = ALL.map((a) => (a.applet === "level" ? listed("level", { faders: { min: 1, max: 2 } }) : a));
  const q = plan(stop, { placements: [], applets: narrow }, []);
  expect(q.place.map((x) => x.applet)).toEqual(["mixer", "tally"]);
  expect(q.missing).toEqual(["Level does not fit this Stop's Places (it takes 1 to 2 Faders, got 5), so this Stop goes on without it."]);

  expect(unfit([], stop.placements[0])).toBeUndefined(); // not listed yet: the Service waits for its own list before it answers
});

test("the Modules a Stop uses that are not attached, in one line", () => {
  const m: Pick<Mirror, "modules"> = { modules: structuredClone(HELLO_MODULES) };
  m.modules!.dial.present = false;
  expect(absent(STOPS[0], m)).toEqual(["dial"]);
  expect(absent(stopNamed("Controls and Lights"), m)).toEqual([]);
  expect(absentLine(["dial"], false)).toBe("The Dial module is not attached: this Stop's Placements are made all the same, and show there once it is plugged in.");
  expect(absentLine(["key", "dial"], true)).toBe("The Key module and the Dial module are not attached: this Stop's Placements are made all the same, and show there once they are plugged in (Operate, then Plug in on their tiles).");
  expect(absentLine(["base"], false)).toStartWith("The Base is not attached");
  expect(absentLine([], true)).toBeUndefined();
});

test("Places, slots and remembered Placements as the panel says them", () => {
  expect(placesText(["key:0", "key:1", "key:2", "key:4", "key:7", "key:8", "dial"])).toBe("Keys 0 to 2, 4, 7, 8, the Dial");
  expect(placesText(["knob:0", "knob:1", "knob:2", "base", "key:10"])).toBe("Key 10, Knobs 0 to 2, the Base");
  // a Placement of the person's on later Modules, which the Tour takes away and puts back, says which Modules
  expect(placesText(["key2:0", "key2:1", "key2:2", "fader:0", "fader2:3", "fader2:4", "dial2", "base"])).toBe("Keys 0 to 2 of key2, Fader 0, Faders 3, 4 of fader2, the Dial dial2, the Base");
  // a Placement on rollers is said, not left empty ("Rolls on ")
  expect(placesText(["roller:1"])).toBe("roller 1");
  expect(placesText(["roller:0", "roller:1"])).toBe("rollers 0, 1");
  expect(placesText(["roller:0", "roller:1", "knob:2", "key:3"])).toBe("Key 3, Knob 2, rollers 0, 1");
  expect(placesText(["roller2:1"])).toBe("roller 1 of roller2");
  expect(slotList([3])).toBe("4");
  expect(slotList([4, 1, 2])).toBe("2, 3 and 5");
  const saved = remember([info("aaaa0001", "drift", ["key:0"], { settings: { a: 1 } }), info("pppp0001", "preset-dial", ["dial"], { pinned: true })]);
  expect(saved).toEqual([
    { applet: "preset-dial", places: ["dial"], settings: {}, pinned: true },
    { applet: "drift", places: ["key:0"], settings: { a: 1 }, pinned: false },
  ]);
  expect(same(info("x", "drift", ["key:1", "key:0"], { settings: { b: 2, a: 1 } }), { applet: "drift", places: ["key:0", "key:1"], settings: { a: 1, b: 2 } })).toBe(true);
  expect(same(info("x", "drift", ["key:0"], { pinned: true }), { applet: "drift", places: ["key:0"] })).toBe(false);
  expect(same(info("x", "drift", ["dial2", "key2:1", "key2:0"]), { applet: "drift", places: ["key2:0", "key2:1", "dial2"] })).toBe(true);
  expect(same(info("x", "drift", ["key2:0"]), { applet: "drift", places: ["key:0"] })).toBe(false);
});

test("a Tour kept across a reload is read back; anything else is not", () => {
  const state = { stop: 3, made: ["aaaa0001"], saved: [{ applet: "drift", places: ["key:0" as PlaceName], settings: {}, pinned: false }], presets: [2] };
  expect(parseState(JSON.stringify(state))).toEqual(state);
  for (const bad of [null, "", "{", "[]", JSON.stringify({ ...state, stop: STOPS.length }), JSON.stringify({ ...state, made: [1] }),
    JSON.stringify({ ...state, saved: [{ applet: "drift", places: ["key:99"], settings: {}, pinned: false }] }), JSON.stringify({ ...state, presets: "2" })]) {
    expect(parseState(bad)).toBeUndefined();
  }
});

// ---------- the runner, against a stand-in for the Service ----------

/** What every entry says besides its look: one MasterHub, each Module on its Base. */
const ON = { present: true, hub: "base", pad: null, cells: null, turn: null, serial: null };
/** What a Module with Lighting says of its firmware and LEDs: the vendor's, which lights whole Lights. */
const lit = (count: number) => ({ firmware: "01.00.05.00", leds: { count, each: false, seats: [] } });
const HELLO_MODULES: NonNullable<Mirror["modules"]> = {
  base: { ...ON, ...lit(22), kind: "base", light: { colour: "#ffffff", brightness: 10, effect: "static" } },
  key: { ...ON, kind: "key", screen: { brightness: 40, void: "black", panel: null, width: 480, height: 272, probe: null }, windows: { columns: KEY_WINDOW_X, rows: KEY_WINDOW_Y, custom: false }, keys: Array.from({ length: 15 }, (_, i) => ({ down: false, image: null, window: keyWindow(i), nudge: { x: 0, y: 0 } })) },
  fader: { ...ON, ...lit(40), kind: "fader", faders: Array.from({ length: 5 }, () => ({ at: 0, light: { colour: "#ffffff", brightness: 10, effect: "static" as const } })) },
  knob: { ...ON, ...lit(9), kind: "knob", knobs: Array.from({ length: 3 }, () => ({ down: false, light: { colour: "#ffffff", brightness: 4, effect: "off" as const } })) },
  dial: { ...ON, kind: "dial", down: false, screen: { brightness: 40, image: null } },
  roller: { ...ON, present: false, kind: "roller", rollers: [{}, {}] },
};

/**
 * Answers `place` and `placement` as the Service does, in the Service's words: an Applet not listed, a Place held (a Pinned or
 * blocked holder included), a Placement that is not there. Every write is recorded; `refuse` refuses the next write it matches.
 */
class Service {
  m: Mirror = { ...initial(), applets: ALL, modules: structuredClone(HELLO_MODULES) };
  writes: TourWrite[] = [];
  refuse: ((w: TourWrite) => string | undefined) | undefined;
  private n = 0;
  tour = new Tour({ mirror: () => this.m, write: (w) => this.write(w) });

  async write(w: TourWrite): Promise<Answer> {
    this.writes.push(w);
    await Promise.resolve();
    const refusal = this.refuse?.(w);
    if (refusal) return { ok: false, message: refusal };
    if (w.type === "place") {
      const pw = w as PlaceWrite;
      if (!this.m.applets.some((a) => a.applet === pw.applet)) return { ok: false, message: `there is no Applet ${pw.applet}` };
      for (const place of pw.places) {
        const holder = this.m.placements.find((p) => p.places.includes(place));
        if (holder) return { ok: false, message: `${place} is held by ${holder.applet} (${holder.placement})` };
      }
      return { ok: true, echo: this.add(info(`f${String(++this.n).padStart(7, "0")}`, pw.applet, pw.places, { settings: (pw.settings ?? {}) as PlacementInfo["settings"], pinned: pw.pinned ?? false })) };
    }
    const pw = w as PlacementWrite;
    if (!this.m.placements.some((p) => p.placement === pw.placement)) return { ok: false, message: `there is no Placement ${pw.placement}` };
    return { ok: true, echo: this.drop(pw.placement) };
  }

  /** A Placement made outside the Tour: the person's, or one a Preset load or an undo brings back. */
  add(p: PlacementInfo): PlacementEcho & PlacementInfo {
    this.m = { ...this.m, placements: [...this.m.placements, p] };
    return { type: "placement", ...p };
  }

  drop(id: string): PlacementEcho {
    this.m = { ...this.m, placements: this.m.placements.filter((p) => p.placement !== id) };
    return { type: "placement", placement: id, removed: true };
  }

  /** The Placements in force as the Tour compares them. */
  arrangement() { return remember(this.m.placements); }
  removes() { return this.writes.filter((w): w is PlacementWrite => w.type === "placement").map((w) => w.placement); }
  places() { return this.writes.filter((w): w is PlaceWrite => w.type === "place"); }
}

const stopArrangement = (n: number) => remember(STOPS[n].placements.map((tp, i) => info(`s${i}`, tp.applet, tp.places, { settings: tp.settings ?? {}, pinned: tp.pinned ?? false })));
const sortSaved = (s: ReturnType<typeof remember>) => [...s].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

test("with nothing in force the Tour starts at once; each Stop is placed; the end leaves nothing of it", async () => {
  const s = new Service();
  await s.tour.begin();
  expect(s.tour.asking).toBeUndefined();
  expect(s.tour.state?.stop).toBe(0);
  expect(sortSaved(s.arrangement())).toEqual(sortSaved(stopArrangement(0)));
  for (let n = 1; n < STOPS.length; n++) {
    await s.tour.go(n);
    expect(s.tour.problems).toEqual([]);
    expect(sortSaved(s.arrangement())).toEqual(sortSaved(stopArrangement(n)));
  }
  await s.tour.go(2); // Back, any distance
  expect(sortSaved(s.arrangement())).toEqual(sortSaved(stopArrangement(2)));
  await s.tour.end();
  expect(s.m.placements).toEqual([]);
  expect(s.tour.ended).toEqual({ back: 0, of: 0, problems: [], presets: [], left: [] });
  expect(s.tour.running).toBe(false);
});

test("with Placements in force it asks first and does nothing; at the end they are back, the Pinned first and Pinned, with new ids", async () => {
  const s = new Service();
  s.add(info("pppp0001", "preset-dial", ["dial"], { pinned: true }));
  s.add(info("aaaa0001", "drift", ["key:0", "key:1"], { settings: { x: 1 } }));
  s.add(info("aaaa0002", "ripple", ["key:2"]));
  const before = s.arrangement();
  await s.tour.begin();
  expect(s.tour.asking).toEqual(before);
  expect(s.writes).toEqual([]);
  s.tour.cancel();
  expect(s.tour.asking).toBeUndefined();

  await s.tour.begin();
  await s.tour.start();
  expect(s.removes()).toEqual(["aaaa0001", "aaaa0002", "pppp0001"]); // the Pinned last
  expect(sortSaved(s.arrangement())).toEqual(sortSaved(stopArrangement(0)));
  await s.tour.go(1);
  expect(s.writes.every((w) => w.history === false)).toBe(true); // nothing the Tour does itself is an undo step: removing what was there, placing a Stop
  s.writes = [];
  await s.tour.end();
  expect(s.writes.length).toBeGreaterThan(3);
  expect(s.writes.every((w) => w.history === false)).toBe(true); // nor removing its own and putting back what was there
  expect(s.places().map((w) => w.applet)).toEqual(["preset-dial", "drift", "ripple"]);
  expect(s.arrangement()).toEqual(before);
  expect(s.m.placements.map((p) => p.placement)).not.toContain("aaaa0001");
  expect(s.tour.ended).toMatchObject({ back: 3, of: 3, problems: [], left: [] });
});

test("a refused place is kept in the Service's words and the Tour goes on; Try again places what is missing", async () => {
  const s = new Service();
  await s.tour.start();
  s.add(info("cccc0001", "tally", ["key:14"])); // the person's, on a Place the next Stop wants
  await s.tour.go(1);
  expect(s.tour.problems).toEqual(["Tally on Key 14: key:14 is held by tally (cccc0001)"]);
  expect(s.m.placements.map((p) => p.applet).sort()).toEqual(["level", "mixer", "tally"]);
  s.drop("cccc0001");
  s.writes = [];
  await s.tour.go(1);
  expect(s.tour.problems).toEqual([]);
  expect(s.places().map((w) => w.applet)).toEqual(["tally"]); // only what was missing
  expect(s.removes()).toEqual([]);
});

test("a Placement of the Tour's removed by the person, or by a Preset load, is not removed again; one an undo brings back is", async () => {
  const s = new Service();
  await s.tour.start();
  const [drift, ripple] = s.m.placements;
  s.drop(drift.placement); // the person removes it
  s.writes = [];
  await s.tour.go(1);
  expect(s.removes()).toEqual([ripple.placement]);
  expect(s.tour.problems).toEqual([]);

  s.add(drift); // an undo, or a Preset saved at the first Stop and loaded now, brings it back under its own id
  s.writes = [];
  await s.tour.go(2);
  expect(s.removes()).toContain(drift.placement);
  expect(s.m.placements.some((p) => p.placement === drift.placement)).toBe(false);
});

test("a remove refused because the Placement went meanwhile is no problem; any other refusal is said", async () => {
  const s = new Service();
  await s.tour.start();
  const first = s.m.placements[0].placement;
  s.refuse = (w) => (w.type === "placement" && (w as PlacementWrite).placement === first ? (s.drop(first), `there is no Placement ${first}`) : undefined);
  await s.tour.go(1);
  expect(s.tour.problems).toEqual([]);

  const kept = s.m.placements[0].placement;
  s.refuse = (w) => (w.type === "placement" ? "the disk refused" : undefined);
  await s.tour.go(2);
  expect(s.tour.problems).toContain(`${kept} could not be removed: the disk refused`);
});

test("a person's pin of one of the Tour's Placements is followed to its new id, which is still the Tour's to remove", async () => {
  const s = new Service();
  await s.tour.start();
  const p = s.m.placements[0];
  // the Service's answer to a pin: the old id removed, then the Placement under a new one
  const gone = p;
  s.tour.heard(s.drop(p.placement), gone);
  s.tour.heard(s.add({ ...p, placement: "pinned01", pinned: true }));
  s.tour.heard({ type: "history", undo: 1, redo: 0, at: 1, steps: [{ text: "Key 3: image set", when: 0 }] });
  expect(s.tour.state!.made).toContain("pinned01");
  await s.tour.go(1);
  expect(s.m.placements.some((x) => x.placement === "pinned01")).toBe(false);
});

test("Presets saved while the Tour runs are noted, and said at the end", async () => {
  const s = new Service();
  s.tour.heard({ type: "preset", slot: 4, name: "Before", savedAt: "" }); // not running: not the Tour's business
  await s.tour.start();
  s.tour.heard({ type: "preset", slot: 2, name: "Mine", savedAt: "" });
  s.tour.heard({ type: "preset", slot: 2, name: "Mine again", savedAt: "" });
  s.tour.heard({ type: "preset", slot: 3, name: null });
  await s.tour.end();
  expect(s.tour.ended!.presets).toEqual([2]);
});

test("at the end, a Placement from before already back (an undo, a Preset load) is not placed twice; one that cannot go back is said, and can be tried again", async () => {
  const s = new Service();
  s.add(info("aaaa0001", "drift", ["key:0"]));
  s.add(info("aaaa0002", "ripple", ["key:1"]));
  await s.tour.start();
  s.tour.state!.made.forEach((id) => s.drop(id)); // say a Preset load cleared the desk...
  s.add(info("aaaa0001", "drift", ["key:0"])); // ...and brought back the person's Drift
  s.add(info("cccc0001", "tally", ["key:1"])); // and something now holds Ripple's Key
  s.writes = [];
  await s.tour.end();
  expect(s.places().map((w) => w.applet)).toEqual(["ripple"]);
  expect(s.tour.ended).toMatchObject({ back: 1, of: 2, problems: ["Ripple on Key 1 could not be put back: key:1 is held by tally (cccc0001)"] });
  expect(s.tour.ended!.left).toEqual([{ applet: "ripple", places: ["key:1"], settings: {}, pinned: false }]);

  s.drop("cccc0001");
  await s.tour.again();
  expect(s.tour.ended).toMatchObject({ back: 2, of: 2, problems: [], left: [] });
  s.tour.close();
  expect(s.tour.ended).toBeUndefined();
});

test("one move at a time: a move asked for while one is under way is ignored", async () => {
  const s = new Service();
  await s.tour.start();
  const a = s.tour.go(1), b = s.tour.go(5);
  await Promise.all([a, b]);
  expect(s.tour.state!.stop).toBe(1);
  expect(sortSaved(s.arrangement())).toEqual(sortSaved(stopArrangement(1)));
});

test("a Tour resumed after a reload carries on from its Stop and puts back what it remembered", async () => {
  const s = new Service();
  const drift: TourPlacement = { applet: "drift", places: ["key:0"] };
  s.tour.resume({ stop: 4, made: [], saved: [{ applet: drift.applet, places: drift.places, settings: {}, pinned: false }], presets: [] });
  expect(s.tour.stop?.title).toBe(STOPS[4].title);
  await s.tour.end();
  expect(s.arrangement()).toEqual([{ applet: "drift", places: ["key:0"], settings: {}, pinned: false }]);
});


test("a Tour resumed after a reload with none of its Placements in force (the Service started afresh) ends, and offers to put back what it remembered", async () => {
  const s = new Service();
  const saved = [{ applet: "drift", places: ["key:0" as PlaceName], settings: {}, pinned: false }];
  s.tour.resume({ stop: 2, made: ["gone0001"], saved, presets: [1] });
  s.tour.verify();
  expect(s.tour.running).toBe(false);
  expect(s.tour.ended).toEqual({ back: 0, of: 1, problems: [], presets: [1], left: saved, lost: true });
  expect(s.writes).toEqual([]); // nothing done by itself
  await s.tour.again();
  expect(s.arrangement()).toEqual(saved);

  const t = new Service();
  await t.tour.start();
  const state = structuredClone(t.tour.state!);
  t.tour.state = undefined;
  t.tour.resume(state);
  t.tour.verify(); // its Placements are there: it carries on
  expect(t.tour.running).toBe(true);
});

test("an LED is named in words, and a Placement's LEDs are listed after everything else, a run for each Light", () => {
  expect(ledWords("knob:0.2")).toBe("LED 2 of Knob 0");
  expect(ledWords("base.14")).toBe("LED 14 of the Base");
  expect(ledWords("fader2:3.7")).toBe("LED 7 of Fader 3 of fader2");
  expect(ledWords("base2.0")).toBe("LED 0 of the Base base2");
  expect(ledWords("knob:0")).toBe("knob:0"); // not an LED: its Place name, unchanged
  expect(placesText(["knob:0.0", "knob:0.1", "knob:0.2"])).toBe("LEDs 0 to 2 of Knob 0");
  expect(placesText(["base.14"])).toBe("LED 14 of the Base");
  expect(placesText(["fader2:3.0", "fader2:3.1"])).toBe("LEDs 0, 1 of Fader 3 of fader2");
  expect(placesText(["key:0", "knob:0.0", "knob:0.1", "knob:0.2", "base.14"])).toBe("Key 0, LEDs 0 to 2 of Knob 0, LED 14 of the Base");
  // a Light's Place and LEDs of the same Module are told apart, each Light's LEDs by themselves, in Place order whatever the order given
  expect(placesText(["base.3", "knob:1.2", "knob:1", "fader:1.7", "fader:0.0", "fader:0.1", "fader:0.2", "fader:0.5", "knob2:0.0", "base"]))
    .toBe("Knob 1, the Base, LEDs 0 to 2, 5 of Fader 0, LED 7 of Fader 1, LED 2 of Knob 1, LED 0 of Knob 0 of knob2, LED 3 of the Base");
  expect(placesText(["fader:0", "fader:0.3"])).toBe("Fader 0, LED 3 of Fader 0");
});

test("an LED's Module counts among those a Stop uses", () => {
  const m: Pick<Mirror, "modules"> = { modules: structuredClone(HELLO_MODULES) };
  const stop = { ...STOPS[0], placements: [{ applet: "chase", places: ["knob:0.0", "base.3"] }] };
  expect(absent(stop, m)).toEqual([]);
  m.modules!.knob.present = false;
  expect(absent(stop, m)).toEqual(["knob"]);
  m.modules!.base.present = false;
  expect(absent(stop, m)).toEqual(["knob", "base"]);
  expect(absent({ ...stop, placements: [{ applet: "chase", places: ["fader:4.7", "fader:4.6"] }] }, m)).toEqual([]);
});

// ---------- the Stop for every LED its own ----------

/** Chase and Beacon as they list themselves (service/examples/applets/): LEDs and nothing else. */
const CHASE_PLACES = { leds: { min: 2, max: 40 } }, BEACON_PLACES = { leds: { min: 1, max: 22 } };

test("a Stop for every LED its own, second from the end: Chase round a Knob and along two Faders, Beacon on one LED of the Base that Signal holds", () => {
  expect(STOPS.at(-3)!.title).toBe("Programs of your own");
  expect(STOPS.at(-1)!.title).toBe("Where next");
  const stop = STOPS.at(-2)!;
  expect(stop.title).toBe("Every LED its own");
  expect(stopNamed("Every LED its own")).toBe(stop);
  // Command and Signal stay where the Stop before put them, and where the last Stop keeps them
  expect(stop.placements.slice(0, 2)).toEqual(STOPS.at(-3)!.placements);
  expect(STOPS.at(-1)!.placements).toEqual(STOPS.at(-3)!.placements);
  expect(stop.placements.slice(2)).toEqual([
    { applet: "chase", places: ["knob:0.0", "knob:0.1", "knob:0.2"], settings: { lap: 1.5 } },
    { applet: "chase", places: ["fader:0.0", "fader:0.1", "fader:0.2", "fader:0.3", "fader:0.4", "fader:0.5", "fader:0.6", "fader:0.7",
      "fader:1.7", "fader:1.6", "fader:1.5", "fader:1.4", "fader:1.3", "fader:1.2", "fader:1.1", "fader:1.0"], settings: { lap: 3, colour: "#00ff80" } },
    { applet: "beacon", places: ["base.0"], settings: { check: "flag", every: 2, colour: "#ff0000", look: "blink" } },
  ]);
  // each fits its Applet as the Applet lists itself, and one that takes no LEDs is said not to
  const applets = ALL.map((a) => (a.applet === "chase" ? listed("chase", CHASE_PLACES) : a.applet === "beacon" ? listed("beacon", BEACON_PLACES) : a));
  for (const tp of stop.placements) expect(unfit(applets, tp)).toBeUndefined();
  expect(plan(stop, { placements: [], applets }, [])).toEqual({ remove: [], keep: [], place: stop.placements, missing: [] });
  expect(unfit([listed("chase", { knobs: { min: 1, max: 3 } })], stop.placements[2])).toBe("Chase does not fit this Stop's Places (it takes 1 to 3 Knobs, got 0), so this Stop goes on without it.");
  // from the Stop before, Command and Signal are kept as they run, and only the three new ones are placed
  const before = STOPS.at(-3)!.placements.map((tp, i) => info(`s${i}`, tp.applet, tp.places, { settings: tp.settings ?? {} }));
  const p = plan(stop, { placements: before, applets }, ["s0", "s1"]);
  expect(p.keep).toEqual(["s0", "s1"]);
  expect(p.place).toEqual(stop.placements.slice(2));
  expect(p.remove).toEqual([]);
  // what it says, and what each new Applet shows
  expect(lineFor(stop.text, false)).toContain("each LED is a Place of its own: three round a Knob, eight along a Fader, twenty-two round the Base");
  expect(lineFor(stop.text, true)).toContain("A MasterHub as it is sold lights whole Lights: there, a Light with an LED set alone shows one steady colour instead.");
  expect(stop.tryThis.map((t) => lineFor(t, false)).join(" ")).toContain("The smaller claim wins, and Signal keeps the rest.");
  expect(stop.shows.map((s) => [s.applet, s.file])).toEqual([["chase", "service/examples/applets/chase.ts"], ["beacon", "service/examples/applets/beacon.ts"]]);
  expect(placesText(stop.placements[3].places)).toBe("LEDs 0 to 7 of Fader 0, LEDs 0 to 7 of Fader 1");
});

test("the Stop for every LED its own names the Knob, Fader and Base modules when they are out", () => {
  const stop = stopNamed("Every LED its own");
  const m: Pick<Mirror, "modules"> = { modules: structuredClone(HELLO_MODULES) };
  expect(absent(stop, m)).toEqual([]);
  m.modules!.knob.present = false;
  m.modules!.fader.present = false;
  m.modules!.base.present = false;
  expect(absent(stop, m)).toEqual(["fader", "knob", "base"]);
  expect(absentLine(absent(stop, m), true)).toStartWith("The Fader module, the Knob module and the Base are not attached");
});
