// Where a Module lies on its Base: the cells it covers and its turn, worked out from its pad and its kind. A Base's face is a
// grid of 4 cells by 6, and every pad is in one cell, by one edge of it; a Module's contacts are under one of its own cells,
// so the pad a Module is on says both where it lies and which way it is turned. The table and the rule are those of
// docs/hardware.md ("Where each pad is on the Base's face"), and a test holds this table to that one.
//
// The frame, the same for every Base: the Base held so that its VERTICAL mark reads the right way up, which puts the mark at
// the bottom right. Columns count 0 to 3 from the left, rows 0 to 5 from the top. A Module that hangs over an edge of the
// Base has cells outside those ranges (a column of -2, a row of 6).
//
// Nothing here is sent to a Module, and nothing here reads one: this is arithmetic on a pad's name.
import type { Kind } from "./messages";

/** How far a Module is turned from the right way up on its Base, clockwise, in degrees. */
export type Turn = 0 | 90 | 180 | 270;

/** The cells a Module covers as it lies: its top left cell, and how many columns and rows it covers from there. */
export interface Cells { column: number; row: number; columns: number; rows: number }

/** Where a Module lies on its Base: the cells it covers, and its turn. */
export interface Lie { cells: Cells; turn: Turn }

/** The edge of its cell a pad lies by. No pad lies by a left edge. */
export type Edge = "top" | "bottom" | "right";

/**
 * Every pad of a Base but its controller's: 27 entries, keyed by pad (`1.1.3`: the Module's USB port below the Base's top
 * hub), in the table's order: `1.1.1`, `1.1.2` … `1.4.3`, `2.1` … `4.4`. Each is the pad's column, its row, and the edge of
 * that cell it lies by. Five of them are seen on the one Base measured and the rest are reported by other projects
 * (hardware.md says which); a Base wired differently has pads this table does not hold, or holds wrongly.
 */
export const PADS: Readonly<Record<string, { column: number; row: number; edge: Edge }>> = Object.freeze({
  "1.1.1": { column: 1, row: 2, edge: "right" },
  "1.1.2": { column: 3, row: 1, edge: "right" },
  "1.1.3": { column: 3, row: 1, edge: "bottom" },
  "1.1.4": { column: 3, row: 2, edge: "top" },
  "1.2.1": { column: 3, row: 5, edge: "right" },
  "1.2.2": { column: 3, row: 5, edge: "bottom" },
  "1.2.3": { column: 1, row: 5, edge: "bottom" },
  "1.2.4": { column: 1, row: 4, edge: "right" },
  "1.3.1": { column: 2, row: 0, edge: "top" },
  "1.3.2": { column: 2, row: 0, edge: "right" },
  "1.3.3": { column: 3, row: 0, edge: "top" },
  "1.3.4": { column: 3, row: 0, edge: "right" },
  "1.4.1": { column: 0, row: 0, edge: "top" },
  "1.4.2": { column: 1, row: 0, edge: "top" },
  "1.4.3": { column: 1, row: 0, edge: "right" },
  "2.1": { column: 2, row: 2, edge: "top" },
  "2.2": { column: 2, row: 2, edge: "right" },
  "2.3": { column: 3, row: 2, edge: "right" },
  "2.4": { column: 3, row: 2, edge: "bottom" },
  "3.1": { column: 1, row: 3, edge: "bottom" },
  "3.2": { column: 1, row: 2, edge: "top" },
  "3.3": { column: 0, row: 2, edge: "top" },
  "3.4": { column: 1, row: 1, edge: "bottom" },
  "4.1": { column: 3, row: 4, edge: "bottom" },
  "4.2": { column: 3, row: 3, edge: "bottom" },
  "4.3": { column: 3, row: 3, edge: "right" },
  "4.4": { column: 3, row: 4, edge: "right" },
});

/** The port of a Base's own controller below the Base's top hub: no pad, and where a Base is said to lie. */
export const BASE_PAD = "1.4.4";

/** Columns and rows of each kind the right way up: what each Module states in its USB product name (`15xKey w/ IPS, 4x3`). */
export const FOOTPRINT: Readonly<Record<Kind, readonly [number, number]>> = Object.freeze({
  base: [4, 6], key: [4, 3], fader: [4, 2], knob: [2, 2], dial: [2, 2], roller: [4, 1],
});

/**
 * Where a Module of that kind on that pad lies; null for a pad the table does not hold (a Module on no Base the Service
 * knows, a Base wired differently). A Base lies only on BASE_PAD, and covers the whole face.
 *
 * The rule: the right way up, a Module's contacts are under its bottom right cell, by that cell's bottom edge. So
 * - a pad by a `bottom` edge holds it the right way up (turn 0), its bottom right cell the pad's;
 * - a pad by a `top` edge holds it upside down (turn 180), its top left cell the pad's;
 * - a pad by a `right` edge holds it turned 270: it covers rows by columns, and its top right cell is the pad's.
 * The Knob module is given the same rule as the others; that its contacts are under a corner cell is reported, and which
 * way up it then stands has not been checked on the device. The Roller module has a rule of its own (below).
 */
export function lieOf(kind: Kind, pad: string | null): Lie | null {
  const [w, h] = FOOTPRINT[kind];
  if (kind === "base") return pad === BASE_PAD ? { cells: { column: 0, row: 0, columns: w, rows: h }, turn: 0 } : null;
  // Object.hasOwn: a pad is read from a port path, and a name every object has (`constructor`) is no pad.
  if (pad === null || !Object.hasOwn(PADS, pad)) return null;
  const p = PADS[pad];
  // The Roller module's contacts are under an end cell, by the end edge (hardware.md), not under a corner cell by the bottom edge:
  // right way up (turn 0) it lies across, its right end cell the pad's. Seen on `1.4.3`, where it lies across row 0 and hangs two
  // cells over the Base's left edge (`column` -2); the rule gives every other pad, and none of those is seen. A pad by a bottom edge
  // holds it standing with its contacts at the bottom (turn 90), one by a top edge with its contacts at the top (turn 270).
  if (kind === "roller") {
    switch (p.edge) {
      case "right": return { cells: { column: p.column - (w - 1), row: p.row, columns: w, rows: h }, turn: 0 };
      case "bottom": return { cells: { column: p.column, row: p.row - (w - 1), columns: h, rows: w }, turn: 90 };
      case "top": return { cells: { column: p.column, row: p.row, columns: h, rows: w }, turn: 270 };
    }
  }
  switch (p.edge) {
    case "bottom": return { cells: { column: p.column - (w - 1), row: p.row - (h - 1), columns: w, rows: h }, turn: 0 };
    case "top": return { cells: { column: p.column, row: p.row, columns: w, rows: h }, turn: 180 };
    case "right": return { cells: { column: p.column - (h - 1), row: p.row, columns: h, rows: w }, turn: 270 };
  }
}

/** Whether two Modules' cells have a cell in common. */
export function overlap(a: Cells, b: Cells): boolean {
  return a.column < b.column + b.columns && b.column < a.column + a.columns && a.row < b.row + b.rows && b.row < a.row + a.rows;
}
