// The Bench's board: one MasterHub drawn as it lies, each Module over the cells the Service says it covers and turned as it is,
// worked out without a browser (bench/board.ts). The entries are made here by hand, their cells and turns as the Service gives
// them (lie.ts), in the two arrangements seen on the device and in every way the table of pads can fail to fit a Base, which
// is when the page draws the MasterHub kind by kind as it always has.
import { expect, test } from "bun:test";
import { boardOf, controlCells, turnWords, upFraction, type Board } from "../bench/board";
import { sections } from "../bench/desk";
import { lieOf, type Turn } from "../src/lie";
import type { Kind, ModuleEntry } from "../src/messages";
import type { ModuleName } from "../src/modules";

type Modules = Record<ModuleName, ModuleEntry>;

/** A Module's entry as the Service would give it on that pad of `hub`: its cells and turn from lieOf, none on no Base. */
function on(kind: Kind, pad: string | null, { present = true, hub = "base" }: { present?: boolean; hub?: ModuleName | null } = {}): ModuleEntry {
  const lie = hub === null ? null : lieOf(kind, pad);
  return { present, kind, hub, pad, cells: lie?.cells ?? null, turn: lie?.turn ?? null, serial: null } as ModuleEntry;
}

/** The device as it is now: the Key module two cells over the Base's left edge, the Knob module turned half a turn. */
const now = (): Modules => ({ base: on("base", "1.4.4"), key: on("key", "3.1"), dial: on("dial", "1.1.3"), knob: on("knob", "2.1"), fader: on("fader", "1.2.2") });
/** The device as it first was: the Key module one row over the Base's top edge, nothing turned. */
const first = (): Modules => ({ base: on("base", "1.4.4"), key: on("key", "1.1.3"), dial: on("dial", "3.1"), knob: on("knob", "4.2"), fader: on("fader", "1.2.2") });

/** The board of the one MasterHub of these Modules. */
const board = (modules: Modules, quarters = 0): Board | null => boardOf(modules, sections(modules)[0], quarters);
const piece = (b: Board | null, name: ModuleName) => b?.pieces.find((p) => p.name === name);

test("the device as it is now: a board 6 by 6, the Base's face two columns in, the Key module hanging over its left edge and the Knob module turned half a turn", () => {
  expect(board(now())).toEqual({
    base: "base", columns: 6, rows: 6, face: { column: 2, row: 0, columns: 4, rows: 6 },
    pieces: [ // in the section's order
      { name: "key", column: 0, row: 1, columns: 4, rows: 3, turn: 0, present: true },
      { name: "dial", column: 4, row: 0, columns: 2, rows: 2, turn: 0, present: true },
      { name: "knob", column: 4, row: 2, columns: 2, rows: 2, turn: 180, present: true },
      { name: "fader", column: 2, row: 4, columns: 4, rows: 2, turn: 0, present: true },
    ],
    under: [],
  });
});

test("the device as it first was: a board 4 by 7, the Base's face one row down, the Key module on the row above it", () => {
  const b = board(first());
  expect(b).toMatchObject({ columns: 4, rows: 7, face: { column: 0, row: 1, columns: 4, rows: 6 }, under: [] });
  expect(piece(b, "key")).toEqual({ name: "key", column: 0, row: 0, columns: 4, rows: 3, turn: 0, present: true });
  expect(piece(b, "dial")).toMatchObject({ column: 0, row: 3, turn: 0 });
  expect(piece(b, "knob")).toMatchObject({ column: 2, row: 3, turn: 0 });
  expect(piece(b, "fader")).toMatchObject({ column: 0, row: 5, columns: 4, rows: 2 });
});

test("the drawing turned a quarter turn clockwise: columns and rows swap, every piece turns with it, and four quarters are none", () => {
  const b = board(now(), 1);
  expect(b).toMatchObject({ columns: 6, rows: 6, face: { column: 0, row: 2, columns: 6, rows: 4 }, under: [] });
  expect(piece(b, "key")).toEqual({ name: "key", column: 2, row: 0, columns: 3, rows: 4, turn: 90, present: true }); // what hung over the left now hangs over the top
  expect(piece(b, "knob")).toMatchObject({ turn: 270 });
  expect(piece(b, "dial")).toMatchObject({ column: 4, row: 4, columns: 2, rows: 2, turn: 90 });
  expect(piece(b, "fader")).toMatchObject({ column: 0, row: 2, columns: 2, rows: 4, turn: 90 });
  expect(board(now(), 4)).toEqual(board(now(), 0));
  expect(board(now(), 5)).toEqual(b);
  // Half a turn: the Key module hangs over the right, and the Knob module, upside down on the Base, is drawn the right way up.
  const half = board(now(), 2);
  expect(half).toMatchObject({ columns: 6, rows: 6, face: { column: 0, row: 0, columns: 4, rows: 6 } });
  expect(piece(half, "key")).toMatchObject({ column: 2, row: 2, columns: 4, rows: 3, turn: 180 });
  expect(piece(half, "knob")).toMatchObject({ column: 0, row: 2, turn: 0 });
  // A board taller than it is wide is wider than it is tall when turned a quarter.
  expect(board(first(), 1)).toMatchObject({ columns: 7, rows: 4, face: { column: 0, row: 0, columns: 6, rows: 4 } });
  expect(piece(board(first(), 1), "key")).toMatchObject({ column: 4, row: 0, columns: 3, rows: 4, turn: 90 });
  // Anything but a whole number of quarters is no turn at all.
  for (const q of [0.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(board(now(), q)).toEqual(board(now(), 0));
  expect(board(now(), -1)).toEqual(board(now(), 3));
});

test("a MasterHub the table does not fit is drawn kind by kind: no Base, a Base with no cells, a Module plugged in with none, two that overlap", () => {
  const modules = now();
  expect(boardOf(modules, { hub: null, modules: ["key", "dial", "knob", "fader", "base"] }, 0)).toBeNull(); // on no Base the Service knows

  const wired = now();
  wired.base = { ...wired.base, cells: null, turn: null }; // a Base whose controller is not at 1.4.4
  expect(board(wired)).toBeNull();

  const unknown = now();
  unknown.dial = on("dial", "5.1"); // a pad the table does not hold
  expect(board(unknown)).toBeNull();

  const clash = now();
  clash.dial = on("dial", "3.4"); // its cells and the Key module's have a cell in common
  expect(board(clash)).toBeNull();

  // Cells that are on another Base, or on none, are no cells on this one.
  const elsewhere = now();
  elsewhere.knob = { ...elsewhere.knob, hub: null };
  expect(board(elsewhere)).toBeNull();
});

test("a page newer than its Service: an entry with no cells field at all is drawn kind by kind", () => {
  const old = now();
  for (const e of Object.values(old)) { delete (e as Partial<ModuleEntry>).cells; delete (e as Partial<ModuleEntry>).turn; }
  expect(board(old)).toBeNull();
  const one = now();
  delete (one.fader as Partial<ModuleEntry>).cells;
  expect(board(one)).toBeNull();
  const base = now();
  delete (base.base as Partial<ModuleEntry>).cells;
  expect(board(base)).toBeNull();
});

test("a Module that is not plugged in is drawn dimmed in its last cells, unless a plugged-in Module covers one of them; one with no cells goes under the board", () => {
  // Out, its cells free: still a piece, and the board still holds its overhang.
  const out = now();
  out.key = on("key", "3.1", { present: false });
  const b = board(out);
  expect(b).toMatchObject({ columns: 6, rows: 6, face: { column: 2 }, under: [] });
  expect(piece(b, "key")).toEqual({ name: "key", column: 0, row: 1, columns: 4, rows: 3, turn: 0, present: false });

  // Out, and the Dial module last seen where the Key module now lies: under the board, which is drawn all the same.
  const covered = now();
  covered.dial = on("dial", "3.4", { present: false });
  const c = board(covered);
  expect(c).not.toBeNull();
  expect(c!.under).toEqual(["dial"]);
  expect(piece(c, "dial")).toBeUndefined();

  // A kind name never seen: no cells, out, on the one MasterHub: under the board.
  const never = now();
  never.dial = { ...on("dial", null, { present: false, hub: null }) };
  const n = board(never);
  expect(n!.under).toEqual(["dial"]);
  expect(n!.pieces.map((p) => p.name)).toEqual(["key", "knob", "fader"]);

  // Two out whose last cells overlap, and no board drawn before: the first in the section's order is drawn, the other goes under.
  const both = now();
  both.key = on("key", "3.1", { present: false });
  both.dial = on("dial", "3.4", { present: false });
  const d = board(both);
  expect(piece(d, "key")).toMatchObject({ present: false });
  expect(d!.under).toEqual(["dial"]);
});

test("of two Modules out whose last cells overlap, the one already on the board stays there and the other stays under it", () => {
  // A Dial module added to a full MasterHub fits nowhere, takes the first free pad (1.1.1) and overlaps: kind by kind.
  const full = { ...first(), dial2: on("dial", "1.1.1") };
  expect(board(full)).toBeNull();
  // Pulled out, it goes under the board, which comes back: there was no board before it to keep.
  const out = { ...full, dial2: on("dial", "1.1.1", { present: false }) };
  const before = board(out);
  expect(before!.under).toEqual(["dial2"]);
  expect(piece(before, "dial")).toMatchObject({ present: true });
  // Now the Dial module on the board is pulled out too. dial2's pad sorts before dial's, but dial was on the board a moment
  // ago and stays there, dimmed, where the person just pressed it; dial2, never on the board, stays under it.
  const both = { ...out, dial: on("dial", "3.1", { present: false }) };
  const after = boardOf(both, sections(both)[0], 0, before);
  expect(piece(after, "dial")).toEqual({ ...piece(before, "dial")!, present: false });
  expect(after!.under).toEqual(["dial2"]);
  // Turned, the same: which Modules the last board held is what counts, not how it was drawn.
  expect(boardOf(both, sections(both)[0], 1, before)!.under).toEqual(["dial2"]);
  // With no board before it, or a board of another Base, the section's order decides, as before.
  expect(boardOf(both, sections(both)[0], 0)!.under).toEqual(["dial"]);
  expect(boardOf(both, sections(both)[0], 0, null)!.under).toEqual(["dial"]);
  expect(boardOf(both, sections(both)[0], 0, { ...before!, base: "base2" })!.under).toEqual(["dial"]);
  // And once dial2 is the one on the board, it is the one that stays.
  const swapped = boardOf(both, sections(both)[0], 0)!;
  expect(boardOf(both, sections(both)[0], 0, swapped)!.under).toEqual(["dial"]);
});

test("the Base is never a piece and never under the board, plugged in or not", () => {
  for (const modules of [now(), first(), { ...now(), base: on("base", "1.4.4", { present: false }) }]) {
    const b = board(modules)!;
    expect(b.base).toBe("base");
    expect(b.pieces.map((p) => p.name)).not.toContain("base");
    expect(b.under).not.toContain("base");
    expect(b.pieces).toHaveLength(4);
  }
});

test("two Key modules on one Base, the second on its side: one board, both drawn", () => {
  const modules: Modules = { base: on("base", "1.4.4"), key: on("key", "1.1.3"), key2: on("key", "1.1.1") };
  const b = boardOf(modules, sections(modules)[0], 0);
  expect(b).toMatchObject({ base: "base", columns: 5, rows: 7, face: { column: 1, row: 1, columns: 4, rows: 6 }, under: [] });
  expect(b!.pieces).toEqual([ // the section's order: Modules of one kind by pad
    { name: "key2", column: 0, row: 3, columns: 3, rows: 4, turn: 270, present: true },
    { name: "key", column: 1, row: 0, columns: 4, rows: 3, turn: 0, present: true },
  ]);
});

test("how far up a Control the point lies, 0 at its drawn bottom to 1 at its drawn top, whichever way it is drawn", () => {
  const tall = { left: 100, top: 50, right: 140, bottom: 250 };
  expect(upFraction(0, tall, 120, 50)).toBe(1);
  expect(upFraction(0, tall, 120, 250)).toBe(0);
  expect(upFraction(0, tall, 120, 150)).toBe(0.5);
  expect(upFraction(180, tall, 120, 50)).toBe(0);
  expect(upFraction(180, tall, 120, 250)).toBe(1);
  expect(upFraction(180, tall, 120, 100)).toBe(0.25);
  const wide = { left: 0, top: 0, right: 200, bottom: 40 };
  expect(upFraction(90, wide, 200, 20)).toBe(1); // turned a quarter clockwise, its top is to the right
  expect(upFraction(90, wide, 0, 20)).toBe(0);
  expect(upFraction(90, wide, 50, 20)).toBe(0.25);
  expect(upFraction(270, wide, 0, 20)).toBe(1);
  expect(upFraction(270, wide, 200, 20)).toBe(0);
  expect(upFraction(270, wide, 50, 20)).toBe(0.75);
  // Clamped: a drag that runs past either end holds there.
  expect(upFraction(0, tall, 120, 0)).toBe(1);
  expect(upFraction(0, tall, 120, 400)).toBe(0);
  expect(upFraction(90, wide, -30, 20)).toBe(0);
  expect(upFraction(270, wide, -30, 20)).toBe(1);
  expect(upFraction(0, { left: 0, top: 10, right: 0, bottom: 10 }, 0, 10)).toBe(0); // a box with no size: no number but 0
});

test("where each Control is drawn on a turned Module's tile: where it is on the device, turned with it", () => {
  // The right way up, as the device has them: Key 0 at the top left, row by row; Fader 0 the leftmost; Knob 2 above 0 and 1.
  expect(controlCells("key", 0, 0)).toEqual({ columns: 5, rows: 3, cells: { column: 0, row: 0, columns: 1, rows: 1 } });
  expect(controlCells("key", 7, 0)).toEqual({ columns: 5, rows: 3, cells: { column: 2, row: 1, columns: 1, rows: 1 } });
  expect(controlCells("fader", 3, 0)).toEqual({ columns: 5, rows: 1, cells: { column: 3, row: 0, columns: 1, rows: 1 } });
  expect(controlCells("knob", 2, 0)).toEqual({ columns: 2, rows: 2, cells: { column: 0, row: 0, columns: 2, rows: 1 } });
  expect(controlCells("knob", 0, 0).cells).toEqual({ column: 0, row: 1, columns: 1, rows: 1 });
  expect(controlCells("knob", 1, 0).cells).toEqual({ column: 1, row: 1, columns: 1, rows: 1 });

  // Half a turn: Key 0 at the bottom right and Key 14 at the top left; Knob 2 at the bottom centre, Knob 0 at the top right.
  expect(controlCells("key", 0, 180)).toEqual({ columns: 5, rows: 3, cells: { column: 4, row: 2, columns: 1, rows: 1 } });
  expect(controlCells("key", 14, 180).cells).toMatchObject({ column: 0, row: 0 });
  expect(controlCells("knob", 2, 180).cells).toEqual({ column: 0, row: 1, columns: 2, rows: 1 });
  expect(controlCells("knob", 0, 180).cells).toMatchObject({ column: 1, row: 0 });
  expect(controlCells("knob", 1, 180).cells).toMatchObject({ column: 0, row: 0 });
  expect(controlCells("fader", 0, 180).cells).toMatchObject({ column: 4, row: 0 });

  // A quarter clockwise: the Key module stands 3 Keys wide and 5 tall, Key 0 at the top right and Key 10 at the top left;
  // the Faders lie one above another, Fader 0 at the top; Knob 2 is at the right, Knob 0 at the top left.
  expect(controlCells("key", 0, 90)).toEqual({ columns: 3, rows: 5, cells: { column: 2, row: 0, columns: 1, rows: 1 } });
  expect(controlCells("key", 10, 90).cells).toMatchObject({ column: 0, row: 0 });
  expect(controlCells("key", 4, 90).cells).toMatchObject({ column: 2, row: 4 });
  expect(controlCells("fader", 0, 90)).toEqual({ columns: 1, rows: 5, cells: { column: 0, row: 0, columns: 1, rows: 1 } });
  expect(controlCells("fader", 4, 90).cells).toMatchObject({ column: 0, row: 4 });
  expect(controlCells("knob", 2, 90).cells).toEqual({ column: 1, row: 0, columns: 1, rows: 2 });
  expect(controlCells("knob", 0, 90).cells).toMatchObject({ column: 0, row: 0 });
  expect(controlCells("knob", 1, 90).cells).toMatchObject({ column: 0, row: 1 });

  // A quarter anticlockwise: Fader 0 at the bottom, Key 0 at the bottom left, Knob 2 at the left.
  expect(controlCells("fader", 0, 270)).toEqual({ columns: 1, rows: 5, cells: { column: 0, row: 4, columns: 1, rows: 1 } });
  expect(controlCells("key", 0, 270)).toEqual({ columns: 3, rows: 5, cells: { column: 0, row: 4, columns: 1, rows: 1 } });
  expect(controlCells("knob", 2, 270).cells).toEqual({ column: 0, row: 0, columns: 1, rows: 2 });

  // Every Control of a kind has cells of its own in every turn, inside the grid.
  for (const [kind, count] of [["key", 15], ["fader", 5], ["knob", 3]] as const) {
    for (const turn of [0, 90, 180, 270] as Turn[]) {
      const drawn = Array.from({ length: count }, (_, i) => controlCells(kind, i, turn));
      const seen = new Set(drawn.map((d) => `${d.cells.column},${d.cells.row}`));
      expect(seen.size).toBe(count);
      for (const d of drawn) {
        expect(d.cells.column).toBeGreaterThanOrEqual(0);
        expect(d.cells.row).toBeGreaterThanOrEqual(0);
        expect(d.cells.column + d.cells.columns).toBeLessThanOrEqual(d.columns);
        expect(d.cells.row + d.cells.rows).toBeLessThanOrEqual(d.rows);
      }
    }
  }
});

test("the words for a turn", () => {
  expect(([0, 90, 180, 270] as Turn[]).map(turnWords)).toEqual([
    "", "turned a quarter turn clockwise", "turned half a turn", "turned a quarter turn anticlockwise",
  ]);
});

/** The device as it is now, with the Roller module on 1.4.3 as it lies there: in the row above the Key module, hanging two cells over the Base's left edge. */
const withRoller = (pad = "1.4.3"): Modules => ({ ...now(), roller: { ...on("roller", pad), serial: "SERIAL-ROLLER" } as ModuleEntry });

test("a Roller module lies in its cells: 4 by 1 across the top of the device as it is now, none of the rest moves", () => {
  const b = board(withRoller());
  expect(b).toMatchObject({ columns: 6, rows: 6, face: { column: 2, row: 0, columns: 4, rows: 6 }, under: [] });
  expect(piece(b, "roller")).toEqual({ name: "roller", column: 0, row: 0, columns: 4, rows: 1, turn: 0, present: true });
  for (const name of ["key", "dial", "knob", "fader"] as const) expect(piece(b, name)).toEqual(piece(board(now()), name));
  expect(b!.pieces.map((p) => p.name)).toEqual(["key", "dial", "knob", "fader", "roller"]); // in the section's order
  // turned a quarter clockwise, it lies 1 by 4 down the right-hand edge, turned with the drawing
  expect(piece(board(withRoller(), 1), "roller")).toMatchObject({ columns: 1, rows: 4, turn: 90 });
});

test("the board lays a Roller module's two rollers along its length: roller 1 at the left and roller 0 at the right on the Module right way up, and they turn with it", () => {
  // The Module right way up, its contact end on the right: index 1 is the left roller, index 0 the right one (the device: see
  // docs/protocol.md). The Knob module's Controls are laid index 0 first from the left; a roller is not, so it is made so here.
  expect(controlCells("roller", 0, 0)).toEqual({ columns: 2, rows: 1, cells: { column: 1, row: 0, columns: 1, rows: 1 } });
  expect(controlCells("roller", 1, 0)).toEqual({ columns: 2, rows: 1, cells: { column: 0, row: 0, columns: 1, rows: 1 } });
  // Over the Module's 4 by 1 cells each is 2 by 1: the two Controls together fill the Module, side by side.
  // A quarter clockwise (1 by 4 cells): stacked, the left end now at the top, so roller 1 above roller 0.
  expect(controlCells("roller", 0, 90)).toEqual({ columns: 1, rows: 2, cells: { column: 0, row: 1, columns: 1, rows: 1 } });
  expect(controlCells("roller", 1, 90)).toEqual({ columns: 1, rows: 2, cells: { column: 0, row: 0, columns: 1, rows: 1 } });
  // Half a turn: the right end is at the left, so roller 0 is at the left.
  expect(controlCells("roller", 0, 180)).toEqual({ columns: 2, rows: 1, cells: { column: 0, row: 0, columns: 1, rows: 1 } });
  expect(controlCells("roller", 1, 180)).toEqual({ columns: 2, rows: 1, cells: { column: 1, row: 0, columns: 1, rows: 1 } });
  // A quarter anticlockwise: roller 0 above roller 1.
  expect(controlCells("roller", 0, 270)).toEqual({ columns: 1, rows: 2, cells: { column: 0, row: 0, columns: 1, rows: 1 } });
  expect(controlCells("roller", 1, 270)).toEqual({ columns: 1, rows: 2, cells: { column: 0, row: 1, columns: 1, rows: 1 } });
  // Each Control has a cell of its own in every turn, inside the grid.
  for (const turn of [0, 90, 180, 270] as Turn[]) {
    const drawn = [0, 1].map((i) => controlCells("roller", i, turn));
    expect(new Set(drawn.map((d) => `${d.cells.column},${d.cells.row}`)).size).toBe(2);
    for (const d of drawn) {
      expect(d.cells.column + d.cells.columns).toBeLessThanOrEqual(d.columns);
      expect(d.cells.row + d.cells.rows).toBeLessThanOrEqual(d.rows);
    }
  }
});

test("a Roller module that overlaps another makes the MasterHub fall back; one that is out does not, and goes under when its cells are taken", () => {
  // on 1.1.1 it lies over the Key module's rows 1 to 3 (cells -2 to 1, row 2)
  expect(board(withRoller("1.1.1"))).toBeNull();
  // out, it is dimmed in its last cells, unless a Module plugged in covers one of them
  const out = { ...withRoller(), roller: { ...withRoller().roller, present: false } } as Modules;
  expect(piece(board(out), "roller")).toMatchObject({ column: 0, row: 0, columns: 4, rows: 1, present: false });
  const taken = { ...withRoller("1.1.1"), roller: { ...withRoller("1.1.1").roller, present: false } } as Modules;
  expect(board(taken)).toMatchObject({ under: ["roller"] });
  expect(piece(board(taken), "roller")).toBeUndefined();
});

test("a MasterHub that never had a Roller module draws as it always did: the entry the Service lists for it is no piece and goes nowhere", () => {
  const never = { ...now(), roller: { ...on("roller", null, { present: false, hub: null }), serial: null } as ModuleEntry } as Modules;
  expect(sections(never)[0].modules).toEqual(["key", "dial", "knob", "fader", "base"]);
  expect(board(never)).toEqual(board(now()));
  // seen once and unplugged: drawn absent, in the cells it was last in
  const seen = { ...withRoller(), roller: { ...withRoller().roller, present: false } } as Modules;
  expect(sections(seen)[0].modules).toEqual(["key", "dial", "knob", "fader", "roller", "base"]);
  expect(piece(board(seen), "roller")).toMatchObject({ present: false });
});
