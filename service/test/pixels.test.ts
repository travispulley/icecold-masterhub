// The Bench's sums for the Key Screen's canvas, worked out without a browser: the nudge arrows as they are seen, the Pixel
// view's scale and words, the Probe (its line and its steps), and Map the windows (the walk's steps, words and result as
// text). The probe's pictures are the Service's: probe.test.ts.
import { expect, test } from "bun:test";
import { controlCells } from "../bench/board";
import {
  BACK_TO_DEFAULT, echoPaced, emptyWalk, keyGoesTo, keyPixels, lineOf, nudgedBy, nudgeRun, nudgeStep, NUDGE_RUN_MS, parseWalk, pictureOf, pixelScale, pixelWords,
  PROBE_START, probeKeys, probeOf, probeStart, probeStep, probeWords, turnedRect, USE_WINDOWS, VOID_HATCH, VOID_HINT, VOID_LABEL, voidHatch, voidOf, voidWrite, WALK, WALK_OUT, walkAny, walkLines, walkMove, walkRecorded, walkSpan, walkSteps,
  WALK_KEPT, walkKeeper, walkTable, walkText, walkWindows, windowsOf, windowsWords, windowsWrite,
} from "../bench/pixels";
import type { Turn } from "../src/lie";
import type { KeyEntry } from "../src/messages";
import { DEFAULT_WINDOWS, KEY_WINDOWS, keyWindow, type WindowTable } from "../src/places";

test("an arrow moves the picture the way it points on the page, however the tile is drawn turned", () => {
  expect(nudgeStep("right", 0)).toEqual({ x: 1, y: 0 });
  expect(nudgeStep("up", 0)).toEqual({ x: 0, y: -1 });
  expect(nudgeStep("right", 90)).toEqual({ x: 0, y: -1 }); // Review Focus 5
  expect(nudgeStep("right", 180)).toEqual({ x: -1, y: 0 });
  expect(nudgeStep("right", 270)).toEqual({ x: 0, y: 1 });
  expect(nudgeStep("down", 90)).toEqual({ x: 1, y: 0 });
  expect(nudgeStep("left", 0)).toEqual({ x: -1, y: 0 });
  expect(nudgeStep("down", 0)).toEqual({ x: 0, y: 1 });
  // every arrow on every turn is one pixel along one axis, and the four of a turn are the four ways
  for (const turn of [0, 90, 180, 270] as Turn[]) {
    const steps = (["up", "down", "left", "right"] as const).map((a) => nudgeStep(a, turn));
    expect(new Set(steps.map((s) => `${s.x},${s.y}`))).toEqual(new Set(["0,-1", "0,1", "-1,0", "1,0"]));
    for (const s of steps) { expect(Object.is(s.x, -0)).toBe(false); expect(Object.is(s.y, -0)).toBe(false); }
  }
});

test("a step that would pass 5 either way is no step", () => {
  expect(nudgedBy({ x: 4, y: 0 }, { x: 1, y: 0 })).toEqual({ x: 5, y: 0 });
  expect(nudgedBy({ x: 5, y: 0 }, { x: 1, y: 0 })).toBeNull();
  expect(nudgedBy({ x: 0, y: -5 }, { x: 0, y: -1 })).toBeNull();
  expect(nudgedBy({ x: 5, y: -5 }, { x: -1, y: 0 })).toEqual({ x: 4, y: -5 });
});

test("presses within a second of each other share one gesture", () => {
  let n = 0;
  const run = nudgeRun(() => `g${++n}`);
  expect(NUDGE_RUN_MS).toBe(1000);
  expect([run(0), run(400), run(1399)]).toEqual(["g1", "g1", "g1"]); // each within 1000 of the one before
  expect(run(2399)).toBe("g2");
  expect(run(2400)).toBe("g2");
});

test("the Pixel view's scale and its words for a pixel", () => {
  expect([pixelScale(959), pixelScale(960), pixelScale(2000)]).toEqual([1, 2, 2]);
  expect(pixelWords(212, 140)).toBe("212, 140 · Key 7");
  expect(pixelWords(90, 80)).toBe("90, 80 · void");
});

test("a Key's window and nudge are the entry's, and the table's and 0, 0 from a Service that says neither", () => {
  const key = (i: number) => ({ down: false, image: null, window: { x: i, y: 2, width: 3, height: 4 }, nudge: { x: 1, y: -2 } });
  const e = { kind: "key", keys: Array.from({ length: 15 }, (_, i) => key(i)) } as unknown as KeyEntry;
  expect(keyPixels(e, 7)).toEqual({ window: { x: 7, y: 2, width: 3, height: 4 }, nudge: { x: 1, y: -2 } });
  const old = { kind: "key", keys: Array.from({ length: 15 }, () => ({ down: false, image: null })) } as unknown as KeyEntry;
  expect(keyPixels(old, 7)).toEqual({ window: keyWindow(7), nudge: { x: 0, y: 0 } });
  expect(keyPixels(old, 14).window.height).toBe(76);
});

test("the void of a Key module is the entry's, black from a Service that says none; the box writes shown or black", () => {
  const entry = (v?: unknown) => ({ kind: "key", screen: { brightness: 40, ...(v === undefined ? {} : { void: v }) } }) as unknown as KeyEntry;
  expect(voidOf(entry("shown"))).toBe("shown");
  expect(voidOf(entry("black"))).toBe("black");
  expect(voidOf(entry())).toBe("black");
  expect(voidWrite("key2", true)).toEqual({ type: "screen", module: "key2", void: "shown" });
  expect(voidWrite("key", false)).toEqual({ type: "screen", module: "key", void: "black" });
  expect(VOID_LABEL).toBe("Show void pixels");
  expect(VOID_HINT).toBe("Off: pixels between the Keys are sent black so they cannot bleed into a Key's edge.");
});

test("the Pixel view hatches the void either way, fainter while the void is shown so the pixels beneath can be seen", () => {
  expect(voidHatch("black")).toBe(VOID_HATCH.black);
  expect(voidHatch("shown")).toBe(VOID_HATCH.shown);
  const alpha = (rgba: string) => Number(/, ([\d.]+)\)$/.exec(rgba)![1]);
  expect(alpha(VOID_HATCH.black)).toBe(0.3);
  expect(alpha(VOID_HATCH.shown)).toBeGreaterThan(0);
  expect(alpha(VOID_HATCH.shown)).toBeLessThan(alpha(VOID_HATCH.black) / 2);
  expect(VOID_HATCH.shown.replace(/, [\d.]+\)$/, "")).toBe(VOID_HATCH.black.replace(/, [\d.]+\)$/, "")); // the same colour
});

test("a window drawn on a tile that is turned lies where the Key does", () => {
  expect(turnedRect(keyWindow(7), 0)).toEqual({ x: 200, y: 97, width: 80, height: 78 });
  // a quarter turn clockwise: the canvas is 272 across and 480 down, and Key 0 is at its top right
  expect(turnedRect(keyWindow(0), 90)).toEqual({ x: 272 - 75, y: 1, width: 75, height: 80 });
  expect(turnedRect(keyWindow(0), 180)).toEqual({ x: 399, y: 197, width: 80, height: 75 });
  expect(turnedRect(keyWindow(0), 270)).toEqual({ x: 0, y: 399, width: 75, height: 80 });
  expect(turnedRect(keyWindow(14), 270)).toEqual({ x: 196, y: 0, width: 76, height: 81 });
  // the Keys keep the order the board gives its Controls (board.ts): Key i's window is in the column and row controlCells says
  for (const turn of [0, 90, 180, 270] as Turn[]) {
    const rects = KEY_WINDOWS.map((w) => turnedRect(w, turn));
    const xs = [...new Set(rects.map((r) => r.x))].sort((a, b) => a - b), ys = [...new Set(rects.map((r) => r.y))].sort((a, b) => a - b);
    rects.forEach((r, i) => {
      const c = controlCells("key", i, turn).cells;
      expect([xs.indexOf(r.x), ys.indexOf(r.y)]).toEqual([c.column, c.row]);
    });
  }
});

test("a probe as the entry says it, and a line as a probe write says it", () => {
  const entry = (probe?: unknown) => ({ kind: "key", screen: { brightness: 40, panel: null, width: 480, height: 272, ...(probe === undefined ? {} : { probe }) }, keys: [] }) as unknown as KeyEntry;
  expect(probeOf(entry({ show: "column", at: 212 }))).toEqual({ show: "column", at: 212 });
  expect(probeOf(entry(null))).toBeNull();
  expect(probeOf(entry())).toBeNull(); // a Service from before the probe says nothing of one
  expect(lineOf({ show: "column", at: 212 })).toEqual({ axis: "column", at: 212 });
  expect(lineOf({ show: "row", at: 0 })).toEqual({ axis: "row", at: 0 });
  expect(lineOf({ show: "ruler" })).toBeNull();
  expect(lineOf(null)).toBeNull();
  expect(pictureOf({ axis: "row", at: 271 })).toEqual({ show: "row", at: 271 });
});

test("the arrow keys step the probe line: one pixel, ten with Shift, held at the canvas's edges", () => {
  const c = { axis: "column", at: 212 } as const, r = { axis: "row", at: 100 } as const;
  expect(PROBE_START).toEqual({ column: 40, row: 37 }); // the middle of Key 0's window, from the table
  expect(probeStep(c, "right", false)).toEqual({ axis: "column", at: 213 });
  expect(probeStep(c, "left", false)).toEqual({ axis: "column", at: 211 });
  expect(probeStep(c, "right", true)).toEqual({ axis: "column", at: 222 });
  expect(probeStep(c, "left", true)).toEqual({ axis: "column", at: 202 });
  expect(probeStep(r, "down", false)).toEqual({ axis: "row", at: 101 });
  expect(probeStep(r, "up", true)).toEqual({ axis: "row", at: 90 });
  // the arrows across the line's own way are not its keys
  expect(probeStep(c, "up", false)).toBeNull();
  expect(probeStep(c, "down", true)).toBeNull();
  expect(probeStep(r, "left", false)).toBeNull();
  expect(probeStep(r, "right", false)).toBeNull();
  // clamped: a step from the edge goes nowhere, and ten from near it stop at it
  expect(probeStep({ axis: "column", at: 0 }, "left", false)).toEqual({ axis: "column", at: 0 });
  expect(probeStep({ axis: "column", at: 474 }, "right", true)).toEqual({ axis: "column", at: 479 });
  expect(probeStep({ axis: "column", at: 479 }, "right", false)).toEqual({ axis: "column", at: 479 });
  expect(probeStep({ axis: "row", at: 3 }, "up", true)).toEqual({ axis: "row", at: 0 });
  expect(probeStep({ axis: "row", at: 271 }, "down", true)).toEqual({ axis: "row", at: 271 });
});

test("a probe line is in the windows of a column or a row of Keys, or in the void", () => {
  expect(probeKeys({ axis: "column", at: 212 })).toEqual([2, 7, 12]);
  expect(probeKeys({ axis: "column", at: 80 })).toEqual([0, 5, 10]);
  expect(probeKeys({ axis: "column", at: 81 })).toEqual([]);
  expect(probeKeys({ axis: "column", at: 0 })).toEqual([]); // the canvas's first column is void
  expect(probeKeys({ axis: "row", at: 97 })).toEqual([5, 6, 7, 8, 9]);
  expect(probeKeys({ axis: "row", at: 96 })).toEqual([]);
  expect(probeKeys({ axis: "row", at: 271 })).toEqual([10, 11, 12, 13, 14]);
  expect(probeWords({ axis: "column", at: 212 })).toBe("column 212 · Keys 2, 7, 12");
  expect(probeWords({ axis: "column", at: 90 })).toBe("column 90 · void");
  expect(probeWords({ axis: "row", at: 100 })).toBe("row 100 · Keys 5 to 9");
  expect(probeWords({ axis: "row", at: 77 })).toBe("row 77 · void");
});

test("the walk is 16 steps: each column of Keys' left edge then its right, then each row of Keys' top edge then its bottom", () => {
  expect(WALK).toHaveLength(16);
  expect(WALK.map((s) => `${s.axis} ${s.band} ${s.edge}`)).toEqual([
    ...[0, 1, 2, 3, 4].flatMap((b) => [`column ${b} first`, `column ${b} last`]),
    ...[0, 1, 2].flatMap((b) => [`row ${b} first`, `row ${b} last`]),
  ]);
  expect(WALK.map((s) => s.what)).toEqual([
    "Left edge of the first column of Keys (Keys 0, 5, 10)", "Right edge of the first column of Keys (Keys 0, 5, 10)",
    "Left edge of the second column of Keys (Keys 1, 6, 11)", "Right edge of the second column of Keys (Keys 1, 6, 11)",
    "Left edge of the third column of Keys (Keys 2, 7, 12)", "Right edge of the third column of Keys (Keys 2, 7, 12)",
    "Left edge of the fourth column of Keys (Keys 3, 8, 13)", "Right edge of the fourth column of Keys (Keys 3, 8, 13)",
    "Left edge of the fifth column of Keys (Keys 4, 9, 14)", "Right edge of the fifth column of Keys (Keys 4, 9, 14)",
    "Top edge of the first row of Keys (Keys 0 to 4)", "Bottom edge of the first row of Keys (Keys 0 to 4)",
    "Top edge of the second row of Keys (Keys 5 to 9)", "Bottom edge of the second row of Keys (Keys 5 to 9)",
    "Top edge of the third row of Keys (Keys 10 to 14)", "Bottom edge of the third row of Keys (Keys 10 to 14)",
  ]);
  expect(WALK[2].keys).toEqual([1, 6, 11]);
  expect(WALK[13].keys).toEqual([5, 6, 7, 8, 9]);
});

test("a step's line starts 8 pixels outside the edge the table holds (or at the canvas's edge, if that is nearer), in the void, and on the border line where the edge is the canvas's", () => {
  expect(WALK_OUT).toBe(8);
  expect(WALK.map((s) => s.start)).toEqual([0, 88, 93, 188, 192, 287, 292, 387, 391, 479, 0, 82, 89, 182, 188, 271]);
  expect(WALK.map((s, i) => (s.atBorder ? i : -1)).filter((i) => i >= 0)).toEqual([9, 10, 15]); // the first column of Keys begins at column 1: column 0 is void, and its step starts there
  WALK.forEach((s) => {
    // from the table, not from numbers of its own
    const w = KEY_WINDOWS[s.keys[0]];
    const [from, to, lines] = s.axis === "column" ? [w.x, w.x + w.width - 1, 480] : [w.y, w.y + w.height - 1, 272];
    expect(s.start).toBe(s.edge === "first" ? Math.max(0, from - 8) : Math.min(lines - 1, to + 8));
    expect(s.atBorder).toBe(s.edge === "first" ? from === 0 : to === lines - 1);
    // off the border it lies in the void, so the person always moves the same way: towards the Keys until the line is seen
    expect(probeKeys({ axis: s.axis, at: s.start })).toEqual(s.atBorder ? s.keys : []);
    // and the arrow named moves it towards them
    const towards = walkMove(s, s.start, s.arrow, false)!;
    if (!s.atBorder) expect(Math.abs(towards - (s.edge === "first" ? from : to))).toBe(s === WALK[0] ? 0 : 7);
  });
});

test("a step says its one action: the arrow towards the Keys, then Enter; at the canvas's border, Enter at once if the line is seen", () => {
  expect(WALK.map((s) => s.arrow)).toEqual(["right", "left", "right", "left", "right", "left", "right", "left", "right", "left", "down", "up", "down", "up", "down", "up"]);
  expect(WALK[2].action).toBe("Press → until the line is clearly visible through these Keys, without looking from an extreme angle. Stop at the first line you can clearly see. Then press Enter.");
  expect(WALK[3].action).toBe("Press ← until the line is clearly visible through these Keys, without looking from an extreme angle. Stop at the first line you can clearly see. Then press Enter.");
  expect(WALK[12].action).toBe("Press ↓ until the line is clearly visible through these Keys, without looking from an extreme angle. Stop at the first line you can clearly see. Then press Enter.");
  expect(WALK[11].action).toBe("Press ↑ until the line is clearly visible through these Keys, without looking from an extreme angle. Stop at the first line you can clearly see. Then press Enter.");
  expect(WALK[0].action).toBe(WALK[2].action); // column 0 is void, so the first step is as any other
  expect(WALK[9].action).toBe("If you can clearly see the line now, press Enter; otherwise press ← until you can.");
  expect(WALK[10].action).toBe("If you can clearly see the line now, press Enter; otherwise press ↓ until you can.");
  expect(WALK[15].action).toBe("If you can clearly see the line now, press Enter; otherwise press ↑ until you can.");
});

test("a step says first what to do when the line can be seen already: the other arrow, outward, until it is gone; where the line can go no further out, Enter", () => {
  // off the canvas's edge: the arrow that is not the step's own moves the line away from the Keys
  expect(WALK[2].first).toBe("If you can already see the line through these Keys, first press ← until it is gone.");
  expect(WALK[3].first).toBe("If you can already see the line through these Keys, first press → until it is gone.");
  expect(WALK[12].first).toBe("If you can already see the line through these Keys, first press ↑ until it is gone.");
  expect(WALK[11].first).toBe("If you can already see the line through these Keys, first press ↓ until it is gone.");
  // the first step's line starts on column 0, the canvas's own edge, though the window begins at column 1: there is no further out
  expect(WALK[0].first).toBe("If you can already see the line through these Keys, press Enter: it is at the edge of the Screen.");
  // where the table's edge is the canvas's border, the step's action says it already
  expect([9, 10, 15].map((i) => WALK[i].first)).toEqual(["", "", ""]);
  for (const s of WALK) {
    const out = walkMove(s, s.start, s.arrow === "left" ? "right" : s.arrow === "right" ? "left" : s.arrow === "up" ? "down" : "up", false)!;
    expect(s.first.includes("until it is gone")).toBe(out !== s.start); // said exactly where the line can be moved outward
  }
  // by a table of a person's own, set too tight: every step that starts off the canvas's edge says it, with its own arrow
  const tight = walkSteps({ columns: [[20, 60], [120, 160], [220, 260], [320, 360], [420, 460]], rows: [[20, 55], [115, 155], [215, 250]] });
  expect(tight.map((s) => s.first)).toEqual([
    ...[0, 1, 2, 3, 4].flatMap(() => ["If you can already see the line through these Keys, first press ← until it is gone.", "If you can already see the line through these Keys, first press → until it is gone."]),
    ...[0, 1, 2].flatMap(() => ["If you can already see the line through these Keys, first press ↑ until it is gone.", "If you can already see the line through these Keys, first press ↓ until it is gone."]),
  ]);
  expect(tight.map((s) => s.action)).toEqual(WALK.map((s) => WALK[s.axis === "column" ? (s.edge === "first" ? 2 : 3) : s.edge === "first" ? 12 : 11].action)); // then the step as ever
});

test("in a step only the arrows along its axis move the line: one pixel, five with Shift, both ways, held at the canvas's edges", () => {
  const col = WALK[2], row = WALK[11];
  expect(walkMove(col, 91, "right", false)).toBe(92);
  expect(walkMove(col, 92, "left", false)).toBe(91); // an overshoot is stepped back
  expect(walkMove(col, 91, "right", true)).toBe(96);
  expect(walkMove(col, 96, "left", true)).toBe(91);
  expect(walkMove(col, 91, "up", false)).toBeNull();
  expect(walkMove(col, 91, "down", true)).toBeNull();
  expect(walkMove(row, 84, "up", false)).toBe(83);
  expect(walkMove(row, 84, "down", true)).toBe(89);
  expect(walkMove(row, 84, "left", false)).toBeNull();
  expect(walkMove(row, 84, "right", false)).toBeNull();
  expect(walkMove(WALK[0], 0, "left", false)).toBe(0);
  expect(walkMove(WALK[0], 2, "left", true)).toBe(0);
  expect(walkMove(WALK[9], 479, "right", true)).toBe(479);
  expect(walkMove(WALK[15], 270, "down", true)).toBe(271);
});

test("the walk's result as text, in the form to paste, with ? for an edge not recorded", () => {
  expect(walkText(emptyWalk())).toBe([
    "Key windows as mapped (clearly visible, no extreme angle), Key Screen pixels, first to last:",
    "Columns: ?-?, ?-?, ?-?, ?-?, ?-?",
    "Rows: ?-?, ?-?, ?-?",
  ].join("\n"));
  let result = emptyWalk();
  expect(walkAny(result)).toBe(false);
  [2, 78, 102, 179, 201, 278, 301, 378, 401, 477, 3, 74, 101, 173, 199, 270].forEach((at, i) => { result = walkRecorded(result, i, at); });
  expect(walkAny(result)).toBe(true);
  expect(walkText(result)).toBe([
    "Key windows as mapped (clearly visible, no extreme angle), Key Screen pixels, first to last:",
    "Columns: 2-78, 102-179, 201-278, 301-378, 401-477",
    "Rows: 3-74, 101-173, 199-270",
  ].join("\n"));
  // one skipped, one done again
  const some = walkRecorded(walkRecorded(walkRecorded(emptyWalk(), 0, 2), 3, 179), 3, 180);
  expect(some).toEqual([2, null, null, 180, ...Array(12).fill(null)]);
  expect(walkText(some).split("\n").slice(1)).toEqual(["Columns: 2-?, ?-180, ?-?, ?-?, ?-?", "Rows: ?-?, ?-?, ?-?"]);
  expect(walkRecorded(result, 15, 271)).not.toBe(result); // a new list: the one given is left as it was
  expect(result[15]).toBe(270);
});

test("the walk's table and the lines drawn: each column and row of Keys from – to, and every recorded edge a line of the canvas", () => {
  const some = walkRecorded(walkRecorded(walkRecorded(emptyWalk(), 0, 2), 1, 78), 12, 101);
  expect(walkTable(some).map((r) => `${r.name}: ${walkSpan(r.from, r.to)}`)).toEqual([
    "Column 1 (Keys 0, 5, 10): 2 – 78", "Column 2 (Keys 1, 6, 11): ? – ?", "Column 3 (Keys 2, 7, 12): ? – ?", "Column 4 (Keys 3, 8, 13): ? – ?", "Column 5 (Keys 4, 9, 14): ? – ?",
    "Row 1 (Keys 0 to 4): ? – ?", "Row 2 (Keys 5 to 9): 101 – ?", "Row 3 (Keys 10 to 14): ? – ?",
  ]);
  expect(walkLines(some)).toEqual([{ axis: "column", at: 2 }, { axis: "column", at: 78 }, { axis: "row", at: 101 }]);
  expect(walkLines(walkRecorded(emptyWalk(), 0, 0))).toEqual([{ axis: "column", at: 0 }]); // line 0 is a line
  expect(walkLines(emptyWalk())).toEqual([]);
});

test("the walk's result is read back from what the page stored; what is not one is nothing recorded", () => {
  const result = walkRecorded(walkRecorded(emptyWalk(), 0, 0), 15, 270);
  expect(parseWalk(JSON.stringify(result))).toEqual(result);
  expect(parseWalk(null)).toEqual(emptyWalk());
  expect(parseWalk("not json")).toEqual(emptyWalk());
  expect(parseWalk("{}")).toEqual(emptyWalk());
  expect(parseWalk("[1, 2]")).toEqual(emptyWalk());
  // an entry that is not a line of its step's axis is not recorded: row 272, column 480, a half, text
  const odd = [479, 480, -1, 1.5, "7", null, 12, ...Array(3).fill(null), 271, 272, ...Array(4).fill(null)];
  expect(parseWalk(JSON.stringify(odd))).toEqual([479, null, null, null, null, null, 12, null, null, null, 271, null, null, null, null, null]);
});

test("pictures go out no faster than their echoes come back, and only the newest one waiting is kept", () => {
  const sent: number[] = [];
  const p = echoPaced<number>((v) => { sent.push(v); });
  p.offer(1);
  expect(sent).toEqual([1]);
  expect(p.busy).toBe(true);
  p.offer(2);
  p.offer(3);
  p.offer(4);
  expect(sent).toEqual([1]); // the echo of 1 has not come
  p.echoed();
  expect(sent).toEqual([1, 4]); // 2 and 3 were never sent
  p.echoed();
  expect(sent).toEqual([1, 4]);
  expect(p.busy).toBe(false);
  p.echoed(); // an echo nothing waits for changes nothing
  p.offer(5);
  expect(sent).toEqual([1, 4, 5]);
  // dropped: what waits is forgotten, and the next goes at once (a new connection: no echo of the old one comes)
  p.offer(6);
  p.drop();
  expect(p.busy).toBe(false);
  p.offer(7);
  expect(sent).toEqual([1, 4, 5, 7]);
  // a send that throws (the link is down) is not waited for, and is not passed on
  const q = echoPaced<number>((v) => { if (v === 1) throw new Error("not sent"); sent.push(v * 100); });
  q.offer(1);
  expect(q.busy).toBe(false);
  q.offer(2);
  expect(sent.at(-1)).toBe(200);
  // idle() resolves once nothing is out and nothing waits
  let idle = false;
  void q.idle().then(() => { idle = true; });
  q.offer(3);
  q.echoed();
  expect(sent.at(-1)).toBe(300);
  q.echoed();
  return Promise.resolve().then(() => expect(idle).toBe(true));
});

test("an arrow key belongs to a field that takes keys first, then to the walk, then to the nudge box under the pointer, then to the Probe's line", () => {
  const press = { field: false, walking: false, inNudgeBox: false, probeLine: false, onControl: false };
  // during the walk nothing else takes Enter or the arrows, but a field with the focus
  expect(keyGoesTo({ ...press, walking: true })).toBe("walk");
  expect(keyGoesTo({ ...press, walking: true, inNudgeBox: true, probeLine: true, onControl: true })).toBe("walk");
  expect(keyGoesTo({ ...press, walking: true, field: true })).toBe("field");
  expect(keyGoesTo(press)).toBe("page");
  expect(keyGoesTo({ ...press, inNudgeBox: true })).toBe("nudge");
  expect(keyGoesTo({ ...press, inNudgeBox: true, probeLine: true })).toBe("nudge");
  expect(keyGoesTo({ ...press, probeLine: true })).toBe("probe");
  expect(keyGoesTo({ ...press, probeLine: true, onControl: true })).toBe("page"); // one of Operate's Controls has the keys
  // a text field, a slider, a list or the colour disc with the focus keeps its keys, wherever the pointer rests
  expect(keyGoesTo({ ...press, field: true, inNudgeBox: true })).toBe("field");
  expect(keyGoesTo({ ...press, field: true, probeLine: true })).toBe("field");
  expect(keyGoesTo({ field: true, walking: false, inNudgeBox: true, probeLine: true, onControl: true })).toBe("field");
});

// ---------- the windows of the Module: everything the Bench says and walks is by the table in force ----------

/** A table a person might map: every edge another pixel or two than the default. */
const OWN: WindowTable = { columns: [[0, 78], [99, 181], [202, 279], [301, 377], [400, 478]], rows: [[2, 76], [95, 170], [198, 270]] };

test("a Key module's table is its entry's, the Module's own or not; the default from an older Service, which says none", () => {
  const e = { kind: "key", windows: { columns: OWN.columns, rows: OWN.rows, custom: true } } as unknown as KeyEntry;
  expect(windowsOf(e)).toEqual({ table: OWN, custom: true });
  expect(windowsOf(e).table).toBe(windowsOf({ ...e }).table); // the same numbers are the same table, so what is made from it is made once
  const byDefault = { kind: "key", windows: { columns: DEFAULT_WINDOWS.columns, rows: DEFAULT_WINDOWS.rows, custom: false } } as unknown as KeyEntry;
  expect(windowsOf(byDefault)).toEqual({ table: DEFAULT_WINDOWS, custom: false });
  expect(windowsOf(byDefault).table).toBe(DEFAULT_WINDOWS);
  const old = { kind: "key", keys: [] } as unknown as KeyEntry;
  expect(windowsOf(old)).toEqual({ table: DEFAULT_WINDOWS, custom: false });
  const odd = { kind: "key", windows: { columns: [[5, 1]], rows: [], custom: true } } as unknown as KeyEntry; // not a table: the fallback again
  expect(windowsOf(odd)).toEqual({ table: DEFAULT_WINDOWS, custom: false });
});

test("the Pixel view's words for a pixel and for a probe line are by the table given", () => {
  expect(pixelWords(0, 10)).toBe("0, 10 · void");
  expect(pixelWords(0, 10, OWN)).toBe("0, 10 · Key 0");
  expect(pixelWords(10, 0, OWN)).toBe("10, 0 · void");
  expect(pixelWords(181, 100, OWN)).toBe("181, 100 · Key 6");
  expect(probeKeys({ axis: "column", at: 0 }, OWN)).toEqual([0, 5, 10]);
  expect(probeKeys({ axis: "column", at: 80 }, OWN)).toEqual([]);
  expect(probeKeys({ axis: "row", at: 0 }, OWN)).toEqual([]);
  expect(probeWords({ axis: "column", at: 181 }, OWN)).toBe("column 181 · Keys 1, 6, 11");
  expect(probeWords({ axis: "row", at: 271 }, OWN)).toBe("row 271 · void");
});

test("the Probe's line starts in the middle of Key 0's window by the table given", () => {
  expect(probeStart()).toEqual(PROBE_START);
  expect(probeStart(DEFAULT_WINDOWS)).toEqual({ column: 40, row: 37 });
  expect(probeStart(OWN)).toEqual({ column: 39, row: 39 });
});

test("the walk's steps start 8 pixels outside the edges of the table in force; with none given, of the default", () => {
  expect(walkSteps()).toEqual([...WALK]);
  expect(walkSteps(DEFAULT_WINDOWS)).toEqual([...WALK]);
  const steps = walkSteps(OWN);
  expect(steps).toHaveLength(16);
  expect(steps.map((s) => `${s.axis} ${s.band} ${s.edge} ${s.what}`)).toEqual(WALK.map((s) => `${s.axis} ${s.band} ${s.edge} ${s.what}`)); // the same 16 edges, in the same order and words
  expect(steps.map((s) => s.start)).toEqual([0, 86, 91, 189, 194, 287, 293, 385, 392, 479, 0, 84, 87, 178, 190, 271]);
  // by OWN the first column of Keys begins at the canvas's border, and the last column and row end a pixel short of it
  expect(steps.map((s, i) => (s.atBorder ? i : -1)).filter((i) => i >= 0)).toEqual([0]);
  expect(steps[0].action).toBe("If you can clearly see the line now, press Enter; otherwise press → until you can.");
  expect(steps[9].action).toBe(WALK[2].action.replace("→", "←"));
  steps.forEach((s) => expect(probeKeys({ axis: s.axis, at: s.start }, OWN)).toEqual(s.atBorder ? s.keys : []));
});

test("the walk's result as a table of windows: all 16 edges recorded and the rules kept, or the line saying why not", () => {
  let result = emptyWalk();
  expect(walkWindows(result)).toEqual({ why: "Not recorded yet: left edge of the first column of Keys (Keys 0, 5, 10), and 15 more." });
  const edges = [0, 78, 99, 181, 202, 279, 301, 377, 400, 478, 2, 76, 95, 170, 198, 270];
  edges.forEach((at, i) => { result = walkRecorded(result, i, at); });
  expect(walkWindows(result)).toEqual({ table: OWN });
  // one skipped, then two
  const skipped = result.with(3, null);
  expect(walkWindows(skipped)).toEqual({ why: "Not recorded yet: right edge of the second column of Keys (Keys 1, 6, 11)." });
  expect(walkWindows(skipped.with(15, null))).toEqual({ why: "Not recorded yet: right edge of the second column of Keys (Keys 1, 6, 11), and 1 more." });
  // every rule the Service keeps, in its words
  expect(walkWindows(result.with(0, 78).with(1, 0))).toEqual({ why: "Not usable: in columns, 78 to 0 has its first after its last." });
  expect(walkWindows(result.with(2, 78))).toEqual({ why: "Not usable: in columns, 0 to 78 must end before 78 to 181 begins." });
  expect(walkWindows(result.with(12, 60))).toEqual({ why: "Not usable: in rows, 2 to 76 must end before 60 to 170 begins." });
  expect(walkWindows(result.with(15, 190))).toEqual({ why: "Not usable: in rows, 198 to 190 has its first after its last." });
  // the default as walked is a table too
  let asMapped = emptyWalk();
  [1, 80, 101, 180, 200, 279, 300, 379, 399, 479, 0, 74, 97, 174, 196, 271].forEach((at, i) => { asMapped = walkRecorded(asMapped, i, at); });
  expect(walkWindows(asMapped)).toEqual({ table: DEFAULT_WINDOWS });
});

test("Use these windows writes the walk's table; Back to default writes null for both; the Pixel view's line says which is in force", () => {
  expect(windowsWrite("key2", OWN)).toEqual({ type: "windows", module: "key2", columns: OWN.columns, rows: OWN.rows });
  expect(windowsWrite("key", null)).toEqual({ type: "windows", module: "key", columns: null, rows: null });
  expect(windowsWords(false)).toBe("Windows: default");
  expect(windowsWords(true)).toBe("Windows: your own");
  expect([USE_WINDOWS, BACK_TO_DEFAULT]).toEqual(["Use these windows", "Back to default"]);
});

/** A browser's storage, as a Map. */
function fakeStorage(): { items: Map<string, string>; getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } {
  const items = new Map<string, string>();
  return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v), removeItem: (k) => void items.delete(k) };
}

test("a walk's result is kept by the Module's serial, as its table is: the name on another Module offers none of it, and the Module has it under any name", () => {
  const storage = fakeStorage();
  const walks = walkKeeper(storage);
  const result = walkRecorded(walkRecorded(emptyWalk(), 0, 2), 1, 78);
  walks.keep({ module: "key", serial: "SERIAL-A" }, result);
  walks.end({ module: "key", serial: "SERIAL-A" });
  expect(walks.of({ module: "key", serial: "SERIAL-A" })).toEqual(result);
  expect(walks.ended({ module: "key", serial: "SERIAL-A" })).toBe(true);
  expect([...storage.items]).toEqual([[`${WALK_KEPT}SERIAL-A`, JSON.stringify(result)]]);
  // after a swap, or a forget and a rejoin, the name is another Module's: nothing of this walk is offered there
  expect(walks.of({ module: "key", serial: "SERIAL-B" })).toEqual(emptyWalk());
  expect(walks.ended({ module: "key", serial: "SERIAL-B" })).toBe(false);
  expect(walks.of({ module: "key", serial: null })).toEqual(emptyWalk());
  expect(walks.ended({ module: "key", serial: null })).toBe(false);
  // and the Module walked has it under its new name
  expect(walks.of({ module: "key2", serial: "SERIAL-A" })).toEqual(result);
  expect(walks.ended({ module: "key2", serial: "SERIAL-A" })).toBe(true);
  // a page loaded later reads it from the browser, by serial: mapped earlier, not on this page
  const later = walkKeeper(storage);
  expect(later.of({ module: "key2", serial: "SERIAL-A" })).toEqual(result);
  expect(later.ended({ module: "key2", serial: "SERIAL-A" })).toBe(false);
  expect(later.of({ module: "key", serial: "SERIAL-B" })).toEqual(emptyWalk());
  // a new walk drops what the last one recorded
  walks.keep({ module: "key2", serial: "SERIAL-A" }, emptyWalk());
  expect([...storage.items]).toEqual([]);
  // what an earlier Bench kept under the Module's name is nobody's: it is not read
  storage.setItem("masterhub.bench.windows.key", JSON.stringify(result));
  expect(walkKeeper(storage).of({ module: "key", serial: "SERIAL-A" })).toEqual(emptyWalk());
});

test("a walk on a Module with no serial is kept for the page only, under its name, until the name is said again: then it may be another Module", () => {
  const storage = fakeStorage();
  const walks = walkKeeper(storage);
  const result = walkRecorded(emptyWalk(), 0, 2);
  walks.keep({ module: "key", serial: null }, result);
  walks.end({ module: "key", serial: null });
  expect(walks.of({ module: "key", serial: null })).toEqual(result);
  expect(walks.ended({ module: "key", serial: null })).toBe(true);
  expect([...storage.items]).toEqual([]); // nothing to keep it by
  expect(walks.of({ module: "key", serial: "SERIAL-A" })).toEqual(emptyWalk()); // the name on a Module with a serial
  expect(walks.of({ module: "key2", serial: null })).toEqual(emptyWalk());
  expect(walkKeeper(storage).of({ module: "key", serial: null })).toEqual(emptyWalk());
  walks.renamed("key2"); // another name: this one's stays
  expect(walks.of({ module: "key", serial: null })).toEqual(result);
  walks.renamed("key"); // a `module` message for the name: a swap, a forget, a Module joining under it
  expect(walks.of({ module: "key", serial: null })).toEqual(emptyWalk());
  expect(walks.ended({ module: "key", serial: null })).toBe(false);
});

test("a browser that gives the page no storage, or one that throws, keeps a walk for the page", () => {
  const result = walkRecorded(emptyWalk(), 3, 180);
  const none = walkKeeper(undefined);
  none.keep({ module: "key", serial: "SERIAL-A" }, result);
  expect(none.of({ module: "key", serial: "SERIAL-A" })).toEqual(result);
  const no = () => { throw new Error("denied"); };
  const thrower = walkKeeper({ getItem: no, setItem: no, removeItem: no });
  expect(thrower.of({ module: "key", serial: "SERIAL-A" })).toEqual(emptyWalk());
  thrower.keep({ module: "key", serial: "SERIAL-A" }, result);
  expect(thrower.of({ module: "key", serial: "SERIAL-A" })).toEqual(result);
});
