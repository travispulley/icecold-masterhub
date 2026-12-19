// The Bench's sums for a Key Screen's canvas, pure so they are tested without a browser: the nudge arrows as they are seen,
// where a Key window lies on a tile drawn turned, the Pixel view's scale and words, the Probe (its line, its steps and the
// pace its writes are sent at), and Map the windows: the walk's 16 steps, their words, and its result as text.
//
// Every number here is a Key Screen pixel (the canvas: 480 x 272, x to the right, y down). The windows are those of the Key
// module's table in force, as its `hello` entry and the `windows` echo say it (windowsOf); the built-in default table of
// places.ts is read only where an older Service says none. The probe's pictures themselves are the Service's (src/probe.ts):
// the Bench asks for one with a `probe` write.
import { NUDGE_MAX, SIZES } from "../src/constants";
import type { Turn } from "../src/lie";
import type { KeyEntry, Nudge, ProbePicture, ScreenWrite, VoidLook, WindowsWrite } from "../src/messages";
import type { ModuleName } from "../src/modules";
import { DEFAULT_WINDOWS, KEY_COLUMNS, keyAt, keyWindow, keyWindows, sameWindows, windowTable, type Rect, type WindowTable } from "../src/places";
import { PROBE_LINES } from "../src/probe";

const [W, H] = SIZES.panel;

// ---------- the nudge ----------

export type Arrow = "up" | "down" | "left" | "right";

/** Each arrow as it points on the page: x to the right, y down. */
const POINTS: Record<Arrow, readonly [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

/**
 * One press of an arrow on a tile drawn with that turn, as canvas x, y: the picture moves the way the arrow points on the
 * page. A tile turned a quarter clockwise has the canvas's x running down the page and its y running to the left, so the
 * right arrow there is one pixel up the canvas.
 */
export function nudgeStep(arrow: Arrow, turn: Turn): Nudge {
  const [px, py] = POINTS[arrow];
  const [x, y] = turn === 0 ? [px, py] : turn === 90 ? [py, -px] : turn === 180 ? [-px, -py] : [-py, px];
  return { x: x + 0, y: y + 0 }; // + 0: never a minus zero
}

/** The nudge after that step; null when it would pass 5 either way (the arrow is greyed). */
export function nudgedBy(nudge: Nudge, step: Nudge): Nudge | null {
  const x = nudge.x + step.x, y = nudge.y + step.y;
  return Math.abs(x) > NUDGE_MAX || Math.abs(y) > NUDGE_MAX ? null : { x, y };
}

/** Presses of the nudge arrows made within this long of each other are one run: one gesture, so one undo step. */
export const NUDGE_RUN_MS = 1000;

/** The gesture of a press at `now` (ms): the last one's when that was under NUDGE_RUN_MS ago, else a new one from `make`. */
export function nudgeRun(make: () => string): (now: number) => string {
  let gesture: string | undefined, last = -Infinity;
  return (now) => {
    if (gesture === undefined || now - last >= NUDGE_RUN_MS) gesture = make();
    last = now;
    return gesture;
  };
}

/**
 * Whose a key press on the page is, of the keys the nudge box, the Probe and the walk listen for (the four arrows; Enter for
 * the walk). `field`: what has the focus takes keys for itself (a text field, a slider, a list, the colour disc): it keeps
 * them, wherever the pointer rests. `walking`: a step of Map the windows is on, and but for such a field nothing else on the
 * page takes Enter or an arrow. `inNudgeBox`: the key is an arrow and the pointer is in the nudge box. `probeLine`: the Pixel
 * view shows a probe line. `onControl`: the focus is on one of Operate's Controls, which has the keys. "page": nobody's here.
 */
export function keyGoesTo(o: { field: boolean; walking: boolean; inNudgeBox: boolean; probeLine: boolean; onControl: boolean }): "field" | "walk" | "nudge" | "probe" | "page" {
  if (o.field) return "field";
  if (o.walking) return "walk";
  if (o.inNudgeBox) return "nudge";
  return o.probeLine && !o.onControl ? "probe" : "page";
}

/** The window and nudge of Key `index` as the entry says them; the default table's window and 0, 0 where an older Service's entry has neither. */
export function keyPixels(e: KeyEntry, index: number): { window: Rect; nudge: Nudge } {
  const key = e.keys[index] as Partial<KeyEntry["keys"][number]> | undefined;
  return { window: key?.window ? { ...key.window } : keyWindow(index), nudge: key?.nudge ? { ...key.nudge } : { x: 0, y: 0 } };
}

// ---------- the Module's table of Key windows ----------

/** The tables read from entries, by their numbers, so the same numbers are the same table and what is made from one is made once. */
const tables = new Map<string, WindowTable>();

/**
 * A Key module's table of Key windows in force as its entry says it, and whether it is the Module's own. The default table,
 * not its own, where an older Service's entry says none (or says what is no table).
 */
export function windowsOf(e: KeyEntry): { table: WindowTable; custom: boolean } {
  const w = (e as Partial<KeyEntry>).windows;
  const table = w ? windowTable(w.columns, w.rows) : undefined;
  if (!w || table === undefined || typeof table === "string") return { table: DEFAULT_WINDOWS, custom: false };
  if (sameWindows(table, DEFAULT_WINDOWS)) return { table: DEFAULT_WINDOWS, custom: w.custom === true };
  const key = JSON.stringify(table);
  let kept = tables.get(key);
  if (!kept) tables.set(key, (kept = table));
  return { table: kept, custom: w.custom === true };
}

/** The Pixel view's line saying which table is in force. */
export const windowsWords = (custom: boolean): string => (custom ? "Windows: your own" : "Windows: default");
/** The button at the end of the walk, and the one beside "Windows: your own". */
export const USE_WINDOWS = "Use these windows", BACK_TO_DEFAULT = "Back to default";

/** The write that sets a Key module's table of Key windows; with null, the one that puts the default back. */
export function windowsWrite(module: ModuleName, table: WindowTable | null): WindowsWrite {
  return { type: "windows", module, columns: table ? table.columns.map(([first, last]) => [first, last] as const) : null, rows: table ? table.rows.map(([first, last]) => [first, last] as const) : null };
}

/**
 * A rectangle of the canvas as it lies on a canvas drawn with that turn (clockwise): the right way up the canvas is 480
 * across and 272 down; turned a quarter either way it is 272 across and 480 down. Turned a quarter clockwise, the canvas's
 * left edge is at the top, so Key 0 is at the top right, as its Module's Controls are laid out (board.ts, controlCells).
 */
export function turnedRect(r: Rect, turn: Turn): Rect {
  switch (turn) {
    case 0: return { ...r };
    case 90: return { x: H - (r.y + r.height), y: r.x, width: r.height, height: r.width };
    case 180: return { x: W - (r.x + r.width), y: H - (r.y + r.height), width: r.width, height: r.height };
    case 270: return { x: r.y, y: W - (r.x + r.width), width: r.height, height: r.width };
  }
}

// ---------- the Pixel view ----------

/** The Pixel view's scale: 2 where 960 px fit in `width`, else 1. */
export function pixelScale(width: number): 1 | 2 {
  return width >= W * 2 ? 2 : 1;
}

/** Keys as a list: `Key 7`, `Keys 2, 7, 12`, and a run of more than two that follow one another as `Keys 5 to 9`. */
function keysWords(keys: number[]): string {
  if (keys.length === 1) return `Key ${keys[0]}`;
  const run = keys.length > 2 && keys.every((k, i) => i === 0 || k === keys[i - 1] + 1);
  return `Keys ${run ? `${keys[0]} to ${keys.at(-1)}` : keys.join(", ")}`;
}

// ---------- the void ----------

/** The inspector's box for a Key module's void, and the one line under it. */
export const VOID_LABEL = "Show void pixels";
export const VOID_HINT = "Off: pixels between the Keys are sent black so they cannot bleed into a Key's edge.";

/** A Key module's void as its entry says it; black where an older Service's entry says none. */
export function voidOf(e: KeyEntry): VoidLook {
  return (e.screen as Partial<KeyEntry["screen"]>).void === "shown" ? "shown" : "black";
}

/** The write the box makes: the void shown while it is ticked, black while it is not. */
export function voidWrite(module: ModuleName, show: boolean): ScreenWrite {
  return { type: "screen", module, void: show ? "shown" : "black" };
}

/** The Pixel view's hatch over the void: one colour, fainter while the void is shown so the pixels beneath can be seen. */
export const VOID_HATCH: Readonly<Record<VoidLook, string>> = { black: "rgba(184, 161, 255, .3)", shown: "rgba(184, 161, 255, .1)" };
export const voidHatch = (look: VoidLook): string => VOID_HATCH[look];

/** What the Pixel view says of canvas pixel (x, y), by the Module's table (the default, with none): `212, 140 · Key 7` or `90, 80 · void`. */
export function pixelWords(x: number, y: number, table?: WindowTable): string {
  const key = keyAt(x, y, table);
  return `${x}, ${y} · ${key === null ? "void" : `Key ${key}`}`;
}

// ---------- the Probe ----------

/** The Probe's one line: a whole column of the canvas (`at` is its x, 0 to 479) or a whole row (`at` is its y, 0 to 271). */
export interface Probe { axis: "column" | "row"; at: number }

/** How many lines there are each way: 480 columns, 272 rows. */
const LINES = PROBE_LINES;

/** The probe a Key module's entry says is set on it; none where an older Service's entry says nothing of one. */
export function probeOf(e: KeyEntry): ProbePicture | null {
  return (e.screen as Partial<KeyEntry["screen"]>).probe ?? null;
}

/** The line of a probe, when it is one: null for the ruler picture and for no probe. */
export function lineOf(p: ProbePicture | null): Probe | null {
  return p && p.show !== "ruler" ? { axis: p.show, at: p.at } : null;
}

/** A line as a `probe` write and its echo say it. */
export function pictureOf(line: Probe): ProbePicture {
  return { show: line.axis, at: line.at };
}

/** Where each line starts when the Probe is first turned on: in the middle of Key 0's window by the Module's table (the default, with none), so it is seen at once. */
export function probeStart(table?: WindowTable): Record<Probe["axis"], number> {
  const w = keyWindows(table)[0];
  return { column: w.x + Math.floor((w.width - 1) / 2), row: w.y + Math.floor((w.height - 1) / 2) };
}
/** probeStart of the default table. */
export const PROBE_START: Readonly<Record<Probe["axis"], number>> = probeStart();

/**
 * The line after one press of an arrow key: one pixel, ten with Shift, held at the canvas's edges. Left and right move a
 * column and up and down move a row, in canvas pixels (the Pixel view is drawn the right way up); null for an arrow across
 * the line's own way, which is not its key.
 */
export function probeStep(p: Probe, arrow: Arrow, shift: boolean): Probe | null {
  const [dx, dy] = POINTS[arrow];
  const d = p.axis === "column" ? dx : dy;
  if (d === 0) return null;
  return { axis: p.axis, at: Math.min(LINES[p.axis] - 1, Math.max(0, p.at + d * (shift ? 10 : 1))) };
}

/** The Keys whose windows, by the Module's table (the default, with none), the line runs through, in order: three for a column, five for a row, none when it lies in the void. */
export function probeKeys(p: Probe, table?: WindowTable): number[] {
  const keys = new Set<number>();
  for (let i = 0; i < (p.axis === "column" ? H : W); i++) {
    const key = p.axis === "column" ? keyAt(p.at, i, table) : keyAt(i, p.at, table);
    if (key !== null) keys.add(key);
  }
  return [...keys].sort((a, b) => a - b);
}

/** What the Pixel view says of the line: `column 212 · Keys 2, 7, 12`, `row 100 · Keys 5 to 9`, `column 90 · void`. */
export function probeWords(p: Probe, table?: WindowTable): string {
  const keys = probeKeys(p, table);
  return `${p.axis} ${p.at} · ${keys.length === 0 ? "void" : keysWords(keys)}`;
}

// ---------- Map the windows: a walk of 16 steps, one edge of the Key windows each ----------

const KEYS = 15;
const BANDS: Record<Probe["axis"], number> = { column: KEY_COLUMNS, row: KEYS / KEY_COLUMNS };
/** The lines a table gives a column of Keys (`band` 0 to 4, from the left) or a row of Keys (0 to 2, from the top): from, and to (the last one in). */
function bandLines(table: WindowTable, axis: Probe["axis"], band: number): readonly [number, number] {
  return axis === "column" ? table.columns[band] : table.rows[band];
}
/** The Keys of a band: a column of Keys (0, 5, 10) or a row of them (5 to 9). */
function bandKeys(axis: Probe["axis"], band: number): number[] {
  return Array.from({ length: KEYS }, (_, i) => i).filter((i) => (axis === "column" ? i % KEY_COLUMNS : Math.floor(i / KEY_COLUMNS)) === band);
}

/**
 * One step of the walk: one edge of one column of Keys or one row of Keys. A line across the whole canvas is seen through
 * every Key it crosses at once, so an edge is of a column or a row of Keys, which is also how the table of windows is written
 * (places.ts). `edge`: "first" is the left edge of a column of Keys or the top edge of a row, "last" the right or the bottom.
 */
export interface WalkStep {
  axis: Probe["axis"]; band: number; edge: "first" | "last";
  /** The Keys the edge is of: they are outlined while the step is on. */
  keys: number[];
  /** Where the line is put when the step begins: WALK_OUT pixels outside the edge the Module's table in force holds, in the void; on the canvas's own border line for an edge that lies there. */
  start: number;
  /** The one arrow the words name: it moves the line from `start` towards the Keys. Its opposite steps back. */
  arrow: Arrow;
  /** The edge the table holds is the canvas's border, so the line starts on it and may be seen at once. */
  atBorder: boolean;
  /** What is being marked: `Left edge of the second column of Keys (Keys 1, 6, 11)`. */
  what: string;
  /**
   * What to do first when the line can be seen as the step begins (the table in force is tighter than what the person sees,
   * or its start lies in the window beside): the other arrow moves it outward until it is gone, and the step goes on as
   * `action` says. Where the line starts on the canvas's own edge and can go no further out, Enter: that is the edge. Empty
   * where the table's edge is the canvas's border, whose `action` says it.
   */
  first: string;
  /** The one action asked of the person. */
  action: string;
}

/** How far outside the table's edge a step's line starts, and how far Shift moves it. */
export const WALK_OUT = 8, WALK_SHIFT = 5;

const ORDINALS = ["first", "second", "third", "fourth", "fifth"];
const ARROW_SIGNS: Record<Arrow, string> = { left: "←", right: "→", up: "↑", down: "↓" };
const OPPOSITE: Record<Arrow, Arrow> = { left: "right", right: "left", up: "down", down: "up" };

function walkStep(table: WindowTable, axis: Probe["axis"], band: number, edge: WalkStep["edge"]): WalkStep {
  const [from, to] = bandLines(table, axis, band), last = LINES[axis] - 1, keys = bandKeys(axis, band);
  const start = edge === "first" ? Math.max(0, from - WALK_OUT) : Math.min(last, to + WALK_OUT);
  const arrow: Arrow = axis === "column" ? (edge === "first" ? "right" : "left") : edge === "first" ? "down" : "up";
  const atBorder = edge === "first" ? from === 0 : to === last;
  const side = axis === "column" ? (edge === "first" ? "Left" : "Right") : edge === "first" ? "Top" : "Bottom";
  const sign = ARROW_SIGNS[arrow], outward = ARROW_SIGNS[OPPOSITE[arrow]];
  const atCanvasEdge = start === (edge === "first" ? 0 : last);
  return {
    axis, band, edge, keys, start, arrow, atBorder,
    first: atBorder ? ""
      : atCanvasEdge ? "If you can already see the line through these Keys, press Enter: it is at the edge of the Screen."
      : `If you can already see the line through these Keys, first press ${outward} until it is gone.`,
    what: `${side} edge of the ${ORDINALS[band]} ${axis} of Keys (${keysWords(keys)})`,
    action: atBorder
      ? `If you can clearly see the line now, press Enter; otherwise press ${sign} until you can.`
      : `Press ${sign} until the line is clearly visible through these Keys, without looking from an extreme angle. Stop at the first line you can clearly see. Then press Enter.`,
  };
}

const walks = new WeakMap<WindowTable, readonly Readonly<WalkStep>[]>();
/**
 * The walk on a Key module whose table in force is `table` (the default, with none): for each of the 5 columns of Keys its
 * left edge then its right, then for each of the 3 rows of Keys its top edge then its bottom. 16 steps, the same edges in the
 * same order whatever the table; where each step's line starts, and whether that is the canvas's border, is the table's.
 */
export function walkSteps(table: WindowTable = DEFAULT_WINDOWS): readonly Readonly<WalkStep>[] {
  let steps = walks.get(table);
  if (!steps) {
    steps = (["column", "row"] as const).flatMap((axis) =>
      Array.from({ length: BANDS[axis] }, (_, band) => band).flatMap((band) => (["first", "last"] as const).map((edge) => walkStep(table, axis, band, edge))));
    walks.set(table, steps);
  }
  return steps;
}
/** The walk by the default table: its 16 edges, their order, Keys and words are every walk's. */
export const WALK: readonly Readonly<WalkStep>[] = walkSteps();

/**
 * The line of a step after one press of an arrow key: one pixel, WALK_SHIFT with Shift, held at the canvas's edges. Only the
 * two arrows along the step's axis move it (so an overshoot is stepped back); null for the other two, which do nothing.
 */
export function walkMove(step: WalkStep, at: number, arrow: Arrow, shift: boolean): number | null {
  const [dx, dy] = POINTS[arrow];
  const d = step.axis === "column" ? dx : dy;
  if (d === 0) return null;
  return Math.min(LINES[step.axis] - 1, Math.max(0, at + d * (shift ? WALK_SHIFT : 1)));
}

/** What a walk has recorded: for each step of WALK, the line recorded as that edge, or null for one not recorded. */
export type WalkResult = (number | null)[];

/** A walk with nothing recorded. */
export const emptyWalk = (): WalkResult => WALK.map(() => null);

/** The result with the line `at` recorded as the edge of step `index`. */
export function walkRecorded(result: readonly (number | null)[], index: number, at: number): WalkResult {
  return WALK.map((_, i) => (i === index ? at : result[i] ?? null));
}

/** Whether anything is recorded. */
export const walkAny = (result: readonly (number | null)[]): boolean => result.some((v) => v !== null);

/** For each column of Keys, then each row of Keys: its name, its Keys, and the edges recorded for it. */
export function walkTable(result: readonly (number | null)[]): { axis: Probe["axis"]; band: number; name: string; from: number | null; to: number | null }[] {
  return WALK.flatMap((s, i) => (s.edge === "first"
    ? [{ axis: s.axis, band: s.band, name: `${s.axis === "column" ? "Column" : "Row"} ${s.band + 1} (${keysWords(s.keys)})`, from: result[i] ?? null, to: result[i + 1] ?? null }]
    : []));
}

/** One row of the table as it is shown: `2 – 78`, `2 – ?`. */
export const walkSpan = (from: number | null, to: number | null): string => `${from ?? "?"} – ${to ?? "?"}`;

/** The edges recorded, as lines of the canvas, for drawing them on the Pixel view. */
export function walkLines(result: readonly (number | null)[]): Probe[] {
  return WALK.flatMap((s, i) => (typeof result[i] === "number" ? [{ axis: s.axis, at: result[i]! }] : []));
}

/**
 * The result as text to paste into a message: one line for the columns of Keys and one for the rows, first to last, with `?`
 * for an edge not recorded.
 */
export function walkText(result: readonly (number | null)[]): string {
  const spans = (axis: Probe["axis"]) => walkTable(result).filter((r) => r.axis === axis).map((r) => `${r.from ?? "?"}-${r.to ?? "?"}`).join(", ");
  return [
    "Key windows as mapped (clearly visible, no extreme angle), Key Screen pixels, first to last:",
    `Columns: ${spans("column")}`,
    `Rows: ${spans("row")}`,
  ].join("\n");
}

/**
 * The walk's result as a table of Key windows, to be set with Use these windows: the columns and rows first to last. Or
 * `why`, the line saying why it cannot be one: an edge is not recorded (the first such, and how many more), or the table
 * breaks a rule the Service keeps (tableProblem's sentence).
 */
export function walkWindows(result: readonly (number | null)[]): { table: WindowTable } | { why: string } {
  const missing = WALK.filter((_, i) => typeof result[i] !== "number");
  if (missing.length > 0) {
    const what = missing[0].what;
    return { why: `Not recorded yet: ${what[0].toLowerCase()}${what.slice(1)}${missing.length > 1 ? `, and ${missing.length - 1} more` : ""}.` };
  }
  const spans = (axis: Probe["axis"]) => walkTable(result).filter((r) => r.axis === axis).map((r) => [r.from, r.to]);
  const table = windowTable(spans("column"), spans("row"));
  return typeof table === "string" ? { why: `Not usable: ${table}.` } : { table: sameWindows(table, DEFAULT_WINDOWS) ? DEFAULT_WINDOWS : table };
}

/** The result the page stored as text (see the Pixel view, main.ts): what is not a list of 16 is nothing recorded, and an entry that is not a line of its step's axis is not recorded. */
export function parseWalk(text: string | null): WalkResult {
  let list: unknown;
  try { list = JSON.parse(text ?? "null"); } catch { return emptyWalk(); }
  if (!Array.isArray(list) || list.length !== WALK.length) return emptyWalk();
  return WALK.map((s, i) => {
    const v: unknown = list[i];
    return typeof v === "number" && Number.isInteger(v) && v >= 0 && v < LINES[s.axis] ? v : null;
  });
}

/** Where a browser keeps what Map the windows recorded on a Module, after the Module's serial number: `masterhub.bench.walk.<serial>`. */
export const WALK_KEPT = "masterhub.bench.walk.";

/** Whose walk: the Module under that name now, by the serial its entry says (null for a Module that reports none). */
export interface Walked { module: ModuleName; serial: string | null }

/**
 * What Map the windows recorded, kept as the table it can become is kept: by the Module's serial, not by its name, which a
 * swap or a forget and a rejoin gives to another Module. So a name on another Module is offered none of it, and the Module
 * walked has it under whatever name it has. A Module with no serial has nothing to keep a walk by: its walk is held for the
 * page only, under its name, until that name is said again (`renamed`), when it may be another Module's.
 */
export interface WalkKeeper {
  /** What was recorded on that Module; nothing recorded when there is none. */
  of(who: Walked): WalkResult;
  /** Keeps what was recorded on that Module, in the browser too where it has a serial; a result with nothing recorded removes it there. */
  keep(who: Walked, result: WalkResult): void;
  /** Whether that Module's walk ended on this page (at its last step or at Stop), and was not only read from the browser. */
  ended(who: Walked): boolean;
  /** That Module's walk ended on this page; with false, a new one begins. */
  end(who: Walked, ended?: boolean): void;
  /** A `module` message named that name (a swap, a forget, a Module joining or leaving): what is held under the name alone is dropped. */
  renamed(module: ModuleName): void;
}

/** A WalkKeeper over that storage (the browser's; undefined where the page is given none). Storage that throws is as none. */
export function walkKeeper(storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined): WalkKeeper {
  // By serial, and for a Module with none by its name; a serial and a name are told apart by the first character.
  const results = new Map<string, WalkResult>(), ended = new Set<string>();
  const id = (who: Walked) => (who.serial ? `s${who.serial}` : `n${who.module}`);
  return {
    of(who) {
      let result = results.get(id(who));
      if (!result) {
        result = emptyWalk();
        if (who.serial) try { result = parseWalk(storage?.getItem(WALK_KEPT + who.serial) ?? null); } catch { /* as none kept */ }
        results.set(id(who), result);
      }
      return result;
    },
    keep(who, result) {
      results.set(id(who), result);
      if (!who.serial) return;
      try {
        if (walkAny(result)) storage?.setItem(WALK_KEPT + who.serial, JSON.stringify(result));
        else storage?.removeItem(WALK_KEPT + who.serial);
      } catch { /* kept until the page is reloaded */ }
    },
    ended: (who) => ended.has(id(who)),
    end(who, is = true) { if (is) ended.add(id(who)); else ended.delete(id(who)); },
    renamed(module) { results.delete(`n${module}`); ended.delete(`n${module}`); },
  };
}

/** Sends one thing at a time, each only after the echo of the one before (see echoPaced). */
export interface EchoPaced<T> {
  /** The newest value: sent now when nothing is out, else kept until the echo comes, in place of any value kept before. */
  offer(value: T): void;
  /** The echo of the value that is out has come (or its refusal): the value kept, if any, is sent. */
  echoed(): void;
  /** Nothing sent will be echoed (a new connection): what is out and what is kept are forgotten. */
  drop(): void;
  /** A value is out and not yet echoed. */
  readonly busy: boolean;
  /** Resolves once nothing is out and nothing is kept: at once when that is so now. */
  idle(): Promise<void>;
}

/**
 * The pace the Probe's writes go out at: never faster than their echoes come back. A value offered while one is out waits,
 * and only the newest waits, so a held arrow key ends where the person stopped and never queues a picture for every step.
 * A `send` that throws (the link is down) is not waited for and is not passed on.
 */
export function echoPaced<T>(send: (value: T) => void): EchoPaced<T> {
  let out = false, kept: { value: T } | undefined, waiters: (() => void)[] = [];
  const settle = () => {
    if (out || kept) return;
    for (const w of waiters.splice(0)) w();
  };
  const go = (value: T) => {
    try { send(value); out = true; } catch { out = false; }
  };
  return {
    offer(value) {
      if (out) kept = { value };
      else go(value);
      settle();
    },
    echoed() {
      if (!out) return;
      out = false;
      const next = kept;
      kept = undefined;
      if (next) go(next.value);
      settle();
    },
    drop() {
      out = false;
      kept = undefined;
      settle();
    },
    get busy() { return out; },
    idle() {
      return out || kept ? new Promise((resolve) => { waiters.push(resolve); }) : Promise.resolve();
    },
  };
}
