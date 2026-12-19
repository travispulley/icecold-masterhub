// Where each LED sits. One table for each kind of Module with Lighting: for every LED, by its number among the Module's LEDs
// (the number the firmware contract's report 84 uses), its Light, its number in that Light, and its place in the Module's
// outline.
//
// THE TABLES ARE ASSUMED. What is known: a Base has 22 LEDs in one Light, facing sideways round the edge of its board, 5
// along each short edge and 6 along each long edge (seen on an opened Base, 2026-12-12); a Fader module has 40 in 5 Lights of
// 8 (two chains of 20); a Knob module 9 in 3 Lights of 3. Not known: which LED of a Base is first on its data line and
// which way round they run; the order of the LEDs within a track or a ring, and which chain holds which track. Correcting a
// table here corrects every Applet and Client that goes by where an LED sits.
import type { LightKind } from "../messages";

/** How many LEDs a Module of each kind has, and how many each of its Lights has. */
export const LEDS: Record<LightKind, { count: number; perLight: number }> = {
  base: { count: 22, perLight: 22 },
  fader: { count: 40, perLight: 8 },
  knob: { count: 9, perLight: 3 },
};

/** One LED: its Light, its number in that Light, and where it sits in the Module's outline, 0 to 1: x to the right, y down. */
export interface LedSeat { light: number; led: number; x: number; y: number }

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const seat = (light: number, led: number, x: number, y: number): LedSeat => Object.freeze({ light, led, x, y });

/**
 * Assumed: LED 0 at the left end of the top edge, then clockwise: 6 along the top, 5 down the right, 6 along the bottom
 * from right to left, 5 up the left. The top and bottom are the long edges.
 */
const BASE: readonly LedSeat[] = [
  ...range(6).map((i) => [(2 * i + 1) / 12, 0]),
  ...range(5).map((i) => [1, (2 * i + 1) / 10]),
  ...range(6).map((i) => [(11 - 2 * i) / 12, 1]),
  ...range(5).map((i) => [0, (9 - 2 * i) / 10]),
].map(([x, y], i) => seat(0, i, x, y));

/** Assumed: track `t` (0 to 4, left to right) has the unit's LEDs 8t to 8t + 7, LED 0 at the bottom of the track. */
const FADER: readonly LedSeat[] = range(5).flatMap((t) => range(8).map((led) => seat(t, led, (2 * t + 1) / 10, (15 - 2 * led) / 16)));

/** Assumed: ring `k` (0 to 2, left to right) has the unit's LEDs 3k to 3k + 2, LED 0 at the top, then clockwise by a third of a turn. */
const RING = 0.12;
const KNOB: readonly LedSeat[] = range(3).flatMap((k) => range(3).map((led) => {
  const turn = (led * 2 * Math.PI) / 3;
  return seat(k, led, (2 * k + 1) / 6 + RING * Math.sin(turn), 0.5 - RING * Math.cos(turn));
}));

const SEATS: Record<LightKind, readonly LedSeat[]> = { base: Object.freeze(BASE), fader: Object.freeze(FADER), knob: Object.freeze(KNOB) };

/** The seats of one kind of Module, by the LED's number among the Module's LEDs. */
export function ledSeats(kind: LightKind): readonly LedSeat[] {
  return SEATS[kind];
}

/** An LED's number among its Module's LEDs, from its Light and its number there. Throws RangeError for an LED there is not. */
export function unitIndex(kind: LightKind, light: number, led: number): number {
  const { count, perLight } = LEDS[kind];
  if (!Number.isInteger(light) || !Number.isInteger(led) || light < 0 || light >= count / perLight || led < 0 || led >= perLight) {
    throw new RangeError(`a ${kind === "base" ? "Base" : `${kind[0].toUpperCase()}${kind.slice(1)} module`} has no LED ${led} of Light ${light}`);
  }
  return light * perLight + led;
}
