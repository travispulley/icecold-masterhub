// The probe pictures: what a Key Screen shows while a probe is set on its Module, over everything else. One white line (a
// column or a row of the canvas, one pixel wide) or the ruler picture, as raw RGB of the whole canvas. Pure, and the one
// place either is drawn: the Service composes from it (pictures.ts), and the Bench and the tests read the same sums.
//
// Every number here is a Key Screen pixel (the canvas: 480 x 272, x to the right, y down).
import { SIZES } from "./constants";
import type { ProbePicture } from "./messages";

const [W, H] = SIZES.panel;

/** How many lines there are each way: 480 columns, 272 rows. */
export const PROBE_LINES: Readonly<Record<"column" | "row", number>> = { column: W, row: H };

type Colour = readonly [number, number, number];
const WHITE: Colour = [255, 255, 255], YELLOW: Colour = [255, 255, 0];

/** Lights one pixel; one off the canvas is left out. */
function dot(px: Uint8Array, x: number, y: number, c: Colour): void {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  px.set(c, (y * W + x) * 3);
}

/** The ten digits, 3 px by 5: each row's three pixels as bits, the left one highest. */
const DIGITS: readonly (readonly number[])[] = [
  [7, 5, 5, 5, 7], [2, 6, 2, 2, 7], [7, 1, 7, 4, 7], [7, 1, 7, 1, 7], [5, 5, 7, 1, 1],
  [7, 4, 7, 1, 7], [7, 4, 7, 5, 7], [7, 1, 1, 1, 1], [7, 5, 7, 5, 7], [7, 5, 7, 1, 7],
];
const DIGIT_W = 3, DIGIT_H = 5;
/** How wide a number is drawn: its digits with one pixel between them. Two digits are 7 px, so the numbers of two long ticks 10 px apart never touch. */
const numberWidth = (n: number) => String(n).length * (DIGIT_W + 1) - 1;

/** Draws `n` with its top left pixel at (x, y). */
function number(px: Uint8Array, n: number, x: number, y: number, c: Colour): void {
  [...String(n)].forEach((d, i) => DIGITS[Number(d)].forEach((bits, row) => {
    for (let col = 0; col < DIGIT_W; col++) if (bits & (4 >> col)) dot(px, x + i * (DIGIT_W + 1) + col, y + row, c);
  }));
}

/** The canvas rows of the rulers across (one through each row of Keys) and the canvas columns of the rulers down (one through each column of Keys). */
export const RULER_ROWS = [37, 136, 235], RULER_COLUMNS = [40, 140, 240, 340, 440];
/** A tick at every 5 is this long, at every 10 this long; a number starts this far from its ruler, so the pixels between hold ticks only. */
const TICK_5 = 3, TICK_10 = 6, NUMBER_FROM = 8;
/** How far a ruler's own marks reach from its line: its ticks, and for a ruler down its numbers too (two digits). */
const TICKS_REACH = TICK_10 + 1, DOWN_REACH = NUMBER_FROM + 7;

/**
 * The ruler picture, 480 x 272 RGB, the same every time: for reading off the device which canvas pixels show through each
 * Key. Black, with a ruler across each row of Keys (canvas rows 37, 136 and 235) and a ruler down each column of Keys
 * (canvas columns 40, 140, 240, 340 and 440). Each runs from edge to edge, through the void, since the pixels under the
 * frame's edge are what it is for.
 *
 * A ruler across: on its row every even x is lit, so single pixels can be counted; below it a tick 3 px long at every x
 * that divides by 5 and 6 px long at every x that divides by 10, and under each long tick `x / 10` in digits, from 8 px
 * below the row. A ruler down is the same with y: ticks to the right, `y / 10` from 8 px right of the column. Rulers across
 * are white and rulers down yellow, so a number is known for its axis.
 *
 * Where the two cross the numbers give way, so none is drawn over another ruler's marks: a ruler across has no number where
 * it would lie over a ruler down, its ticks or its numbers (the two numbers at and after each crossing), and a ruler down
 * has none where it would lie over a ruler across or its ticks (the one number just after each crossing). The ticks there
 * are still counted from the numbers on either side.
 */
function rulerPixels(): Uint8Array {
  const px = new Uint8Array(W * H * 3);
  const near = (lo: number, hi: number, lines: number[], reach: number) => lines.some((l) => lo < l + reach && hi >= l);
  for (const row of RULER_ROWS) {
    for (let x = 0; x < W; x++) {
      if (x % 2 === 0) dot(px, x, row, WHITE);
      if (x % 5 !== 0) continue;
      const long = x % 10 === 0;
      for (let d = 1; d <= (long ? TICK_10 : TICK_5); d++) dot(px, x, row + d, WHITE);
      if (!long) continue;
      const n = x / 10, w = numberWidth(n), left = Math.max(0, x - (w >> 1));
      if (!near(left, left + w - 1, RULER_COLUMNS, DOWN_REACH)) number(px, n, left, row + NUMBER_FROM, WHITE);
    }
  }
  for (const col of RULER_COLUMNS) {
    for (let y = 0; y < H; y++) {
      if (y % 2 === 0) dot(px, col, y, YELLOW);
      if (y % 5 !== 0) continue;
      const long = y % 10 === 0;
      for (let d = 1; d <= (long ? TICK_10 : TICK_5); d++) dot(px, col + d, y, YELLOW);
      if (!long) continue;
      const top = Math.max(0, y - (DIGIT_H >> 1));
      if (!near(top, top + DIGIT_H - 1, RULER_ROWS, TICKS_REACH)) number(px, y / 10, col + NUMBER_FROM, top, YELLOW);
    }
  }
  return px;
}

/**
 * What a Key Screen shows while that probe is set: the whole canvas, 480 x 272 RGB, in a buffer of its own. A column or a
 * row: black, with the one line white, exactly one pixel wide (`at` is the column's x, 0 to 479, or the row's y, 0 to 271;
 * a RangeError for any other). The ruler: the ruler picture (see rulerPixels).
 */
export function probePixels(p: ProbePicture): Uint8Array {
  if (p.show === "ruler") return rulerPixels();
  if (!Number.isInteger(p.at) || p.at < 0 || p.at >= PROBE_LINES[p.show]) throw new RangeError(`there is no ${p.show} ${p.at}`);
  const px = new Uint8Array(W * H * 3);
  if (p.show === "column") for (let y = 0; y < H; y++) dot(px, p.at, y, WHITE);
  else for (let x = 0; x < W; x++) dot(px, x, p.at, WHITE);
  return px;
}
