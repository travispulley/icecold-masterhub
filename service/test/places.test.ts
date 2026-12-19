import { expect, test } from "bun:test";
import { byPlace, DEFAULT_WINDOWS, fits, isLed, ledPlace, ledPlacesOf, lightPlaceOf, placesOf, isVoid, keyAt, KEY_WINDOW_X, KEY_WINDOW_Y, KEY_WINDOWS, keySlot, keyWindow, keyWindows, PLACES, parsePlace, sameWindows, surfaceRect, windowTable, type PlaceName, type WindowTable } from "../src/places";

const keys = (...n: number[]) => n.map((i) => `key:${i}` as PlaceName);

test("there are 27 Places, in the order keys, faders, knobs, dial, base, rollers, and each parses back to itself", () => {
  expect(PLACES).toHaveLength(27);
  expect(PLACES[0]).toBe("key:0");
  expect(PLACES[14]).toBe("key:14");
  expect(PLACES[15]).toBe("fader:0");
  expect(PLACES[20]).toBe("knob:0");
  expect(PLACES.slice(23)).toEqual(["dial", "base", "roller:0", "roller:1"]);
  expect(new Set(PLACES).size).toBe(27);
  for (const p of PLACES) expect(parsePlace(p)?.name).toBe(p);
});

test("parsePlace gives the name, the kind and the index", () => {
  expect(parsePlace("key:14")).toEqual({ name: "key:14", module: "key", kind: "key", index: 14 });
  expect(parsePlace("fader:4")).toEqual({ name: "fader:4", module: "fader", kind: "fader", index: 4 });
  expect(parsePlace("knob:0")).toEqual({ name: "knob:0", module: "knob", kind: "knob", index: 0 });
  expect(parsePlace("dial")).toEqual({ name: "dial", module: "dial", kind: "dial", index: 0 });
  expect(parsePlace("base")).toEqual({ name: "base", module: "base", kind: "base", index: 0 });
  expect(parsePlace("roller:1")).toEqual({ name: "roller:1", module: "roller", kind: "roller", index: 1 });
});

test("parsePlace refuses anything that is not exactly a Place name", () => {
  for (const v of ["key:15", "fader:5", "knob:3", "knob:-1", "roller:2", "key:1.5", "key:01", "key:", "key", "key:1 ", " key:1", "Key:1", "dial:0", "base:0", "key:1e1", "key:0x1", "", "fader:+1"]) expect(parsePlace(v)).toBeUndefined();
  for (const v of [undefined, null, 3, {}, ["key:1"], true]) expect(parsePlace(v)).toBeUndefined();
});

test("the one table of Key windows is what the owner mapped on 2026-12-11: first to last clearly visible column and row, both in", () => {
  expect(KEY_WINDOW_X).toEqual([[1, 80], [101, 180], [200, 279], [300, 379], [399, 479]]);
  expect(KEY_WINDOW_Y).toEqual([[0, 74], [97, 174], [196, 271]]);
  expect(KEY_WINDOWS.slice(0, 5).map((w) => w.width)).toEqual([80, 80, 80, 80, 81]);
  expect([0, 5, 10].map((i) => KEY_WINDOWS[i].height)).toEqual([75, 78, 76]);
  KEY_WINDOWS.forEach((w, i) => {
    const [x0, x1] = KEY_WINDOW_X[i % 5], [y0, y1] = KEY_WINDOW_Y[Math.floor(i / 5)];
    expect(w).toEqual({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
  });
  // the void columns and rows are the ones in no entry of the table; column 0 is one of them
  const outside = (table: readonly (readonly [number, number])[], lines: number) =>
    Array.from({ length: lines }, (_, v) => v).filter((v) => !table.some(([from, to]) => v >= from && v <= to));
  const runs = (lines: number[]) => lines.reduce<number[][]>((r, v) => { if (r.at(-1)?.[1] === v - 1) r.at(-1)![1] = v; else r.push([v, v]); return r; }, []);
  expect(runs(outside(KEY_WINDOW_X, 480))).toEqual([[0, 0], [81, 100], [181, 199], [280, 299], [380, 398]]);
  expect(runs(outside(KEY_WINDOW_Y, 272))).toEqual([[75, 96], [175, 195]]);
});

test("a Key window is one plain rectangle of the 480x272 canvas, from the one table", () => {
  expect(keyWindow(0)).toEqual({ x: 1, y: 0, width: 80, height: 75 });
  expect(keyWindow(7)).toEqual({ x: 200, y: 97, width: 80, height: 78 });
  expect(keyWindow(14)).toEqual({ x: 399, y: 196, width: 81, height: 76 });
  for (const bad of [-1, 15, 1.5, NaN]) expect(() => keyWindow(bad)).toThrow(new RangeError(`there is no Key ${bad}`));
  expect(KEY_WINDOWS).toHaveLength(15);
  for (let i = 0; i < 15; i++) {
    const w = keyWindow(i);
    expect(w).toEqual(KEY_WINDOWS[i]);
    expect(w).not.toBe(KEY_WINDOWS[i]); // a copy: changing it changes no table
    expect(w.x).toBeGreaterThanOrEqual(0);
    expect(w.y).toBeGreaterThanOrEqual(0);
    expect(w.x + w.width).toBeLessThanOrEqual(480);
    expect(w.y + w.height).toBeLessThanOrEqual(272);
  }
  keyWindow(3).x = 999;
  expect(keyWindow(3).x).toBe(300);
});

test("a Key slot is 72x72 where the Module lays a Key image, and lies inside its own Key window", () => {
  expect(keySlot(0)).toEqual({ x: 5, y: 1, width: 72, height: 72 });
  expect(keySlot(7)).toEqual({ x: 203, y: 101, width: 72, height: 72 });
  expect(keySlot(14)).toEqual({ x: 402, y: 199, width: 72, height: 72 });
  for (const bad of [-1, 15, 1.5, NaN]) expect(() => keySlot(bad)).toThrow(new RangeError(`there is no Key ${bad}`));
  for (let i = 0; i < 15; i++) {
    const s = keySlot(i), w = keyWindow(i);
    expect(s.x).toBeGreaterThanOrEqual(w.x);
    expect(s.y).toBeGreaterThanOrEqual(w.y);
    expect(s.x + s.width).toBeLessThanOrEqual(w.x + w.width);
    expect(s.y + s.height).toBeLessThanOrEqual(w.y + w.height);
  }
  // the room a nudge has before the image is cropped at its window: by column of Keys left and right, by row of Keys up and down
  const room = (i: number) => { const s = keySlot(i), w = keyWindow(i); return [s.x - w.x, w.x + w.width - s.x - 72, s.y - w.y, w.y + w.height - s.y - 72]; };
  expect([0, 1, 2, 3, 4].map((i) => room(i).slice(0, 2))).toEqual([[4, 4], [3, 5], [3, 5], [3, 5], [3, 6]]);
  expect([0, 5, 10].map((i) => room(i).slice(2))).toEqual([[1, 2], [4, 2], [3, 1]]);
});

test("keyAt names the Key whose window holds a canvas pixel; every other pixel is void", () => {
  expect([keyAt(240, 136), keyAt(80, 74), keyAt(101, 97), keyAt(479, 271)]).toEqual([7, 0, 6, 14]);
  expect([keyAt(1, 0), keyAt(399, 196), keyAt(81, 0), keyAt(0, 0), keyAt(480, 0)]).toEqual([0, 14, null, null, null]);
  for (const [x, y] of [[81, 0], [100, 50], [1, 75], [1, 96], [0, 0], [398, 200], [480, 0], [-1, 0], [0, 272], [1.5, 1], [NaN, 0]]) expect(isVoid(x, y)).toBe(true);
  for (const [x, y] of [[1, 0], [80, 74], [101, 97], [479, 271], [240, 136]]) expect(isVoid(x, y)).toBe(false);
  // counted over the whole canvas: 38,731 void pixels of 130,560, and every other pixel is in exactly the window keyAt names
  let voids = 0;
  const inWindow = Array<number>(15).fill(0);
  for (let y = 0; y < 272; y++) for (let x = 0; x < 480; x++) {
    const k = keyAt(x, y);
    expect(isVoid(x, y)).toBe(k === null);
    if (k === null) voids++; else inWindow[k]++;
  }
  expect(voids).toBe(38731);
  expect(inWindow).toEqual(Array.from({ length: 15 }, (_, i) => keyWindow(i).width * keyWindow(i).height));
});

test("a Surface is the smallest Rect covering its Key windows", () => {
  expect(surfaceRect([6, 7])).toEqual({ x: 101, y: 97, width: 179, height: 78 });
  expect(surfaceRect([0, 5])).toEqual({ x: 1, y: 0, width: 80, height: 175 });
  expect(surfaceRect([7])).toEqual(keyWindow(7));
  expect(surfaceRect([14, 0])).toEqual({ x: 1, y: 0, width: 479, height: 272 }); // column 0 is void
  expect(surfaceRect(Array.from({ length: 15 }, (_, i) => i))).toEqual({ x: 1, y: 0, width: 479, height: 272 });
  expect(() => surfaceRect([])).toThrow(RangeError);
});

test("fits: counts, and what a spec does not mention is not allowed", () => {
  expect(fits({ keys: { min: 1, max: 3 } }, keys(0, 1))).toBeUndefined();
  expect(fits({ keys: { min: 2, max: 3 } }, keys(0))).toMatch(/Key/);
  expect(fits({ keys: { min: 1, max: 2 } }, keys(0, 1, 2))).toMatch(/Key/);
  expect(fits({ keys: { min: 1, max: 2 } }, ["key:0", "fader:1"])).toMatch(/Fader/);
  expect(fits({ faders: { min: 1, max: 5 } }, ["fader:0", "fader:4"])).toBeUndefined();
  expect(fits({ faders: { min: 1, max: 5 } }, [])).toBeDefined();
  expect(fits({ knobs: { min: 1, max: 1 } }, ["knob:2"])).toBeUndefined();
  expect(fits({ knobs: { min: 1, max: 1 } }, ["knob:2", "knob:1"])).toBeDefined();
  expect(fits({ keys: { min: 0, max: 15 }, faders: { min: 0, max: 5 } }, ["fader:1"])).toBeUndefined();
});

test("fits: the Dial and the Base are required, optional or not allowed", () => {
  expect(fits({ dial: true }, ["dial"])).toBeUndefined();
  expect(fits({ dial: true, base: "optional" }, ["dial", "base"])).toBeUndefined();
  expect(fits({ dial: "optional", keys: { min: 1, max: 1 } }, ["key:1"])).toBeUndefined();
  expect(fits({ dial: "optional", keys: { min: 1, max: 1 } }, ["key:1", "dial"])).toBeUndefined();
  expect(fits({ keys: { min: 1, max: 1 }, dial: false }, ["key:1", "dial"])).toMatch(/Dial/);
  expect(fits({ keys: { min: 1, max: 1 } }, ["key:1", "base"])).toMatch(/Base/);
  expect(fits({ keys: { min: 1, max: 1 }, base: true }, ["key:1"])).toMatch(/Base/);
});

test("fits: at least one Place, and no Place twice", () => {
  expect(fits({ base: true }, [])).toBeDefined();
  expect(fits({ base: true }, ["base", "dial"])).toMatch(/Dial/);
  expect(fits({ keys: { min: 0, max: 15 } }, [])).toBeDefined();
  expect(fits({ keys: { min: 1, max: 3 } }, keys(1, 1))).toMatch(/key:1/);
});

test("fits: shape row is one row of adjacent columns", () => {
  const row = { keys: { min: 1, max: 5, shape: "row" as const } };
  expect(fits(row, keys(6, 7))).toBeUndefined();
  expect(fits(row, keys(7, 6))).toBeUndefined();
  expect(fits(row, keys(3))).toBeUndefined();
  expect(fits(row, keys(0, 1, 2, 3, 4))).toBeUndefined();
  expect(fits(row, keys(4, 5))).toMatch(/row/);
  expect(fits(row, keys(6, 8))).toMatch(/row|gap|adjacent/);
});

test("fits: shape block is a filled rectangle", () => {
  const block = { keys: { min: 1, max: 15, shape: "block" as const } };
  expect(fits(block, keys(0, 1, 5, 6))).toBeUndefined();
  expect(fits(block, keys(0, 1, 5))).toMatch(/block|rectangle/);
  expect(fits(block, keys(0, 1, 6))).toMatch(/block|rectangle/);
  expect(fits(block, keys(0, 2))).toMatch(/block|rectangle/);
  expect(fits(block, keys(0, 5, 10))).toBeUndefined();
  expect(fits(block, keys(2))).toBeUndefined();
});

test("fits: shape any takes any Keys", () => {
  expect(fits({ keys: { min: 1, max: 15, shape: "any" } }, keys(0, 14, 7))).toBeUndefined();
  expect(fits({ keys: { min: 1, max: 15 } }, keys(0, 14, 7))).toBeUndefined();
});

test("fits refuses a name that is not a Place", () => {
  expect(fits({ keys: { min: 1, max: 15 } }, ["key:15" as PlaceName])).toMatch(/key:15/);
});

test("an Applet is given the same 15 Key windows and the same isVoid", async () => {
  const api = await import("../src/applets/api");
  expect(api.KEY_WINDOWS).toBe(KEY_WINDOWS);
  expect(api.isVoid).toBe(isVoid);
  expect(Object.isFrozen(KEY_WINDOWS[7])).toBe(true);
});

// ---------- a table of Key windows as a value: the default, and one a person set ----------

const COLS = [[1, 80], [101, 180], [200, 279], [300, 379], [399, 479]], ROWS = [[0, 74], [97, 174], [196, 271]];
/** A table a person might map: every edge another pixel or two than the default. */
const OWN: WindowTable = { columns: [[0, 78], [99, 181], [202, 279], [301, 377], [400, 478]], rows: [[2, 76], [95, 170], [198, 270]] };

test("the default table is the one mapped, and a table is five column ranges and three row ranges, both ends in", () => {
  expect(DEFAULT_WINDOWS).toEqual({ columns: KEY_WINDOW_X, rows: KEY_WINDOW_Y });
  expect(windowTable(COLS, ROWS)).toEqual(DEFAULT_WINDOWS);
  expect(windowTable(OWN.columns, OWN.rows)).toEqual(OWN);
  const made = windowTable(COLS, ROWS) as WindowTable;
  expect(made.columns).not.toBe(COLS); // a copy: what was given can change without the table changing
  expect(sameWindows(made, DEFAULT_WINDOWS)).toBe(true);
  expect(sameWindows(OWN, DEFAULT_WINDOWS)).toBe(false);
  expect(sameWindows(OWN, structuredClone(OWN))).toBe(true);
  // nothing else is asked: a window need not hold its Key slot, and may be one pixel
  expect(typeof windowTable([[0, 0], [1, 1], [2, 2], [3, 3], [479, 479]], [[0, 0], [1, 1], [271, 271]])).toBe("object");
});

test("a table is refused with a sentence saying which rule: five and three pairs of whole numbers", () => {
  const five = "columns must be five pairs of whole numbers, each [first, last]", three = "rows must be three pairs of whole numbers, each [first, last]";
  for (const bad of [undefined, null, 7, "1-80", {}, COLS.slice(0, 4), [...COLS, [480, 481]], [[1, 80], [101, 180], [200, 279], [300, 379], [399]], [[1, 80], [101, 180], [200, 279], [300, 379], [399, 479, 480]],
    [[1, 80], [101, 180], [200, 279], [300, 379], [399.5, 479]], [[1, 80], [101, 180], [200, 279], [300, 379], ["399", 479]], [[1, 80], [101, 180], [200, 279], [300, 379], null], [[1, 80], [101, 180], [200, 279], [300, 379], [399, NaN]]]) {
    expect(windowTable(bad, ROWS)).toBe(five);
  }
  for (const bad of [undefined, null, ROWS.slice(0, 2), [...ROWS, [272, 273]], [[0, 74], [97, 174], [196, 271.5]], [[0, 74], [97, 174], "196-271"]]) expect(windowTable(COLS, bad)).toBe(three);
  expect(windowTable(undefined, undefined)).toBe(five); // the columns are said first
});

test("a table is refused when a pair has its first after its last", () => {
  expect(windowTable([[1, 80], [180, 101], [200, 279], [300, 379], [399, 479]], ROWS)).toBe("in columns, 180 to 101 has its first after its last");
  expect(windowTable(COLS, [[0, 74], [97, 174], [271, 196]])).toBe("in rows, 271 to 196 has its first after its last");
});

test("a table is refused when a column lies outside 0 to 479 or a row outside 0 to 271", () => {
  expect(windowTable([[-1, 80], [101, 180], [200, 279], [300, 379], [399, 479]], ROWS)).toBe("columns lie in 0 to 479: -1 to 80 does not");
  expect(windowTable([[1, 80], [101, 180], [200, 279], [300, 379], [399, 480]], ROWS)).toBe("columns lie in 0 to 479: 399 to 480 does not");
  expect(windowTable(COLS, [[-3, 74], [97, 174], [196, 271]])).toBe("rows lie in 0 to 271: -3 to 74 does not");
  expect(windowTable(COLS, [[0, 74], [97, 174], [196, 272]])).toBe("rows lie in 0 to 271: 196 to 272 does not");
});

test("a table is refused unless each range ends before the next begins: no overlap, in order", () => {
  expect(windowTable([[1, 101], [101, 180], [200, 279], [300, 379], [399, 479]], ROWS)).toBe("in columns, 1 to 101 must end before 101 to 180 begins");
  expect(windowTable([[101, 180], [1, 80], [200, 279], [300, 379], [399, 479]], ROWS)).toBe("in columns, 101 to 180 must end before 1 to 80 begins");
  expect(windowTable(COLS, [[0, 100], [97, 174], [196, 271]])).toBe("in rows, 0 to 100 must end before 97 to 174 begins");
  expect(typeof windowTable([[1, 100], [101, 180], [200, 279], [300, 379], [399, 479]], ROWS)).toBe("object"); // touching is no overlap
});

test("the windows, keyAt, isVoid and the Surface of a table: the default when none is given", () => {
  expect(keyWindows()).toBe(KEY_WINDOWS);
  expect(keyWindows(DEFAULT_WINDOWS)).toBe(KEY_WINDOWS);
  const own = keyWindows(OWN);
  expect(own).toHaveLength(15);
  expect(own[0]).toEqual({ x: 0, y: 2, width: 79, height: 75 });
  expect(own[6]).toEqual({ x: 99, y: 95, width: 83, height: 76 });
  expect(own[14]).toEqual({ x: 400, y: 198, width: 79, height: 73 });
  expect(keyWindows(OWN)).toBe(own); // made once for a table
  for (let i = 0; i < 15; i++) { expect(keyWindow(i, OWN)).toEqual(own[i]); expect(keyWindow(i, DEFAULT_WINDOWS)).toEqual(keyWindow(i)); }
  expect(() => keyWindow(15, OWN)).toThrow("there is no Key 15");
  // column 0 is void by default and in Key 0's window by OWN; row 0 the other way round
  expect(keyAt(0, 10)).toBeNull(); expect(keyAt(0, 10, OWN)).toBe(0);
  expect(keyAt(10, 0)).toBe(0); expect(keyAt(10, 0, OWN)).toBeNull();
  expect(isVoid(0, 10)).toBe(true); expect(isVoid(0, 10, OWN)).toBe(false);
  expect(isVoid(181, 100)).toBe(true); expect(isVoid(181, 100, OWN)).toBe(false); expect(keyAt(181, 100, OWN)).toBe(6);
  expect(isVoid(479, 271)).toBe(false); expect(isVoid(479, 271, OWN)).toBe(true);
  expect(isVoid(-1, 0, OWN)).toBe(true); expect(isVoid(1.5, 3, OWN)).toBe(true);
  expect(surfaceRect([0, 6])).toEqual({ x: 1, y: 0, width: 180, height: 175 });
  expect(surfaceRect([0, 6], OWN)).toEqual({ x: 0, y: 2, width: 182, height: 169 });
  expect(surfaceRect([14], OWN)).toEqual(own[14]);
});

test("an LED is a Place: its Light's Place name, a dot, and its number in that Light", () => {
  expect(parsePlace("knob:0.2")).toEqual({ name: "knob:0.2", module: "knob", kind: "led", of: "knob", light: 0, led: 2, index: 2, lightPlace: "knob:0" });
  expect(parsePlace("fader2:3.7")).toMatchObject({ module: "fader2", kind: "led", of: "fader", light: 3, led: 7, index: 31, lightPlace: "fader2:3" });
  expect(parsePlace("base.14")).toMatchObject({ module: "base", kind: "led", of: "base", light: 0, led: 14, index: 14, lightPlace: "base" });
  expect(parsePlace("base2.0")).toMatchObject({ module: "base2", kind: "led", light: 0, led: 0, index: 0, lightPlace: "base2" });
  expect(parsePlace("base.21")).toMatchObject({ led: 21 });
  expect(parsePlace("fader:4.7")).toMatchObject({ index: 39 });
  for (const no of ["key:0.1", "dial.0", "roller:0.0", "knob:0.3", "base.22", "base:0.1", "knob.1", "knob:0.01", "fader:5.0", "fader:0.8", "knob:0.", "knob:0.1.2", "base.", "base.-1", "knob:0.1 ", "base.1e0"]) expect(parsePlace(no)).toBeUndefined();
  expect(parsePlace("knob:0")).toEqual({ name: "knob:0", module: "knob", kind: "knob", index: 0 }); // as before
  expect(isLed(parsePlace("knob:0.2")!)).toBe(true);
  expect(isLed(parsePlace("knob:0")!)).toBe(false);
});

test("the LED Places of a Module, in unit order; the Places of a Module list no LED", () => {
  expect(ledPlacesOf("knob")).toEqual(["knob:0.0", "knob:0.1", "knob:0.2", "knob:1.0", "knob:1.1", "knob:1.2", "knob:2.0", "knob:2.1", "knob:2.2"]);
  expect(ledPlacesOf("key")).toEqual([]);
  expect(ledPlacesOf("dial")).toEqual([]);
  expect(ledPlacesOf("roller")).toEqual([]);
  expect(ledPlacesOf("base2")).toHaveLength(22);
  expect(ledPlacesOf("base2")[21]).toBe("base2.21");
  expect(ledPlacesOf("fader")).toHaveLength(40);
  expect(ledPlacesOf("fader")[9]).toBe("fader:1.1");
  for (const module of ["knob", "fader", "base2"]) ledPlacesOf(module).forEach((p, i) => expect(parsePlace(p)).toMatchObject({ kind: "led", index: i, module }));
  expect(ledPlace("fader2", 3, 7)).toBe("fader2:3.7");
  expect(ledPlace("base", 0, 14)).toBe("base.14");
  expect(() => ledPlace("key", 0, 0)).toThrow(RangeError);
  expect(() => ledPlace("knob", 0, 3)).toThrow(RangeError);
  expect(lightPlaceOf("knob:0.2")).toBe("knob:0");
  expect(lightPlaceOf("base2.3")).toBe("base2");
  expect(lightPlaceOf("knob:0")).toBeUndefined();
  expect(lightPlaceOf("nothing")).toBeUndefined();
  expect(PLACES).toHaveLength(27);
  expect(placesOf("knob")).toEqual(["knob:0", "knob:1", "knob:2"]);
  expect(placesOf("base")).toEqual(["base"]);
});

test("in Place order LEDs come after every other kind", () => {
  expect(["base.1", "knob:0", "base", "knob:0.1"].sort(byPlace)).toEqual(["knob:0", "base", "knob:0.1", "base.1"]);
  expect(["knob2:0.0", "roller:1", "knob:2.2", "knob:0.10", "fader:4.7", "knob:2.1", "fader2:0.0"].sort(byPlace)).toEqual(["roller:1", "fader:4.7", "fader2:0.0", "knob:2.1", "knob:2.2", "knob2:0.0", "knob:0.10"]);
});

test("an Applet asks for LEDs with a count, and an LED is never taken for its Light's Control", () => {
  expect(fits({ leds: { min: 1, max: 3 } }, ["base.0", "knob:1.2"])).toBeUndefined();
  expect(fits({ leds: { min: 1, max: 3 } }, ["base.0", "base.1", "base.2", "base.3"])).toBe("it takes 1 to 3 LEDs, got 4");
  expect(fits({ knobs: { min: 1, max: 1 } }, ["knob:0", "knob:0.1"])).toBe("it takes no LEDs, got 1"); // an LED is not a Knob
  expect(fits({ leds: { min: 1, max: 9 } }, ["knob:0"])).toBe("it takes no Knobs, got 1");
  expect(fits({ leds: { min: 1, max: 1 } }, ["base.0", "base.1"])).toBe("it takes exactly 1 LED, got 2");
  expect(fits({ leds: { min: 1, max: 9 }, knobs: { min: 0, max: 3 } }, ["knob:0", "knob:0.1", "fader2:1.1"])).toBeUndefined();
  expect(fits({ leds: { min: 1, max: 9 } }, ["knob:0.1", "knob:0.1"])).toBe("knob:0.1 is listed twice");
  expect(fits({ leds: { min: 1, max: 9 } }, ["knob:0.3"])).toBe("knob:0.3 is not a Place");
  expect(fits({ base: true }, ["base.3"])).toBe("it needs the Base");
});
