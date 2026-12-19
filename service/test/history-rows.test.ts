import { expect, test } from "bun:test";
import { historyRows, jumpFor, jumpWrite, panelOpen, rowKey } from "../bench/history";

const steps = [
  { text: "Fader 2 Light: colour", from: "#ffffff", to: "#ff8800", when: 1797020000000 },
  { text: "Key 7: image set", when: 1797020004000 },
  { text: "Loaded Preset Night", when: 1797020009000 }];

test("the rows are the steps newest first, then Start; each is a state, and the one in force is current", () => {
  expect(historyRows({ undo: 2, redo: 1, at: 2, steps })).toEqual([
    { text: "Loaded Preset Night", when: 1797020009000, state: "undone", jump: { type: "redo", steps: 1 } },
    { text: "Key 7: image set", when: 1797020004000, state: "current", jump: null },
    { text: "Fader 2 Light: colour", from: "#ffffff", to: "#ff8800", when: 1797020000000, state: "done", jump: { type: "undo", steps: 1 } },
    { text: "Start", state: "done", jump: { type: "undo", steps: 2 } }]);
});

test("a click on an older row undoes down to it, on a greyed one redoes up to and including it, and on the current row sends nothing", () => {
  expect(historyRows({ undo: 3, redo: 0, at: 3, steps }).map((r) => r.jump)).toEqual([null, { type: "undo", steps: 1 }, { type: "undo", steps: 2 }, { type: "undo", steps: 3 }]);
  expect(historyRows({ undo: 0, redo: 3, at: 0, steps }).map((r) => [r.state, r.jump])).toEqual([
    ["undone", { type: "redo", steps: 3 }], ["undone", { type: "redo", steps: 2 }], ["undone", { type: "redo", steps: 1 }], ["current", null]]);
});

test("with no step there is Start alone, in force; a Service from before the list gives no rows", () => {
  expect(historyRows({ undo: 0, redo: 0, at: 0, steps: [] })).toEqual([{ text: "Start", state: "current", jump: null }]);
  expect(historyRows({ undo: 2, redo: 0, at: 2, steps: null })).toEqual([]);
});

test("a row without colours carries neither, and the rows are copies", () => {
  const rows = historyRows({ undo: 3, redo: 0, at: 3, steps });
  expect("from" in rows[0] || "to" in rows[0]).toBe(false);
  rows[2].text = "changed";
  expect(steps[0].text).toBe("Fader 2 Light: colour");
});

test("the panel is open unless it was closed", () => {
  expect([panelOpen(null), panelOpen("closed"), panelOpen("open"), panelOpen("")]).toEqual([true, false, true, true]);
});

test("the write of a jump: a plain undo or redo for one step, steps for more", () => {
  expect(jumpWrite({ type: "undo", steps: 1 })).toEqual({ type: "undo" });
  expect(jumpWrite({ type: "redo", steps: 1 })).toEqual({ type: "redo" });
  expect(jumpWrite({ type: "undo", steps: 3 })).toEqual({ type: "undo", steps: 3 });
});

test("a click is counted from the newest list the page holds: the row as it stands there, or nothing when it is no longer that row", () => {
  const drawn = historyRows({ undo: 3, redo: 0, at: 3, steps }); // what the person sees and clicks: newest first, Start last
  const [load, image, light, start] = drawn;
  expect(jumpFor({ undo: 3, redo: 0, at: 3, steps }, drawn, light)).toEqual({ type: "undo", steps: 2 });
  expect(jumpFor({ undo: 3, redo: 0, at: 3, steps }, drawn, load)).toBeNull(); // the current row
  // someone undid one step since the list was drawn: the same rows, counted from where the mark is now
  const undone = { undo: 2, redo: 1, at: 2, steps };
  expect(jumpFor(undone, drawn, light)).toEqual({ type: "undo", steps: 1 });
  expect(jumpFor(undone, drawn, load)).toEqual({ type: "redo", steps: 1 });
  expect(jumpFor(undone, drawn, image)).toBeNull();
  expect(jumpFor(undone, drawn, start)).toEqual({ type: "undo", steps: 2 });
  // a write dropped the undone row and made another in its place: the row clicked is gone
  const other = { undo: 3, redo: 0, at: 3, steps: [...steps.slice(0, 2), { text: "Removed Clock", when: 1797020011000 }] };
  expect(jumpFor(other, drawn, load)).toBeNull();
  expect(jumpFor(other, drawn, light)).toEqual({ type: "undo", steps: 2 });
  // a gesture's row brought up to date is still that row
  const dragged = { undo: 3, redo: 0, at: 3, steps: [{ ...steps[0], to: "#00ff00" }, ...steps.slice(1)] };
  expect(jumpFor(dragged, drawn, light)).toEqual({ type: "undo", steps: 2 });
  // the list was full and its oldest step went: every row stands one lower, and Start is another state
  const moved = { undo: 3, redo: 0, at: 3, steps: [...steps.slice(1), { text: "Removed Clock", when: 1797020011000 }] };
  expect(jumpFor(moved, drawn, load)).toEqual({ type: "undo", steps: 1 });
  expect(jumpFor(moved, drawn, light)).toBeNull();
  expect(jumpFor(moved, drawn, start)).toBeNull();
  // a Service from before the list, or a row that was never drawn
  expect(jumpFor({ undo: 3, redo: 0, at: 3, steps: null }, drawn, light)).toBeNull();
  expect(jumpFor(undone, drawn, { ...light })).toBeNull();
});

test("a row keeps its key while its place from Start and its words stay: its colours, its state and the rows above it may change", () => {
  const keys = (h: Parameters<typeof historyRows>[0]) => historyRows(h).map(rowKey);
  const was = keys({ undo: 3, redo: 0, at: 3, steps });
  expect(new Set(was).size).toBe(4);
  // another Client's drag brings the newest row's colour up to date, and an undo moves the mark: every key stays
  const dragged = [...steps.slice(0, 2), { text: "Knob 1 Light: colour", from: "#000000", to: "#111111", when: 1797020009000 }];
  const first = keys({ undo: 3, redo: 0, at: 3, steps: dragged });
  expect(keys({ undo: 3, redo: 0, at: 3, steps: [...steps.slice(0, 2), { ...dragged[2], to: "#222222" }] })).toEqual(first);
  expect(keys({ undo: 1, redo: 2, at: 1, steps })).toEqual(was);
  // a new step is one new key above the others
  expect(keys({ undo: 4, redo: 0, at: 4, steps: [...steps, { text: "Removed Clock from Key 3", when: 1797020011000 }] }).slice(1)).toEqual(was);
  // other words in the same place are another row; the same words in another place too
  expect(first[0]).not.toBe(was[0]);
  expect(first.slice(1)).toEqual(was.slice(1));
  const twice = keys({ undo: 2, redo: 0, at: 2, steps: [steps[1], { ...steps[1], when: 1797020005000 }] });
  expect(twice[0]).not.toBe(twice[1]);
  // Start is never a step's row, whatever a step says
  const start = keys({ undo: 1, redo: 0, at: 1, steps: [{ text: "Start", when: 1 }] });
  expect(start[0].split("\n")[1]).not.toBe(start[1].split("\n")[1]);
});
