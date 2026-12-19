// The Bench's board: one MasterHub drawn as it lies on the desk, pure so it is tested without a browser. The Service says, for
// each Module on a Base, the cells it covers and its turn (lie.ts, from its pad and its kind); this works out from those where
// each Module's tile goes on a board of cells all one size, the Base's own 4 by 6 under them, and the whole turned as a person
// asked so it matches how the Base lies on their desk; and, for a Module drawn turned, where each of its Controls is drawn on
// its tile and which way a Fader drawn on its side or upside down is moved.
//
// A MasterHub is drawn as it lies only when the table of pads plainly fits its Base: the Base has cells, every Module on it
// that is plugged in has cells there, and no two of those overlap. Otherwise there is no board, and the page draws the
// MasterHub kind by kind as it always has (desk.ts): a table that does not fit must never give a wrong drawing with
// confidence. Nothing here changes anything in the Service.
import { overlap, type Cells, type Turn } from "../src/lie";
import type { ModuleEntry } from "../src/messages";
import type { ModuleName } from "../src/modules";
import type { Section } from "./desk";

type Modules = Record<ModuleName, ModuleEntry>;

/** One Module on the board: the cells it covers, counted from the board's top left, and its turn as drawn. */
export interface Piece { name: ModuleName; column: number; row: number; columns: number; rows: number; turn: Turn; present: boolean }

/** One MasterHub as it lies. `face`: where the Base's own 4 by 6 lies on the board. `under`: Modules drawn in a row below it. */
export interface Board { base: ModuleName; columns: number; rows: number; face: Cells; pieces: Piece[]; under: ModuleName[] }

/**
 * Where a Module lies on the Base `hub` as its entry says, or null: it lies nowhere the table knows (on no Base the Service
 * knows, on a pad the table does not hold), or its cells are on another Base, or its entry has no `cells` field at all,
 * which is what a Service older than the page sends.
 */
function lieOn(e: ModuleEntry | undefined, hub: ModuleName): { cells: Cells; turn: Turn } | null {
  if (e === undefined || e.hub !== hub) return null;
  const cells = e.cells ?? null, turn = e.turn ?? null;
  return cells === null || turn === null ? null : { cells, turn };
}

/** A rectangle of cells turned a quarter turn clockwise inside a box `height` rows tall: its left column becomes its top row. */
const quarter = (c: Cells, height: number): Cells => ({ column: height - (c.row + c.rows), row: c.column, columns: c.rows, rows: c.columns });

/**
 * The board of a section, the drawing turned `quarters` quarter turns clockwise (0 to 3; any whole number is taken round
 * the four, and anything else is no turn); null when it is drawn kind by kind: the section is on no Base the Service knows,
 * its Base has no cells, a Module on it that is plugged in has none, or two that are plugged in overlap.
 *
 * Every Module of the section but the Base is a piece over its cells or goes under the board. One that is not plugged in is
 * a piece in the cells it was last seen in, dimmed by the page, unless a Module that is plugged in covers one of them, or
 * one not plugged in that is placed before it does; then, as any Module with no cells, it goes under. Of those not plugged
 * in, the ones that were pieces on `previous` (the board the page last drew for this section) are placed first, so that of
 * two whose last cells overlap the one already on the board stays there: a Module a person has just pulled out never
 * leaves the board for one that was never on it. After those, and with no previous board, the section's order decides.
 * The Base is never a piece: it is under everything, and the board's `face`. Pieces and `under` keep the section's order.
 *
 * The board is the smallest that holds the Base's face and every piece, so it grows to hold a Module that hangs over an
 * edge. It is worked out in the Base's frame (hardware.md: the VERTICAL mark at the bottom right), turned, and then counted
 * from the board's top left; each piece's turn as drawn is its turn on the Base and the drawing's together.
 */
export function boardOf(modules: Modules, section: Section, quarters: number, previous?: Board | null): Board | null {
  const hub = section.hub;
  if (hub === null) return null;
  const base = lieOn(modules[hub], hub);
  if (base === null) return null;
  const names = section.modules.filter((n) => modules[n] !== undefined && modules[n].kind !== "base");
  const placed: { name: ModuleName; cells: Cells; turn: Turn; present: boolean }[] = [];
  for (const name of names) {
    if (!modules[name].present) continue;
    const lie = lieOn(modules[name], hub);
    if (lie === null || placed.some((p) => overlap(p.cells, lie.cells))) return null;
    placed.push({ name, ...lie, present: true });
  }
  // Those not plugged in: first the ones on the board drawn last (a board of another Base says nothing of this one), then the rest.
  const wasOn = new Set(previous?.base === hub ? previous.pieces.map((p) => p.name) : []);
  const out = names.filter((n) => !modules[n].present);
  const under: ModuleName[] = [];
  for (const name of [...out.filter((n) => wasOn.has(n)), ...out.filter((n) => !wasOn.has(n))]) {
    const lie = lieOn(modules[name], hub);
    if (lie === null || placed.some((p) => overlap(p.cells, lie.cells))) under.push(name);
    else placed.push({ name, ...lie, present: false });
  }
  placed.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
  under.sort((a, b) => names.indexOf(a) - names.indexOf(b));

  // In the Base's frame, the box round the face and every piece; then everything counted from its top left.
  const all = [base.cells, ...placed.map((p) => p.cells)];
  const left = Math.min(...all.map((c) => c.column)), top = Math.min(...all.map((c) => c.row));
  let columns = Math.max(...all.map((c) => c.column + c.columns)) - left, rows = Math.max(...all.map((c) => c.row + c.rows)) - top;
  const from = (c: Cells): Cells => ({ ...c, column: c.column - left, row: c.row - top });
  let face = from(base.cells);
  let pieces = placed.map((p) => ({ name: p.name, cells: from(p.cells), turn: p.turn, present: p.present }));

  const turns = Number.isInteger(quarters) ? ((quarters % 4) + 4) % 4 : 0;
  for (let i = 0; i < turns; i++) {
    face = quarter(face, rows);
    pieces = pieces.map((p) => ({ ...p, cells: quarter(p.cells, rows), turn: ((p.turn + 90) % 360) as Turn }));
    [columns, rows] = [rows, columns];
  }
  return { base: hub, columns, rows, face, pieces: pieces.map((p) => ({ name: p.name, ...p.cells, turn: p.turn, present: p.present })), under };
}

/**
 * How far up a Control drawn with that turn the point lies, 0 at its drawn bottom to 1 at its drawn top, within its box on
 * the page. A Fader's top is 100 whichever way it is drawn: turned a quarter clockwise its top is to the right, turned half
 * a turn it is at the bottom. Clamped to 0..1, so a drag that runs past an end holds there; a box with no size gives 0.
 */
export function upFraction(turn: Turn, box: { left: number; top: number; right: number; bottom: number }, x: number, y: number): number {
  const [at, bottom, up] =
    turn === 0 ? [y, box.bottom, box.top] : turn === 90 ? [x, box.left, box.right] : turn === 180 ? [y, box.top, box.bottom] : [x, box.right, box.left];
  return up === bottom ? 0 : Math.min(1, Math.max(0, (at - bottom) / (up - bottom)));
}

/**
 * The Controls of a kind the right way up, as the device has them (protocol.md): the grid they are laid out on, and the
 * cells of each in it by its index. Key 0 is at the top left and the Keys run row by row; Fader 0 is the leftmost; Knob 2
 * is above Knobs 0 and 1, between them. A Dial module's one Control stands in its middle whichever way it is turned. A Roller
 * module's two rollers lie along its length, 2 cells long each over its 4 by 1: roller 1 at the left and roller 0 at the right
 * (protocol.md: seen with the Module lying across and its contact end on the right, index 1 is the roller away from the contacts).
 * That is not the order of the Controls above, whose index 0 comes first from the left or the top, and is why it is spelt out.
 */
const CONTROLS: Record<"key" | "fader" | "knob" | "roller", { columns: number; rows: number; cells: (index: number) => Cells }> = {
  key: { columns: 5, rows: 3, cells: (i) => ({ column: i % 5, row: Math.floor(i / 5), columns: 1, rows: 1 }) },
  fader: { columns: 5, rows: 1, cells: (i) => ({ column: i, row: 0, columns: 1, rows: 1 }) },
  knob: { columns: 2, rows: 2, cells: (i) => (i === 2 ? { column: 0, row: 0, columns: 2, rows: 1 } : { column: i, row: 1, columns: 1, rows: 1 }) },
  roller: { columns: 2, rows: 1, cells: (i) => ({ column: 1 - i, row: 0, columns: 1, rows: 1 }) },
};

/**
 * Where Control `index` of a Module of that kind is drawn on its tile when the Module is drawn with that turn: the grid the
 * tile's Controls are drawn on, its columns and rows as drawn, and the Control's cells there. The Controls turn with the
 * Module, as they do on the device: turned half a turn, Key 0 is at the bottom right; turned a quarter, a Fader module's
 * Faders lie one above another and a Roller module's rollers lie one above the other, roller 1 at the top. What is written beside a Control is not turned (the page keeps every word upright).
 */
export function controlCells(kind: "key" | "fader" | "knob" | "roller", index: number, turn: Turn): { columns: number; rows: number; cells: Cells } {
  let { columns, rows } = CONTROLS[kind], cells = CONTROLS[kind].cells(index);
  for (let i = 0; i < turn / 90; i++) {
    cells = quarter(cells, rows);
    [columns, rows] = [rows, columns];
  }
  return { columns, rows, cells };
}

const TURN_WORDS: Record<Turn, string> ={ 0: "", 90: "turned a quarter turn clockwise", 180: "turned half a turn", 270: "turned a quarter turn anticlockwise" };

/** The words for a turn in the inspector: "", "turned a quarter turn clockwise", "turned half a turn", "turned a quarter turn anticlockwise". */
export function turnWords(turn: Turn): string {
  return TURN_WORDS[turn];
}
