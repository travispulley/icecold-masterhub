// Where a Module lies on its Base: the table of the 27 pads, and the rule from a pad and a kind to cells and a turn. The frame
// is hardware.md's: the Base held so its VERTICAL mark reads the right way up, columns 0 to 3 from the left, rows 0 to 5 from
// the top.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BASE_PAD, FOOTPRINT, lieOf, overlap, PADS, type Cells, type Edge } from "../src/lie";
import type { Kind } from "../src/messages";

const MODULE_KINDS = ["key", "fader", "knob", "dial"] as const;
const cells = (column: number, row: number, columns: number, rows: number): Cells => ({ column, row, columns, rows });
/** The cells of a Module known to lie somewhere. */
const at = (kind: Kind, pad: string): Cells => lieOf(kind, pad)!.cells;

test("the table holds every pad of a Base but its controller's: 27, each in a cell of the face, no two in one place", () => {
  const pads = Object.keys(PADS);
  expect(pads).toHaveLength(27);
  expect(BASE_PAD).toBe("1.4.4");
  expect(pads).not.toContain(BASE_PAD);
  // In the table's order: the four hubs below port 1, then ports 2, 3 and 4.
  expect(pads).toEqual([
    "1.1.1", "1.1.2", "1.1.3", "1.1.4", "1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.3.1", "1.3.2", "1.3.3", "1.3.4", "1.4.1", "1.4.2", "1.4.3",
    "2.1", "2.2", "2.3", "2.4", "3.1", "3.2", "3.3", "3.4", "4.1", "4.2", "4.3", "4.4",
  ]);
  expect(new Set(Object.values(PADS).map((p) => `${p.column}, ${p.row}, ${p.edge}`)).size).toBe(27);
  for (const p of Object.values(PADS)) {
    expect(p.column).toBeGreaterThanOrEqual(0);
    expect(p.column).toBeLessThanOrEqual(3);
    expect(p.row).toBeGreaterThanOrEqual(0);
    expect(p.row).toBeLessThanOrEqual(5);
    expect(["top", "bottom", "right"]).toContain(p.edge);
  }
});

test("the table is the one in hardware.md, entry for entry, so the two cannot drift", () => {
  const doc = readFileSync(join(import.meta.dir, "../../docs/hardware.md"), "utf8");
  const written: Record<string, { column: number; row: number; edge: Edge }> = {};
  let controller: string | undefined;
  for (const line of doc.split("\n")) {
    const row = /^\| `([0-9.]+)` \|(.+)\|\s*$/.exec(line); // | `1.1` | 1, 2, right | 3, 1, right | 3, 1, bottom | 3, 2, top |
    if (!row) continue;
    row[2].split("|").forEach((entry, i) => {
      const pad = `${row[1]}.${i + 1}`;
      const m = /^\s*(\d+), (\d+), (top|bottom|right)\s*$/.exec(entry);
      if (m) written[pad] = { column: Number(m[1]), row: Number(m[2]), edge: m[3] as Edge };
      else if (entry.trim() === "the controller") controller = pad;
      else throw new Error(`hardware.md: cannot read the entry for pad ${pad}: ${entry}`);
    });
  }
  expect(Object.keys(written)).toHaveLength(27);
  expect(controller).toBe(BASE_PAD);
  expect({ ...PADS }).toEqual(written);
});

test("each kind's footprint the right way up, in columns and rows", () => {
  expect(FOOTPRINT).toEqual({ base: [4, 6], key: [4, 3], fader: [4, 2], knob: [2, 2], dial: [2, 2], roller: [4, 1] });
});

test("the device as it is now: the Key module hangs two columns over the left, and the Knob module is turned half a turn", () => {
  expect(lieOf("key", "3.1")).toEqual({ cells: { column: -2, row: 1, columns: 4, rows: 3 }, turn: 0 });
  expect(lieOf("dial", "1.1.3")).toEqual({ cells: cells(2, 0, 2, 2), turn: 0 });
  expect(lieOf("knob", "2.1")).toEqual({ cells: cells(2, 2, 2, 2), turn: 180 });
  expect(lieOf("fader", "1.2.2")).toEqual({ cells: cells(0, 4, 4, 2), turn: 0 });
});

test("the first arrangement seen on the device: the Key module hangs one row over the top", () => {
  expect(lieOf("key", "1.1.3")).toEqual({ cells: cells(0, -1, 4, 3), turn: 0 });
  expect(lieOf("dial", "3.1")).toEqual({ cells: cells(0, 2, 2, 2), turn: 0 });
  expect(lieOf("knob", "4.2")).toEqual({ cells: cells(2, 2, 2, 2), turn: 0 });
  expect(lieOf("fader", "1.2.2")).toEqual({ cells: cells(0, 4, 4, 2), turn: 0 });
});

test("a pad by a right edge holds a Module turned 270: it covers rows by columns, and its top right cell is the pad's", () => {
  expect(lieOf("key", "2.3")).toEqual({ cells: { column: 1, row: 2, columns: 3, rows: 4 }, turn: 270 });
  expect(lieOf("dial", "1.2.4")).toEqual({ cells: cells(0, 4, 2, 2), turn: 270 });
  expect(lieOf("fader", "1.1.1")).toEqual({ cells: cells(0, 2, 2, 4), turn: 270 });
});

test("a pad by a top edge holds a Module turned 180, its top left cell the pad's", () => {
  expect(lieOf("key", "1.4.1")).toEqual({ cells: cells(0, 0, 4, 3), turn: 180 });
  expect(lieOf("fader", "3.3")).toEqual({ cells: cells(0, 2, 4, 2), turn: 180 });
});

test("a Base covers the whole face, and lies only on its controller's port", () => {
  expect(lieOf("base", "1.4.4")).toEqual({ cells: cells(0, 0, 4, 6), turn: 0 });
  expect(lieOf("base", "1.1.1")).toBeNull();
  expect(lieOf("base", null)).toBeNull();
  expect(lieOf("base", "4.4.4")).toBeNull();
});

test("a pad the table does not hold gives no cells and no turn, and nothing throws", () => {
  // A Base wired differently, a Module on no Base, the controller's own port, and names every object has.
  for (const pad of [null, "2.1.1", "5.1", "", "1.4.4", "1", "1.1", "1.1.5", "1.1.3.1", " 3.1", "toString", "constructor", "__proto__"]) {
    for (const kind of MODULE_KINDS) expect(lieOf(kind, pad)).toBeNull();
  }
});

test("every pad holds every kind of Module but the Roller module, over the pad's own cell, in the turn its edge gives", () => {
  const turnOf = { bottom: 0, top: 180, right: 270 } as const;
  for (const [pad, p] of Object.entries(PADS)) {
    for (const kind of MODULE_KINDS) {
      const lie = lieOf(kind, pad);
      expect(lie).not.toBeNull();
      const c = lie!.cells, [w, h] = FOOTPRINT[kind];
      expect(lie!.turn).toBe(turnOf[p.edge]);
      expect([c.columns, c.rows]).toEqual(p.edge === "right" ? [h, w] : [w, h]);
      expect(p.column).toBeGreaterThanOrEqual(c.column);
      expect(p.column).toBeLessThan(c.column + c.columns);
      expect(p.row).toBeGreaterThanOrEqual(c.row);
      expect(p.row).toBeLessThan(c.row + c.rows);
    }
  }
});

test("a Roller module on a right-edge pad lies across, right way up", () => {
  expect(lieOf("roller", "1.4.3")).toEqual({ cells: { column: -2, row: 0, columns: 4, rows: 1 }, turn: 0 });
});

test("on a bottom-edge pad it stands with its contacts at the bottom, a quarter turn", () => {
  expect(PADS["1.1.3"]).toEqual({ column: 3, row: 1, edge: "bottom" });
  expect(lieOf("roller", "1.1.3")).toEqual({ cells: { column: 3, row: -2, columns: 1, rows: 4 }, turn: 90 });
});

test("on a top-edge pad it stands with its contacts at the top", () => {
  expect(PADS["1.4.1"]).toEqual({ column: 0, row: 0, edge: "top" });
  expect(lieOf("roller", "1.4.1")).toEqual({ cells: { column: 0, row: 0, columns: 1, rows: 4 }, turn: 270 });
});

test("every pad holds a Roller module by the rule", () => {
  const turnOf = { bottom: 90, top: 270, right: 0 } as const;
  for (const [pad, p] of Object.entries(PADS)) {
    const lie = lieOf("roller", pad);
    expect(lie).not.toBeNull();
    const c = lie!.cells;
    expect(lie!.turn).toBe(turnOf[p.edge]);
    // four cells in a line: across when it lies right way up, standing otherwise
    expect([c.columns, c.rows]).toEqual(p.edge === "right" ? [4, 1] : [1, 4]);
    expect(p.column).toBeGreaterThanOrEqual(c.column);
    expect(p.column).toBeLessThan(c.column + c.columns);
    expect(p.row).toBeGreaterThanOrEqual(c.row);
    expect(p.row).toBeLessThan(c.row + c.rows);
    // the pad's cell is the end cell its contacts are under: the right end across, the bottom or the top end standing
    if (p.edge === "right") expect(p.column).toBe(c.column + 3);
    else if (p.edge === "bottom") expect(p.row).toBe(c.row + 3);
    else expect(p.row).toBe(c.row);
  }
});

test("an unknown pad gives null for a Roller module", () => {
  for (const pad of ["2.1.1", "5.1", "", null, "1.4.4", "constructor"]) expect(lieOf("roller", pad)).toBeNull();
});

test("lieOf gives a new object each time: changing one answer changes no other", () => {
  const first = lieOf("key", "3.1")!;
  first.cells.column = 99;
  expect(lieOf("key", "3.1")!.cells.column).toBe(-2);
  const base = lieOf("base", BASE_PAD)!;
  base.cells.rows = 99;
  expect(lieOf("base", BASE_PAD)!.cells.rows).toBe(6);
});

test("overlap: the Modules of each arrangement seen overlap in no pair; two on one cell do", () => {
  const now: Cells[] = [at("key", "3.1"), at("dial", "1.1.3"), at("knob", "2.1"), at("fader", "1.2.2")];
  const first: Cells[] = [at("key", "1.1.3"), at("dial", "3.1"), at("knob", "4.2"), at("fader", "1.2.2")];
  for (const arrangement of [now, first]) {
    for (let i = 0; i < arrangement.length; i++) {
      for (let j = i + 1; j < arrangement.length; j++) {
        expect(overlap(arrangement[i], arrangement[j])).toBe(false);
        expect(overlap(arrangement[j], arrangement[i])).toBe(false);
      }
    }
  }
  expect(overlap(at("key", "3.1"), at("dial", "3.4"))).toBe(true);
  expect(overlap(at("dial", "3.4"), at("key", "3.1"))).toBe(true);
  expect(overlap(cells(0, 0, 2, 2), cells(0, 0, 2, 2))).toBe(true);
  expect(overlap(cells(0, 0, 2, 2), cells(1, 1, 2, 2))).toBe(true); // one cell in common
  expect(overlap(cells(0, 0, 2, 2), cells(2, 0, 2, 2))).toBe(false); // side by side
  expect(overlap(cells(0, 0, 2, 2), cells(0, 2, 2, 2))).toBe(false); // one above the other
  expect(overlap(cells(-2, 1, 4, 3), cells(0, 0, 4, 6))).toBe(true); // a Module that hangs over is still over its Base
});
