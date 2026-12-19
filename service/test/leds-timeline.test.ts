import { expect, test } from "bun:test";
import vectors from "./vectors/timelines.json";
import { brightest, colourAt, colourOf, FRAME_MS, KEYFRAMES_MAX, PERIOD_MAX, PHASE_MAX, posAt, rgbOf, SHARE, share, shared, SLOTS, timelineKey, timelineOf, type Timeline } from "../src/leds/timeline";

test("every vector of the contract", () => {
  const timelines = new Map<string, Timeline>();
  for (const [name, t] of Object.entries(vectors.timelines)) {
    timelines.set(name, { period: t.period, keyframes: t.keyframes.map((k) => ({ at: k.at, colour: colourOf(k.colour as [number, number, number]), fade: k.fade })) });
  }
  expect(timelines.size).toBe(8);
  expect(vectors.cases).toHaveLength(71);
  for (const c of vectors.cases) {
    const t = timelines.get(c.timeline)!;
    const said = `${c.timeline} at ${c.bus_time}, start ${c.start}, phase ${c.phase}`;
    expect(`${said}: ${posAt(t.period, c.bus_time, c.start, c.phase)}`).toBe(`${said}: ${c.position}`);
    expect(`${said}: ${colourAt(t, c.bus_time, c.start, c.phase).join(", ")}`).toBe(`${said}: ${c.colour.join(", ")}`);
  }
});

test("every timeline of the contract's vectors is one the Service takes", () => {
  for (const t of Object.values(vectors.timelines)) {
    const given = { period: t.period, keyframes: t.keyframes.map((k) => ({ at: k.at, colour: colourOf(k.colour as [number, number, number]), fade: k.fade })) };
    expect(timelineOf(given)).toEqual(given);
  }
});

test("the hand-checked rows of the contract", () => {
  const blink = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
  expect(colourAt(blink, 499, 0, 0)).toEqual([255, 0, 0]);
  expect(colourAt(blink, 500, 0, 0)).toEqual([0, 0, 0]);
  expect(posAt(1000, 5, 4294967290, 0)).toBe(11);
  expect(colourAt(blink, 5, 4294967290, 0)).toEqual([255, 0, 0]);
  expect(posAt(1000, 0, 2147483648, 0)).toBe(352);
  expect(posAt(1000, 10, 0, 65535)).toBe(545);
  expect(colourAt(blink, 10, 0, 65535)).toEqual([0, 0, 0]);
  const breathe = { period: 3000, keyframes: [{ at: 0, colour: "#000000", fade: true }, { at: 1500, colour: "#ff8001", fade: true }] };
  expect(colourAt(breathe, 749, 0, 0)).toEqual([127, 63, 0]);
  expect(colourAt(breathe, 1501, 0, 0)).toEqual([254, 127, 0]);
  const late = { period: 1000, keyframes: [{ at: 200, colour: "#0000ff", fade: false }, { at: 700, colour: "#00ff00", fade: true }] };
  expect(colourAt(late, 0, 0, 0)).toEqual([0, 255, 0]);
  expect(colourAt(late, 450, 0, 0)).toEqual([0, 127, 127]);
});

test("the share", () => {
  expect(share("#ff0000")).toBe("#ff0000"); // 255: within 330
  expect(share("#ffffff")).toBe("#6e6e6e"); // 765 -> 110 each
  expect(share("#ffff00")).toBe("#a5a500"); // 510 -> 165, 165, 0
  expect(share("#6e6e6e")).toBe("#6e6e6e"); // exactly 330 is not touched
  expect(shared({ period: 10, keyframes: [{ at: 0, colour: "#ffffff", fade: false }] }).keyframes[0].colour).toBe("#6e6e6e");
});

test("the share never leaves a colour over 330, and never touches one within it", () => {
  for (let r = 0; r < 256; r += 5) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 17) {
    const [x, y, z] = rgbOf(share(colourOf([r, g, b])));
    expect(x + y + z).toBeLessThanOrEqual(330);
    if (r + g + b <= 330) expect([x, y, z]).toEqual([r, g, b]);
  }
});

test("timelineOf", () => {
  expect(timelineOf("#FF0000")).toEqual({ period: 1, keyframes: [{ at: 0, colour: "#ff0000", fade: false }] });
  const given = { period: 100, keyframes: [{ at: 0, colour: "#AABBCC", fade: true, more: 1 }], extra: true };
  const taken = timelineOf(given);
  expect(taken).toEqual({ period: 100, keyframes: [{ at: 0, colour: "#aabbcc", fade: true }] }); // a copy: lower case, nothing else carried
  expect(typeof timelineOf({ period: 0, keyframes: [{ at: 0, colour: "#000000", fade: false }] })).toBe("string");
  expect(typeof timelineOf({ period: 65536, keyframes: [{ at: 0, colour: "#000000", fade: false }] })).toBe("string");
  expect(typeof timelineOf({ period: 100, keyframes: [] })).toBe("string");
  expect(typeof timelineOf({ period: 100, keyframes: Array.from({ length: 9 }, (_, i) => ({ at: i, colour: "#000000", fade: false })) })).toBe("string");
  expect(typeof timelineOf({ period: 100, keyframes: [{ at: 100, colour: "#000000", fade: false }] })).toBe("string"); // at must be under the period
  expect(typeof timelineOf({ period: 100, keyframes: [{ at: 5, colour: "#000000", fade: false }, { at: 5, colour: "#000000", fade: false }] })).toBe("string"); // rising
  expect(typeof timelineOf({ period: 100, keyframes: [{ at: 0.5, colour: "#000000", fade: false }] })).toBe("string");
  expect(typeof timelineOf({ period: 100, keyframes: [{ at: 0, colour: "red", fade: false }] })).toBe("string");
  expect(typeof timelineOf({ period: 100, keyframes: [{ at: 0, colour: "#000000" }] })).toBe("string"); // fade must be said
  for (const v of [undefined, null, 5, "red", "#fff", [], { period: 100 }, { keyframes: [] }, { period: "100", keyframes: [{ at: 0, colour: "#000000", fade: false }] }, { period: 100, keyframes: [null] }]) expect(typeof timelineOf(v)).toBe("string");
  expect(timelineOf({ period: 100, keyframes: [{ at: 100, colour: "#000000", fade: false }] })).toBe("keyframe 1 is at 100: it must be under the period, 100");
  expect(timelineOf({ period: 65535, keyframes: Array.from({ length: 8 }, (_, i) => ({ at: i * 9000, colour: "#010203", fade: i % 2 === 0 })) })).toMatchObject({ period: 65535 });
});

test("brightest and timelineKey", () => {
  const t = { period: 100, keyframes: [{ at: 0, colour: "#000000", fade: false }, { at: 10, colour: "#00ff00", fade: true }, { at: 20, colour: "#ff0000", fade: false }] };
  expect(brightest(t)).toBe("#00ff00"); // the first of the two as bright
  expect(timelineKey(t)).toBe(timelineKey(structuredClone(t)));
  expect(timelineKey(t)).not.toBe(timelineKey({ ...t, period: 101 }));
  const other = structuredClone(t);
  other.keyframes[1].fade = false;
  expect(timelineKey(t)).not.toBe(timelineKey(other));
});

test("the numbers the Service, its guard and the simulated unit all take from one place are the contract's and the design's, written out here", () => {
  // The firmware's contract (docs/per-led.md there), "What a unit holds": "16 timeline slots, 0 to 15. A slot is empty or
  // holds a period (1 to 65535 ms) and 1 to 8 keyframes." "Drawing": "A frame is drawn at every bus time divisible by 20".
  // `84`: "a phase in ms (2 bytes) for each LED". The design, "The power limit": "held to a total of 330".
  // The simulated unit (its referee) imports these very constants, so a wrong one would pass every other test: not this one.
  expect(SLOTS).toBe(16);
  expect(KEYFRAMES_MAX).toBe(8);
  expect(SHARE).toBe(330);
  expect(PERIOD_MAX).toBe(65535);
  expect(PHASE_MAX).toBe(65535);
  expect(FRAME_MS).toBe(20);
  // and they are what is done with them: a 9th keyframe is refused, white comes out as 110 each
  const nine = { period: 1000, keyframes: Array.from({ length: 9 }, (_, i) => ({ at: i * 100, colour: "#000000", fade: false })) };
  expect(typeof timelineOf(nine)).toBe("string");
  expect(typeof timelineOf({ ...nine, keyframes: nine.keyframes.slice(0, 8) })).toBe("object");
  expect(share("#ffffff")).toBe("#6e6e6e");
  expect(share("#ff4b00")).toBe("#ff4b00"); // 255 + 75 + 0 = 330: at the share, untouched
  expect(share("#ff4c00")).not.toBe("#ff4c00"); // 331: over it
});
