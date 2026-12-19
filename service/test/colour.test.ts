import { expect, test } from "bun:test";
import { discColour, discPixels, discPlace, parseHex, remember, SWATCHES } from "../bench/colour";

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const near = (a: string, b: string, by: number) => channels(a).every((c, i) => Math.abs(c - channels(b)[i]) <= by);
/** The smaller angle between two hues, in degrees. */
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

test("parseHex takes six or three digits, with or without the #, in either case", () => {
  expect(parseHex("#3AA686")).toBe("#3aa686");
  expect(parseHex(" 3aa686 ")).toBe("#3aa686");
  expect(parseHex("#abc")).toBe("#aabbcc");
  expect(parseHex("nope")).toBeNull();
  expect(parseHex("#12345")).toBeNull();
  expect(parseHex("")).toBeNull();
});

test("the primaries sit on the rim at their OKLab hues", () => {
  for (const [hex, hue] of [["#ff0000", 29.23], ["#00ff00", 142.5], ["#0000ff", 264.05]] as const) {
    const p = discPlace(hex);
    expect(apart(p.hue, hue)).toBeLessThan(0.1);
    expect(p.sat).toBeGreaterThan(0.99);
  }
});

test("white, grey and black sit at the centre", () => {
  for (const hex of ["#ffffff", "#808080", "#000000"]) expect(discPlace(hex).sat).toBeLessThan(0.005);
  expect(discColour(123, 0)).toBe("#ffffff");
});

test("a rim colour comes back from its own place", () => {
  for (const hex of ["#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#ff8000", "#0080ff"]) {
    const p = discPlace(hex);
    expect(near(discColour(p.hue, p.sat), hex, 1)).toBe(true);
  }
});

test("a pale colour comes back from its own place", () => {
  for (const hex of ["#ffc0c0", "#c0ffe0", "#e0d0ff", "#ffe8b0"]) {
    const p = discPlace(hex);
    expect(near(discColour(p.hue, p.sat), hex, 1)).toBe(true);
  }
});

test("every place on the disc is a colour at full strength: one channel at 255, none out of range", () => {
  for (let hue = 0; hue < 360; hue += 7) {
    for (const sat of [0, 0.1, 0.35, 0.5, 0.8, 1]) {
      const c = channels(discColour(hue, sat));
      expect(Math.max(...c)).toBe(255);
      expect(Math.min(...c)).toBeGreaterThanOrEqual(0);
    }
  }
});

test("the rim is fully saturated: one channel at 0", () => {
  for (let hue = 0; hue < 360; hue += 5) expect(Math.min(...channels(discColour(hue, 1)))).toBeLessThanOrEqual(1);
});

test("a darker colour has the place of its full-strength colour", () => {
  const full = discPlace("#ff8000"), dark = discPlace("#894200");
  expect(apart(full.hue, dark.hue)).toBeLessThan(1);
  expect(Math.abs(full.sat - dark.sat)).toBeLessThan(0.02);
});

test("moving along a radius keeps the hue", () => {
  for (let hue = 0; hue < 360; hue += 15) {
    for (const sat of [0.3, 0.6, 0.9]) expect(apart(discPlace(discColour(hue, sat)).hue, hue)).toBeLessThan(2);
  }
});

test("saturation outside 0 to 1 is held to the disc, and any angle is a hue", () => {
  expect(discColour(40, 3)).toBe(discColour(40, 1));
  expect(discColour(40, -1)).toBe("#ffffff");
  expect(discColour(400, 0.5)).toBe(discColour(40, 0.5));
  expect(discColour(-320, 0.5)).toBe(discColour(40, 0.5));
});

test("remember keeps the newest first, each colour once, and no more than six", () => {
  expect(remember([], "#FF0000")).toEqual(["#ff0000"]);
  expect(remember(["#00ff00", "#ff0000"], "#ff0000")).toEqual(["#ff0000", "#00ff00"]);
  const seven = ["#000001", "#000002", "#000003", "#000004", "#000005", "#000006"];
  expect(remember(seven, "#000007")).toEqual(["#000007", "#000001", "#000002", "#000003", "#000004", "#000005"]);
  expect(remember(["junk", "#00ff00"], "#ff0000")).toEqual(["#ff0000", "#00ff00"]);
});

test("the swatches are eight colours a parseHex would leave alone", () => {
  expect(SWATCHES.length).toBe(8);
  for (const s of SWATCHES) expect(parseHex(s)).toBe(s);
});

test("discPixels draws a disc: white at the centre, red where red is, clear outside", () => {
  const size = 64, px = discPixels(size);
  expect(px.length).toBe(size * size * 4);
  const at = (x: number, y: number) => [...px.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
  const [r, g, b, a] = at(32, 32);
  expect(Math.min(r, g, b)).toBeGreaterThan(235);
  expect(a).toBe(255);
  expect(at(0, 0)[3]).toBe(0);
  expect(at(63, 63)[3]).toBe(0);
  // red is at 29.23 degrees, counter-clockwise from the right: near the rim there, the pixel is close to pure red
  const rad = (29.23 * Math.PI) / 180, d = 29;
  const [rr, rg, rb] = at(Math.round(31.5 + d * Math.cos(rad)), Math.round(31.5 - d * Math.sin(rad)));
  expect(rr).toBe(255);
  expect(rg).toBeLessThan(80);
  expect(rb).toBeLessThan(80);
});
