import { expect, test } from "bun:test";
import { LEDS, ledSeats, unitIndex } from "../src/leds/layout";
import type { LightKind } from "../src/messages";

const KINDS: LightKind[] = ["base", "fader", "knob"];

test("a Base has 22 LEDs in one Light, a Fader module 40 in tracks of 8, a Knob module 9 in rings of 3", () => {
  expect(LEDS).toEqual({ base: { count: 22, perLight: 22 }, fader: { count: 40, perLight: 8 }, knob: { count: 9, perLight: 3 } });
});

test("every LED of each kind has one seat, by its number among the Module's LEDs", () => {
  for (const kind of KINDS) {
    const seats = ledSeats(kind);
    expect(seats).toHaveLength(LEDS[kind].count);
    const lights = LEDS[kind].count / LEDS[kind].perLight;
    for (let light = 0; light < lights; light++) {
      expect(seats.filter((s) => s.light === light).map((s) => s.led)).toEqual(Array.from({ length: LEDS[kind].perLight }, (_, i) => i));
    }
    seats.forEach((s, i) => expect(unitIndex(kind, s.light, s.led)).toBe(i));
    for (const s of seats) {
      expect(s.x).toBeGreaterThanOrEqual(0); expect(s.x).toBeLessThanOrEqual(1);
      expect(s.y).toBeGreaterThanOrEqual(0); expect(s.y).toBeLessThanOrEqual(1);
    }
    expect(new Set(seats.map((s) => `${s.x},${s.y}`)).size).toBe(seats.length);
  }
});

test("the Base's LEDs run round its edge: 6 on each long edge and 5 on each short one", () => {
  const seats = ledSeats("base");
  expect(seats.filter((s) => s.y === 0)).toHaveLength(6);
  expect(seats.filter((s) => s.y === 1)).toHaveLength(6);
  expect(seats.filter((s) => s.x === 0)).toHaveLength(5);
  expect(seats.filter((s) => s.x === 1)).toHaveLength(5);
  expect(seats[0]).toEqual({ light: 0, led: 0, x: 1 / 12, y: 0 }); // the left end of the top edge, then clockwise
  expect(seats[6].x).toBe(1);
  expect(seats[11].y).toBe(1);
  expect(seats[11].x).toBeGreaterThan(seats[16].x); // the bottom edge from right to left
  expect(seats[17].y).toBeGreaterThan(seats[21].y); // up the left edge
});

test("a track's LED 0 is at the bottom, and a ring's at the top", () => {
  const fader = ledSeats("fader");
  expect(fader[0].y).toBeGreaterThan(fader[7].y);
  expect(fader[8].x).toBeGreaterThan(fader[0].x);
  const knob = ledSeats("knob");
  expect(knob[0].y).toBeLessThan(knob[1].y);
  expect(knob[1].x).toBeGreaterThan(knob[2].x); // clockwise
});

test("unitIndex throws for an LED there is not", () => {
  expect(() => unitIndex("knob", 3, 0)).toThrow(RangeError);
  expect(() => unitIndex("knob", 0, 3)).toThrow(RangeError);
  expect(() => unitIndex("base", 0, 22)).toThrow(RangeError);
  expect(() => unitIndex("fader", 1.5, 0)).toThrow(RangeError);
  expect(unitIndex("fader", 4, 7)).toBe(39);
});
