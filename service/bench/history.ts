// The History panel's sums: the rows it lists and the one write a click on a row sends. Pure, so it is tested without a browser.
import type { UndoWrite } from "../src/messages";
import type { Mirror } from "./mirror";

/** The one `undo` or `redo` that reaches a row: how many steps, as the newest list the page holds counts them. */
export type Jump = { type: "undo" | "redo"; steps: number };

/** One row of the History panel: a state. `current`: the state in force; `undone`: greyed. `jump`: what a click sends, null on the current row. */
export interface HistoryRow { text: string; from?: string; to?: string; when?: number; state: "done" | "current" | "undone"; jump: Jump | null }

/** The words of the last row: the state before every step. */
export const START = "Start";

/** The row of the state in which `reach` of the steps are in force, `at` of them being in force now. */
const stateOf = (reach: number, at: number): Pick<HistoryRow, "state" | "jump"> =>
  reach === at ? { state: "current", jump: null }
  : reach < at ? { state: "done", jump: { type: "undo", steps: at - reach } }
  : { state: "undone", jump: { type: "redo", steps: reach - at } };

/**
 * The rows, newest first, then `Start` for the state before every step; none while `steps` is null (a Service from before the
 * list). A row stands for the state after its step: a click on an older row undoes down to it, on a greyed one redoes up to
 * and including it.
 */
export function historyRows(h: Mirror["history"]): HistoryRow[] {
  if (!h.steps) return [];
  const rows = h.steps.map((step, i): HistoryRow => ({ ...step, ...stateOf(i + 1, h.at) })).reverse();
  return [...rows, { text: START, ...stateOf(0, h.at) }];
}

/**
 * What makes a row the same row from one list to the next, for the page to keep its button: how far it is above `Start`, and
 * its words. Its colours, its state and its time are not in it, so a gesture's row brought up to date, and a row an undo
 * greyed, keep their button, and a click pressed on it before the change still lands. For `historyRows(h).map(rowKey)`.
 */
export function rowKey(row: HistoryRow, i: number, rows: readonly HistoryRow[]): string {
  return `${rows.length - 1 - i}\n${row.when === undefined ? "" : `step ${row.text}`}`;
}

/** The write of a jump: a plain `undo` or `redo` for one step, as the buttons send, and `steps` for more. */
export function jumpWrite(jump: Jump): UndoWrite {
  return jump.steps === 1 ? { type: jump.type } : { type: jump.type, steps: jump.steps };
}

/**
 * What a click on `row`, one of the rows `drawn`, sends now that the page holds `h`: the list may have changed since it was
 * drawn (another Client's undo or write, a gesture's row brought up to date, the oldest step dropped where the list is full).
 * The jump is counted from `h`, for the row that is the one clicked: the step made at the same time in the same position, or,
 * where the list has moved down, the same step lower in it. Null when it is the current row, or is no longer in the list
 * (`Start` too, once the oldest step went: the state it stood for is gone).
 */
export function jumpFor(h: Mirror["history"], drawn: readonly HistoryRow[], row: HistoryRow): Jump | null {
  const rows = historyRows(h);
  const at = drawn.indexOf(row);
  if (at < 0 || rows.length === 0) return null;
  const oldest = (list: readonly HistoryRow[]) => list.at(-2)?.when; // the row above Start
  if (row.when === undefined) return oldest(drawn) === oldest(rows) || drawn.length === 1 ? rows.at(-1)!.jump : null;
  const reach = drawn.length - 1 - at; // how many steps are in force in the row's state, as it was drawn
  const now = (n: number) => rows[rows.length - 1 - n];
  if (now(reach)?.when === row.when) return now(reach).jump;
  for (let n = Math.min(reach, rows.length) - 1; n >= 1; n--) if (now(n).when === row.when && now(n).text === row.text) return now(n).jump;
  return null;
}

export const HISTORY_PANEL_KEY = "masterhub.bench.history";

/** Whether the panel is open, from what localStorage holds under HISTORY_PANEL_KEY: closed only for "closed". */
export function panelOpen(stored: string | null): boolean {
  return stored !== "closed";
}
