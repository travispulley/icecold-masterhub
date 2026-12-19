import { KEY_SLOT_X, KEY_SLOT_Y, SIZES } from "./constants";
import { LEDS, unitIndex } from "./leds/layout";
import type { Kind, LightKind } from "./messages";
import { byName, isLightKind, kindOf, type ModuleName } from "./modules";

/**
 * A Place: one part of a MasterHub that can be given to an Applet. Its name is its Module's name and, for a Key, Fader,
 * Knob or roller, its index there: `key:3`, `key2:3`, `fader:0`; the Module's name alone for a Dial or a Base: `dial2`, `base`.
 * An LED is a Place too: its Light's Place name, a dot, and the LED's number in that Light: `knob:0.2`, `fader2:3.7`, `base.14`.
 */
export type PlaceName = string;

const KEYS = 15, FADERS = 5, KNOBS = 3, ROLLERS = 2;
/** How many Places a Module of each kind has; the Dial and the Base are one Place each, named with no index. */
const COUNT: Record<Kind, number> = { key: KEYS, fader: FADERS, knob: KNOBS, dial: 1, base: 1, roller: ROLLERS };
const INDEXED = (kind: Kind) => kind === "key" || kind === "fader" || kind === "knob" || kind === "roller";
/** The Keys lie in rows of five: Key `i` is in column `i % KEY_COLUMNS`, row `Math.floor(i / KEY_COLUMNS)`. */
export const KEY_COLUMNS = 5;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** The Places of one Module, in index order: 15 for a Key module, 5 for a Fader module, 3 for a Knob module, 2 for a Roller module, one for a Dial or a Base. */
export function placesOf(module: ModuleName): PlaceName[] {
  const kind = kindOf(module);
  if (!kind) throw new RangeError(`${module} is not a Module name`);
  return INDEXED(kind) ? range(COUNT[kind]).map((i) => `${module}:${i}`) : [module];
}

/** The 27 Places of the first Module of each kind, in Place order: the Keys, then the Faders, the Knobs, the Dial, the Base and the rollers. */
export const PLACES: readonly PlaceName[] = (["key", "fader", "knob", "dial", "base", "roller"] as const).flatMap(placesOf);

/** What a Place is: a Module's kind, for the Place that is one of its Controls or its one Light; `led` for a single LED. */
export type PlaceKind = Kind | "led";

/** What a Place name says: its Module's name, its kind, and its index there (0 for a Dial or a Base; for an LED, its number among its Module's LEDs). */
export interface Place { name: PlaceName; module: ModuleName; kind: PlaceKind; index: number }

/**
 * What an LED's Place name says: `of`, the kind of its Module; `light`, which Light of the Module it belongs to; `led`, its
 * number in that Light; `lightPlace`, the Place name of that Light (`knob:0` for `knob:0.2`, `base` for `base.14`); and
 * `index`, its number among the Module's LEDs, which is what the firmware counts by.
 */
export interface LedPlace extends Place { kind: "led"; of: LightKind; light: number; led: number; lightPlace: PlaceName }

/** Whether a parsed Place is an LED. An LED is never its Light's Control: a Place of kind `knob` is the Knob, and its LEDs are Places of their own. */
export const isLed = (p: Place): p is LedPlace => p.kind === "led";

/**
 * What a Place name says, or undefined when `v` is not a Place name: a Module name, with `:<index>` for a Key (0 to 14), a
 * Fader (0 to 4), a Knob (0 to 2) or a roller (0 to 1) and with none for a Dial or a Base; and for an LED the Place name of
 * a Fader, a Knob or a Base, then `.<led>`, its number in that Light (0 to 7, 0 to 2, 0 to 21). No leading zeros. Whether
 * there is such a Module is not asked here.
 */
export function parsePlace(v: unknown): Place | LedPlace | undefined {
  if (typeof v !== "string") return undefined;
  const m = /^([a-z]+\d*)(?::(0|[1-9]\d?))?(?:\.(0|[1-9]\d?))?$/.exec(v);
  const kind = m ? kindOf(m[1]) : undefined;
  if (!m || !kind) return undefined;
  let index = 0;
  if (INDEXED(kind)) {
    index = m[2] === undefined ? NaN : Number(m[2]);
    if (!(index < COUNT[kind])) return undefined;
  } else if (m[2] !== undefined) return undefined;
  if (m[3] === undefined) return { name: v, module: m[1], kind, index };
  const led = Number(m[3]);
  if (!isLightKind(kind) || led >= LEDS[kind].perLight) return undefined;
  return { name: v, module: m[1], kind: "led", of: kind, light: index, led, index: unitIndex(kind, index, led), lightPlace: v.slice(0, v.lastIndexOf(".")) };
}

/** The Place name of one LED: of that Module, in that Light of it, that number there. Throws RangeError for an LED there is not. */
export function ledPlace(module: ModuleName, light: number, led: number): PlaceName {
  const kind = kindOf(module);
  if (!kind || !isLightKind(kind)) throw new RangeError(`${module} is not a Module with LEDs`);
  unitIndex(kind, light, led);
  return kind === "base" ? `${module}.${led}` : `${module}:${light}.${led}`;
}

/** Every LED Place of a Module with Lighting, by the LED's number among the Module's LEDs; none for any other Module. */
export function ledPlacesOf(module: ModuleName): PlaceName[] {
  const kind = kindOf(module);
  if (!kind || !isLightKind(kind)) return [];
  const { count, perLight } = LEDS[kind];
  return range(count).map((i) => ledPlace(module, Math.floor(i / perLight), i % perLight));
}

/** The Place name of the Light an LED Place belongs to; undefined for anything that is not an LED Place. */
export function lightPlaceOf(led: PlaceName): PlaceName | undefined {
  const p = parsePlace(led);
  return p && isLed(p) ? p.lightPlace : undefined;
}

/**
 * Place order: Keys, Faders, Knobs, Dials, Bases, rollers; within a kind by Module (`key` before `key2`), then by index. LEDs
 * come after every other kind, in the order of their Lights' Places (a Fader's, a Knob's, a Base's; then by Module), then by
 * their number among the Module's LEDs.
 */
const PLACE_KINDS: readonly PlaceKind[] = ["key", "fader", "knob", "dial", "base", "roller", "led"];
export function byPlace(a: PlaceName, b: PlaceName): number {
  const [p, q] = [parsePlace(a), parsePlace(b)];
  if (!p || !q) return (p ? 0 : 1) - (q ? 0 : 1) || (a < b ? -1 : a > b ? 1 : 0);
  const of = (x: Place) => (isLed(x) ? PLACE_KINDS.indexOf(x.of) : 0);
  return PLACE_KINDS.indexOf(p.kind) - PLACE_KINDS.indexOf(q.kind) || of(p) - of(q) || byName(p.module, q.module) || p.index - q.index;
}

export interface Rect { x: number; y: number; width: number; height: number }

/** One range of a table of Key windows: the first and the last column (or row) of pixels, both ends in. */
export type Range = readonly [first: number, last: number];

/**
 * A table of Key windows, in canvas pixels (the Key Screen's own 480 x 272, x to the right, y down): for each of the five
 * columns of Keys the first and the last column of pixels of its windows, and for each of the three rows of Keys the first
 * and the last row, both ends in. Each Key module has one in force: the default, or one a person set for it (a `windows`
 * write), kept by the Module's serial number.
 */
export interface WindowTable { readonly columns: readonly Range[]; readonly rows: readonly Range[] }

/**
 * The default table of the Key windows: what the owner mapped on his Key module with Map the windows, 2026-12-11: what he
 * counts as properly visible through a Key without an extreme angle, fringes included. A little more can be glimpsed from
 * extreme angles (docs/protocol.md holds that outer bound). The windows are not one size. A Key module with no table of its
 * own uses this one; it is corrected here and nowhere else.
 */
export const KEY_WINDOW_X: readonly Range[] = [[1, 80], [101, 180], [200, 279], [300, 379], [399, 479]];
export const KEY_WINDOW_Y: readonly Range[] = [[0, 74], [97, 174], [196, 271]];
export const DEFAULT_WINDOWS: WindowTable = Object.freeze({ columns: KEY_WINDOW_X, rows: KEY_WINDOW_Y });

const isPair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && Number.isInteger(n));

/** Why these are not the ranges of one axis of a table, as a sentence; undefined when they are. `count` ranges, within 0 to `lines` - 1. */
function rangesProblem(v: unknown, word: "columns" | "rows", count: number, counted: string, lines: number): string | undefined {
  if (!Array.isArray(v) || v.length !== count || !v.every(isPair)) return `${word} must be ${counted} pairs of whole numbers, each [first, last]`;
  const said = ([first, last]: [number, number]) => `${first} to ${last}`;
  const backwards = v.find(([first, last]) => first > last);
  if (backwards) return `in ${word}, ${said(backwards)} has its first after its last`;
  const outside = v.find(([first, last]) => first < 0 || last >= lines);
  if (outside) return `${word} lie in 0 to ${lines - 1}: ${said(outside)} does not`;
  for (let i = 1; i < v.length; i++) if (v[i - 1][1] >= v[i][0]) return `in ${word}, ${said(v[i - 1])} must end before ${said(v[i])} begins`;
  return undefined;
}

/**
 * Why `columns` and `rows` are not a table of Key windows, as a sentence saying which rule; undefined when they are one.
 * The rules, the columns' said first: five column ranges and three row ranges, each a pair of whole numbers; every pair
 * first <= last; columns within the canvas's 0 to 479 and rows within 0 to 271; each range ends before the next begins.
 * Nothing else is asked: a window need not hold its Key slot.
 */
export function tableProblem(columns: unknown, rows: unknown): string | undefined {
  return rangesProblem(columns, "columns", KEY_COLUMNS, "five", SIZES.panel[0]) ?? rangesProblem(rows, "rows", KEYS / KEY_COLUMNS, "three", SIZES.panel[1]);
}

/** The table of these columns and rows, a copy of them; the sentence refusing them when they are not one (see tableProblem). */
export function windowTable(columns: unknown, rows: unknown): WindowTable | string {
  const why = tableProblem(columns, rows);
  if (why !== undefined) return why;
  const copy = (v: unknown) => (v as [number, number][]).map(([first, last]) => [first, last] as const);
  return { columns: copy(columns), rows: copy(rows) };
}

/** True when two tables hold the same numbers. */
export function sameWindows(a: WindowTable, b: WindowTable): boolean {
  const same = (p: readonly Range[], q: readonly Range[]) => p.length === q.length && p.every((r, i) => r[0] === q[i][0] && r[1] === q[i][1]);
  return same(a.columns, b.columns) && same(a.rows, b.rows);
}

function windowsFrom(table: WindowTable): readonly Readonly<Rect>[] {
  return range(KEYS).map((i) => {
    const [x, x1] = table.columns[i % KEY_COLUMNS], [y, y1] = table.rows[Math.floor(i / KEY_COLUMNS)];
    return Object.freeze({ x, y, width: x1 - x + 1, height: y1 - y + 1 });
  });
}

/** The 15 Key windows of the default table, by Key index. Every canvas pixel in none of them is a void pixel there. */
export const KEY_WINDOWS: readonly Readonly<Rect>[] = windowsFrom(DEFAULT_WINDOWS);

const made = new WeakMap<WindowTable, readonly Readonly<Rect>[]>([[DEFAULT_WINDOWS, KEY_WINDOWS]]);
/** The 15 Key windows of a table, by Key index, made once for each table; with none, those of the default (KEY_WINDOWS). */
export function keyWindows(table: WindowTable = DEFAULT_WINDOWS): readonly Readonly<Rect>[] {
  let w = made.get(table);
  if (!w) made.set(table, (w = windowsFrom(table)));
  return w;
}

function checkKey(index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= KEYS) throw new RangeError(`there is no Key ${index}`);
}

/** The Key window of Key `index` by that table (the default, with none): the rectangle of the canvas that shows through that Key. A copy. */
export function keyWindow(index: number, table?: WindowTable): Rect {
  checkKey(index);
  return { ...keyWindows(table)[index] };
}

/** The Key slot of Key `index`: where a 72 x 72 Key picture lies. It is the firmware's, the same whatever the table. */
export function keySlot(index: number): Rect {
  checkKey(index);
  return { x: KEY_SLOT_X[index % KEY_COLUMNS], y: KEY_SLOT_Y[Math.floor(index / KEY_COLUMNS)], width: SIZES.key[0], height: SIZES.key[1] };
}

/** The Key whose window, by that table (the default, with none), holds canvas pixel (x, y); null for a void pixel and for one off the canvas. */
export function keyAt(x: number, y: number, table?: WindowTable): number | null {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  const i = keyWindows(table).findIndex((w) => x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height);
  return i < 0 ? null : i;
}

/** Whether canvas pixel (x, y) is a void pixel: in no Key window of that table (the default, with none). True, too, for anything that is not a pixel of the canvas. */
export function isVoid(x: number, y: number, table?: WindowTable): boolean {
  return keyAt(x, y, table) === null;
}

/** The smallest Rect covering the windows of these Keys by that table (the default, with none): the Surface of a Placement. */
export function surfaceRect(keys: number[], table?: WindowTable): Rect {
  if (keys.length === 0) throw new RangeError("a Surface needs at least one Key");
  const w = keys.map((k) => keyWindow(k, table));
  const x0 = Math.min(...w.map((r) => r.x)), y0 = Math.min(...w.map((r) => r.y));
  const x1 = Math.max(...w.map((r) => r.x + r.width)), y1 = Math.max(...w.map((r) => r.y + r.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export interface Count { min: number; max: number }
/** What an Applet asks of its Placement. A kind with no entry is not allowed; `true` is required, "optional" is none or one. */
export interface PlacesSpec { keys?: Count & { shape?: "any" | "row" | "block" }; faders?: Count; knobs?: Count; rollers?: Count; dial?: boolean | "optional"; base?: boolean | "optional"; leds?: Count }

function countProblem(have: number, want: Count | undefined, word: string): string | undefined {
  if (!want) return have > 0 ? `it takes no ${word}s, got ${have}` : undefined;
  if (have >= want.min && have <= want.max) return undefined;
  const need = want.min === want.max ? `exactly ${want.min}` : `${want.min} to ${want.max}`;
  return `it takes ${need} ${word}${want.max === 1 ? "" : "s"}, got ${have}`;
}

function singleProblem(have: number, want: boolean | "optional" | undefined, word: string): string | undefined {
  if (have > 0 && !want) return `it takes no ${word}`;
  if (have === 0 && want === true) return `it needs the ${word}`;
  if (have > 1) return `it takes one ${word} at most, got ${have}`;
  return undefined;
}

function shapeProblem(keys: number[], shape: "any" | "row" | "block" | undefined): string | undefined {
  if (shape !== "row" && shape !== "block") return undefined;
  const rows = keys.map((k) => Math.floor(k / KEY_COLUMNS)), cols = keys.map((k) => k % KEY_COLUMNS);
  const r0 = Math.min(...rows), r1 = Math.max(...rows), c0 = Math.min(...cols), c1 = Math.max(...cols);
  const filled = (r1 - r0 + 1) * (c1 - c0 + 1) === keys.length; // the Keys are distinct, so this is every Key of the box
  if (shape === "row") {
    if (r0 !== r1) return "its Keys must lie in one row";
    return filled ? undefined : "its Keys must be adjacent in the row, with no gap";
  }
  return filled ? undefined : "its Keys must make a filled rectangle";
}

/**
 * Why `places` does not fit `spec`, as a sentence; undefined when it fits. Counts and Key shape, and the one rule every
 * Placement keeps: its Keys are all on one Key module, since a Surface is a rectangle of one Key Screen. Faders, Knobs and rollers
 * may come from several Modules, and so may LEDs, which are counted by themselves: an LED is not its Light's Fader, Knob or Base.
 */
export function fits(spec: PlacesSpec, places: PlaceName[]): string | undefined {
  if (places.length === 0) return "it needs at least one Place";
  const seen = new Set<string>();
  for (const p of places) {
    if (!parsePlace(p)) return `${String(p)} is not a Place`;
    if (seen.has(p)) return `${p} is listed twice`;
    seen.add(p);
  }
  const parsed = places.map((p) => parsePlace(p)!);
  const of = (kind: PlaceKind) => parsed.filter((p) => p.kind === kind);
  const keys = of("key").map((p) => p.index);
  const keyModules = [...new Set(of("key").map((p) => p.module))];
  return countProblem(keys.length, spec.keys, "Key")
    ?? (keyModules.length > 1 ? `its Keys must all be on one Key module, not on ${keyModules.join(" and ")}` : undefined)
    ?? (keys.length > 0 ? shapeProblem(keys, spec.keys?.shape) : undefined)
    ?? countProblem(of("fader").length, spec.faders, "Fader")
    ?? countProblem(of("knob").length, spec.knobs, "Knob")
    ?? singleProblem(of("dial").length, spec.dial, "Dial")
    ?? singleProblem(of("base").length, spec.base, "Base")
    ?? countProblem(of("roller").length, spec.rollers, "Roller")
    ?? countProblem(of("led").length, spec.leds, "LED");
}
