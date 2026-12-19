// The built-in Applets that draw (Picture, Drift and Ripple), run from the real built-ins folder over the WebSocket and the
// fake MasterHub; and Drift placed by the Service itself on a first start. What they show is read from the pictures the fake
// Key and Dial modules received.
import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { FRAMES_MAX_BYTES } from "../src/applets/kit";
import { keyWindow, surfaceRect } from "../src/places";
import { startService } from "../src/service";
import type { Transport } from "../src/transport/types";
import { FakeMasterHub } from "../src/simulated/fake-masterhub";
import { boot, FAST, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

/** The built-in Applets, as the Service ships them. */
const BUILTIN = join(import.meta.dir, "../applets");
/** state.json as the Service wrote it before Applets. */
const BEFORE_APPLETS = join(import.meta.dir, "fixtures/state-before-applets.json");

let h: Harness;
const dirs: string[] = [];
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined as unknown as Harness;
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  }
});

/** A new folder of the test's own, removed after the test. */
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0], GREEN: RGB = [0, 255, 0], BLUE: RGB = [0, 0, 255], BLACK: RGB = [0, 0, 0];
const KEYS = Array.from({ length: 15 }, (_, i) => `key:${i}`);
const centre = (index: number): [number, number] => { const w = keyWindow(index); return [w.x + Math.floor(w.width / 2), w.y + Math.floor(w.height / 2)]; };
/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;
const lit = (rgb: RGB) => Math.max(...rgb) > 40;

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], settings?: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...(settings ? { settings } : {}), id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

/** Uploads a file and returns its name. */
async function upload(c: TestClient, bytes: Uint8Array): Promise<string> {
  const m = await c.file(bytes, `f${Math.random()}`);
  if (m.type !== "file") throw new Error(`upload refused: ${m.message}`);
  return m.file;
}

/** Until the newest picture the fake received for that Screen satisfies `ok`; returns it decoded. */
async function newest(target: "panel" | "dial", ok: (img: Awaited<ReturnType<typeof decodeRgb>>) => boolean, ms = 2000) {
  const end = performance.now() + ms;
  let seen: Uint8Array | undefined;
  for (;;) {
    const last = h.fake.images(target).at(-1);
    if (last && last !== seen) {
      seen = last;
      const img = await decodeRgb(last);
      if (ok(img)) return img;
    }
    if (performance.now() > end) throw new Error(`no ${target} picture as wanted within ${ms} ms`);
    await Bun.sleep(5);
  }
}

/** Until the newest Key Screen picture shows each colour at the centre of its Key's window. */
const keysShow = (want: Record<number, RGB>, ms = 2000) =>
  newest("panel", (img) => Object.entries(want).every(([i, rgb]) => near(pixel(img, ...centre(Number(i))), rgb)), ms);

/** A PNG `w` x `h`, its left half one colour and its right half another. */
async function halves(w: number, h: number, left: RGB, right: RGB): Promise<Uint8Array> {
  const raw = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(x < w / 2 ? left : right, (y * w + x) * 3);
  return new Uint8Array(await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer());
}

// --- Picture ---

test("Picture spans its Surface: a half-red, half-blue picture on Keys 6 and 7 is red in Key 6 and blue in Key 7", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  const file = await upload(c, await halves(200, 100, RED, BLUE));
  await place(c, "picture", ["key:6", "key:7"], { picture: { file } });
  await keysShow({ 6: RED, 7: BLUE });
});

test("Picture shows `pressed` while one of its Keys is down, and the picture again once none is", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  const picture = await upload(c, await halves(200, 100, RED, BLUE));
  const pressed = await upload(c, await solidPng(40, 40, GREEN));
  await place(c, "picture", ["key:6", "key:7"], { picture: { file: picture }, pressed: { file: pressed } });
  await keysShow({ 6: RED, 7: BLUE });
  h.fake.input("key", keysDown(7));
  await keysShow({ 6: GREEN, 7: GREEN });
  h.fake.input("key", keysDown());
  await keysShow({ 6: RED, 7: BLUE });
});

test("Picture plays an animated GIF: both frames of a red and blue GIF at 100 ms reach the device within 400 ms", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  const strip = new Uint8Array(8 * 16 * 3);
  for (let i = 0; i < 8 * 16; i++) strip.set(i < 64 ? RED : BLUE, i * 3);
  const gif = new Uint8Array(await sharp(strip, { raw: { width: 8, height: 16, channels: 3, pageHeight: 8 } }).gif({ delay: [100, 100], loop: 0 }).toBuffer());
  const file = await upload(c, gif);
  const from = h.fake.images("panel").length;
  const placed = performance.now();
  await place(c, "picture", ["key:6"], { picture: { file } });
  const seen = new Set<string>();
  let next = from;
  while (seen.size < 2 && performance.now() - placed < 400) {
    const images = h.fake.images("panel");
    for (; next < images.length; next++) {
      const rgb = pixel(await decodeRgb(images[next]), ...centre(6));
      if (near(rgb, RED)) seen.add("red");
      if (near(rgb, BLUE)) seen.add("blue");
    }
    await Bun.sleep(5);
  }
  expect([...seen].sort()).toEqual(["blue", "red"]);
});

test("Picture with no picture shows nothing: the hand-set Key image shows", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 6, id: "i" }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image" && m.id === "i");
  await keysShow({ 6: RED });
  const p = await place(c, "picture", ["key:6"]);
  expect(p.state).toBe("running");
  await Bun.sleep(300); // long enough for it to start and show anything it would
  await keysShow({ 6: RED }, 100);
});

test("Review Focus 5: Picture whose picture is an uploaded text file says so once, shows nothing, and keeps running", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  const file = await upload(c, new TextEncoder().encode("This is not a picture.\n"));
  const p = await place(c, "picture", ["key:6"], { picture: { file } });
  const line = await c.next((m) => m.type === "applet-log" && m.placement === p.placement, 2000);
  expect(line.line).toStartWith("cannot use picture: ");
  const rest = await c.collect(300);
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === p.placement)).toEqual([]);
  expect(rest.filter((m) => m.type === "placement" && m.placement === p.placement)).toEqual([]); // still running
  expect(h.logs.filter((l) => l.includes("crashed"))).toEqual([]);
  expect((await h.client()).hello.placements).toMatchObject([{ placement: p.placement, state: "running", error: null }]);
});

test("Picture whose picture is an SVG or a TIFF says `cannot use picture` once for each, shows nothing, and keeps running", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  const svg = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect width="72" height="72" fill="#ff0000"/></svg>`);
  const tiff = new Uint8Array(await sharp({ create: { width: 72, height: 72, channels: 3, background: "#ff0000" } }).tiff().toBuffer());
  const placed = [];
  for (const [bytes, key] of [[svg, 6], [tiff, 7]] as const) {
    const p = await place(c, "picture", [`key:${key}`], { picture: { file: await upload(c, bytes) } });
    const line = await c.next((m) => m.type === "applet-log" && m.placement === p.placement, 2000);
    expect(line.line).toBe("cannot use picture: not a PNG, JPEG, GIF or WebP picture");
    placed.push(p);
  }
  const rest = await c.collect(300);
  for (const p of placed) expect(rest.filter((m) => (m.type === "applet-log" || m.type === "placement") && m.placement === p.placement)).toEqual([]);
  expect(h.logs.filter((l) => l.includes("crashed"))).toEqual([]);
  await keysShow({ 6: BLACK, 7: BLACK }, 100); // the hand-set look: no red from either file
});

test("Picture whose animated GIF has too many frames for its Surface shows the first frame, says so once, and does not crash", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  const surface = surfaceRect([...Array(15).keys()]);
  const n = Math.floor(FRAMES_MAX_BYTES / (surface.width * surface.height * 4)) + 1; // one frame past the limit
  // 1x1 frames, red first, then blue and green in turn (the encoder folds a frame equal to the one before into it).
  const raw = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) raw.set(i === 0 ? RED : i % 2 === 1 ? BLUE : GREEN, i * 3);
  const gif = new Uint8Array(await sharp(raw, { raw: { width: 1, height: n, channels: 3, pageHeight: 1 } }).gif({ delay: Array(n).fill(20), loop: 0 }).toBuffer());
  const p = await place(c, "picture", KEYS, { picture: { file: await upload(c, gif) } });
  const line = await c.next((m) => m.type === "applet-log" && m.placement === p.placement, 3000);
  expect(line.line).toBe(`cannot play picture: ${n} frames at ${surface.width}x${surface.height} are over 128 MB of pixels; it shows the first frame`);
  await keysShow({ 0: RED, 7: RED, 14: RED });
  const rest = await c.collect(400);
  expect(rest.filter((m) => (m.type === "applet-log" || m.type === "placement") && m.placement === p.placement)).toEqual([]);
  expect(h.logs.filter((l) => l.includes("crashed"))).toEqual([]);
  await keysShow({ 0: RED, 7: RED, 14: RED }, 100); // still the first frame: it does not play
  expect((await h.client()).hello.placements).toMatchObject([{ placement: p.placement, state: "running", error: null }]);
});

// --- Drift ---

/** The idle gradient's palette, as src/idle.ts made it: 256 hues at saturation 0.55 and value 0.6. */
const PALETTE: RGB[] = Array.from({ length: 256 }, (_, i) => {
  const [s, v] = [0.55, 0.6];
  const hue = (i / 256) * 6, f = hue - Math.floor(hue);
  const [a, b, c] = [v * (1 - s), v * (1 - s * f), v * (1 - s * (1 - f))];
  const rgb = [[v, c, a], [b, v, a], [a, v, c], [a, b, v], [c, a, v], [v, a, b]][Math.floor(hue) % 6];
  return rgb.map((x) => Math.round(x * 255)) as RGB;
});

/**
 * Where on the hue turn the gradient's clock stood when the pixel at (x, y) of a Screen `w` x `h` was drawn, read from its
 * colour: the nearest palette hue, less the hue its position adds (a sixth of a turn across the Screen, a tenth down it).
 * Every pixel of pictures drawn at one time gives the same answer, give or take the rounding of the hue and the JPEG.
 * `off` is how far the colour is from the nearest palette hue (the largest channel difference).
 */
function clockAt(img: { data: Uint8Array; width: number }, x: number, y: number, [w, h]: [number, number]): { turn: number; off: number } {
  const rgb = pixel(img, x, y);
  let best = 0, off = Infinity;
  PALETTE.forEach((p, i) => {
    const d = Math.max(...p.map((v, k) => Math.abs(v - rgb[k])));
    if (d < off) { off = d; best = i; }
  });
  return { turn: (((best - (y * 24) / h - (x * 40) / w) % 256) + 256) % 256, off };
}
/** How far apart two points of the hue turn are, either way round. */
const apart = (a: number, b: number) => { const d = Math.abs(a - b) % 256; return Math.min(d, 256 - d); };

/** Each point's clock, checked to be a palette colour, and how far the clocks spread from the first point's. */
function spread(img: { data: Uint8Array; width: number }, points: [number, number][], screen: [number, number]): { turns: number[]; most: number } {
  const read = points.map(([x, y]) => clockAt(img, x, y, screen));
  for (const r of read) expect(r.off).toBeLessThanOrEqual(16); // a colour of the gradient's palette
  const turns = read.map((r) => r.turn);
  return { turns, most: Math.max(...turns.map((t) => apart(t, turns[0]))) };
}

test("Drift on all 15 Keys and on the Dial draws the former gradient at Screen pixel positions, at about 20 frames a second, and it moves", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  await place(c, "drift", KEYS);
  await place(c, "drift", ["dial"]);
  const panel = await newest("panel", (img) => [0, 7, 14].every((i) => lit(pixel(img, ...centre(i)))));
  const dial = await newest("dial", (img) => lit(pixel(img, 120, 120)));
  // One clock for every Key, across the Screen and down it: the gradient at absolute positions.
  const keys = spread(panel, [0, 4, 7, 10, 14].map(centre), [480, 272]);
  expect(keys.most).toBeLessThanOrEqual(4);
  // The Dial is its own Screen, a sixth of a turn across it as the idle picture was, on the same clock.
  const round = spread(dial, [[60, 60], [120, 120], [180, 180], [200, 40]], [240, 240]);
  expect(round.most).toBeLessThanOrEqual(4);
  expect(apart(round.turns[0], keys.turns[0])).toBeLessThanOrEqual(4);

  const from = { panel: h.fake.images("panel").length, dial: h.fake.images("dial").length };
  await Bun.sleep(500);
  for (const target of ["panel", "dial"] as const) {
    const later = h.fake.images(target).slice(from[target]);
    expect(later.length).toBeGreaterThanOrEqual(4); // about 10 at 20 a second
    expect(later.length).toBeLessThanOrEqual(13); // not a frame tick each (FAST ticks every 5 ms)
    expect(Buffer.compare(later[0], later.at(-1)!)).not.toBe(0); // it moves
  }
  // It moves within 200 ms.
  const before = h.fake.images("panel").at(-1)!;
  await Bun.sleep(200);
  expect(Buffer.compare(before, h.fake.images("panel").at(-1)!)).not.toBe(0);
});

test("Separate Drift Placements line up: at the inner edges of Key windows 1 and 2 the gradient goes on as within one Placement", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  await place(c, "drift", ["key:0", "key:1"]);
  await place(c, "drift", ["key:2"]);
  // One composed picture in which both have drawn: the clock is the same for both, so it is stubbed by the compose.
  const img = await newest("panel", (img) => [0, 1, 2].every((i) => lit(pixel(img, ...centre(i)))));
  // The columns nearest the inner edges (window 1 ends at x 183, window 2 starts at 195) whose JPEG blocks lie wholly inside
  // their window; and Key 0's centre, inside the first Placement but across a gap from Key 1.
  const rows = [24, 40, 56];
  const points: [number, number][] = [[42, 40], ...rows.map((y): [number, number] => [170, y]), ...rows.map((y): [number, number] => [210, y])];
  const { turns, most } = spread(img, points, [480, 272]);
  // A Placement that drew in its own Surface's pixels would be 16 hue steps off at x 210 (195 px of a sixth of a turn
  // across 480); one on a clock of its own, anywhere. The gradient's own step is one hue in 12 px.
  expect(most, `clocks ${turns.map((t) => t.toFixed(1)).join(", ")}`).toBeLessThanOrEqual(4);
});

// --- Ripple ---

test("Ripple: a press on Key 0 sends a ring, not a disc, to the Ripple Placement on Key 4 within 1.2 s; both show the hand-set look again by 1.5 s", async () => {
  h = await boot({ applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  for (const index of [0, 4]) {
    c.image({ type: "image", module: "key", index, id: `i${index}` }, await solidPng(72, 72, RED));
    await c.next((m) => m.type === "image" && m.id === `i${index}`);
  }
  await keysShow({ 0: RED, 4: RED });
  await place(c, "ripple", ["key:4"]);
  await place(c, "ripple", ["key:0"]);
  await Bun.sleep(300); // both started and listening: one not started by then is stuck (FAST appletStuckMs)

  // Every picture from the press on, with when it arrived.
  const arrived: { jpeg: Uint8Array; at: number }[] = [];
  let next = h.fake.images("panel").length;
  const watch = setInterval(() => {
    const images = h.fake.images("panel");
    for (; next < images.length; next++) arrived.push({ jpeg: images[next], at: performance.now() });
  }, 2);
  const pressed = performance.now();
  h.fake.input("key", keysDown(0));
  h.fake.input("key", keysDown());
  await Bun.sleep(1500 - (performance.now() - pressed));
  clearInterval(watch);

  // The ring is pale blue, the only thing on the Screen bluer than it is red: the hand-set red is the other way round, even
  // where the JPEG smears it at a window's corner, and Ripple draws over black.
  const ringIn = (img: Awaited<ReturnType<typeof decodeRgb>>, index: number) => {
    const w = keyWindow(index);
    for (let y = w.y; y < w.y + w.height; y++) for (let x = w.x; x < w.x + w.width; x++) {
      const [r, , b] = pixel(img, x, y);
      if (b > 40 && b > r) return true;
    }
    return false;
  };
  /** The first picture that arrived within `ms` of the press with the ring in that Key's window. */
  const firstWithRing = async (index: number, ms: number) => {
    for (const a of arrived) {
      if (a.at - pressed > ms) return undefined;
      const img = await decodeRgb(a.jpeg);
      if (ringIn(img, index)) return img;
    }
    return undefined;
  };
  // The pressed Key's own Placement draws the ring it sent.
  expect(await firstWithRing(0, 200), "a picture with the ring in Key window 0 within 200 ms of the press").toBeDefined();
  // While the ring's middle is 120 to 280 px out (past every pixel of Key window 0, short of window 4, 351.5 px away), Key 0's
  // window is black at its centre: a ring, not a disc, and black, not the hand-set red, as Ripple still draws there.
  const between = arrived.filter((a) => a.at - pressed >= 300 && a.at - pressed <= 700);
  expect(between.length).toBeGreaterThan(0);
  for (const a of between) expect(near(pixel(await decodeRgb(a.jpeg), ...centre(0)), BLACK)).toBe(true);
  // The other Placement draws it from the message, from the same clock.
  const reached = await firstWithRing(4, 1200);
  expect(reached, "a picture with the ring in Key window 4 within 1.2 s of the press").toBeDefined();
  expect(near(pixel(reached!, ...centre(4)), BLACK)).toBe(true); // over black, not over the hand-set red
  // It fades as it goes, so nothing pops out at the end: crossing Key 4 it is under half as bright as leaving Key 0.
  const brightest = async (index: number, from: number, to: number) => {
    const w = keyWindow(index);
    let most = 0;
    for (const a of arrived.filter((a) => a.at - pressed >= from && a.at - pressed <= to)) {
      const img = await decodeRgb(a.jpeg);
      for (let y = w.y; y < w.y + w.height; y++) for (let x = w.x; x < w.x + w.width; x++) {
        const [r, , b] = pixel(img, x, y);
        if (b > r) most = Math.max(most, b);
      }
    }
    return most;
  };
  const leaving = await brightest(0, 0, 100), crossing = await brightest(4, 800, 1400);
  expect(crossing, `brightest ${leaving} leaving Key 0, ${crossing} crossing Key 4`).toBeLessThan(leaving / 2);
  // The rings are gone at 1.3 s: both Keys show the hand-set look again.
  const last = await decodeRgb(h.fake.images("panel").at(-1)!);
  expect(near(pixel(last, ...centre(0)), RED)).toBe(true);
  expect(near(pixel(last, ...centre(4)), RED)).toBe(true);
  expect(ringIn(last, 0) || ringIn(last, 4)).toBe(false);
});

// --- Drift on a first start ---

const DRIFTS = [
  { applet: "drift", places: KEYS, settings: {}, pinned: false, state: "running", error: null },
  { applet: "drift", places: ["dial"], settings: {}, pinned: false, state: "running", error: null },
];

test("a first start, with nothing in the state directory, places Drift on the 15 Keys and Drift on the Dial, and saves them", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir, applets: { builtin: BUILTIN } });
  const c = await h.client();
  expect(c.hello.placements).toMatchObject(DRIFTS);
  const ids = c.hello.placements.map((p) => p.placement);
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  const saved = JSON.parse(await readFile(join(stateDir, "state.json"), "utf8"));
  expect(saved.placements.map((p: any) => p.id)).toEqual(ids);
  // The next start finds them saved, and adds none.
  h = await boot({ stateDir, applets: { builtin: BUILTIN } });
  expect((await h.client()).hello.placements.map((p) => p.placement)).toEqual(ids);
});

test("a start with a state.json, or with only a pinned.json, places nothing; nor does one with no state directory", async () => {
  const withState = await tempDir();
  const state = JSON.parse(await readFile(BEFORE_APPLETS, "utf8"));
  state.keys[3] = null; // no picture file to read
  await writeFile(join(withState, "state.json"), JSON.stringify(state));
  h = await boot({ stateDir: withState, applets: { builtin: BUILTIN } });
  expect((await h.client()).hello.placements).toEqual([]);
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  const withPins = await tempDir();
  await writeFile(join(withPins, "pinned.json"), JSON.stringify({ version: 1, placements: [] }));
  h = await boot({ stateDir: withPins, applets: { builtin: BUILTIN } });
  expect((await h.client()).hello.placements).toEqual([]);
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  h = await boot({ applets: { builtin: BUILTIN } });
  expect((await h.client()).hello.placements).toEqual([]);
});

test("a first start whose Applets hold no drift places nothing", async () => {
  h = await boot({ stateDir: await tempDir() }); // the fixtures as built-ins
  expect((await h.client()).hello.placements).toEqual([]);
});

// --- A start that fails ---

/** A port no one holds now. */
function freePort(): number {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = probe.port!;
  void probe.stop(true);
  return port;
}

/** True when a server can take the port. */
function portFree(port: number): boolean {
  try { void Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response() }).stop(true); return true; } catch { return false; }
}

/** The fake as a Transport whose start fails when the test says so. */
function failingTransport(): { transport: Transport; fail: () => void } {
  const fake = new FakeMasterHub({ timings: FAST });
  const failed = Promise.withResolvers<void>();
  const transport: Transport = {
    start: () => failed.promise,
    stop: () => fake.stop(),
    write: (id, reports) => fake.write(id, reports),
    setFeature: (id, report) => fake.setFeature(id, report),
    getFeature: (id, reportId) => fake.getFeature(id, reportId),
  };
  failed.promise.catch(() => {}); // the Service's start handles it; one that fails before start is called is no stray rejection
  return { transport, fail: () => failed.reject(new Error("no MasterHub here")) };
}

/** A WebSocket to /ws once the Service holds the port (tried every 5 ms until it does), and every message it is sent. */
async function connectWhileStarting(port: number): Promise<{ ws: WebSocket; answers: any[] }> {
  const end = performance.now() + 3000;
  for (;;) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), answers: any[] = [];
    ws.onmessage = (ev) => answers.push(JSON.parse(String(ev.data)));
    const open = await new Promise<boolean>((resolve) => { ws.onopen = () => resolve(true); ws.onerror = () => resolve(false); });
    if (open) return { ws, answers };
    if (performance.now() > end) throw new Error(`no Service on port ${port}`);
    await Bun.sleep(5);
  }
}

test("a start whose Transport fails after the Applet folders are read leaves the port free and saves nothing afterwards: no first-start Drift", async () => {
  const stateDir = await tempDir(), port = freePort(), logs: string[] = [];
  const { transport, fail } = failingTransport();
  const starting = startService({ transport, port, timings: { ...FAST, saveDelayMs: 200 }, log: (l) => logs.push(l), stateDir, applets: { builtin: BUILTIN, examples: false } });
  await until(() => logs.some((l) => l.startsWith("state: a first start: Drift placed")), 5000); // its save waits 200 ms
  fail();
  await expect(starting).rejects.toThrow("no MasterHub here");
  expect(portFree(port)).toBe(true);
  await Bun.sleep(400);
  expect(existsSync(join(stateDir, "state.json"))).toBe(false);
  expect(logs.filter((l) => l.includes("crashed"))).toEqual([]);
});

test("a start whose Transport fails before the Applet folders are read places nothing and saves nothing afterwards", async () => {
  const stateDir = await tempDir(), port = freePort(), logs: string[] = [];
  const { transport, fail } = failingTransport();
  fail();
  await expect(startService({ transport, port, timings: FAST, log: (l) => logs.push(l), stateDir, applets: { builtin: BUILTIN, examples: false } })).rejects.toThrow("no MasterHub here");
  expect(portFree(port)).toBe(true);
  await Bun.sleep(300);
  expect(logs.filter((l) => l.startsWith("state: a first start") || l.startsWith("applets listed"))).toEqual([]);
  expect(existsSync(join(stateDir, "state.json"))).toBe(false);
});

test("a start whose Transport fails after a Client uploaded a file leaves no temporary folder for it", async () => {
  const port = freePort(), logs: string[] = [];
  const kept = () => new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("masterhub-files-")));
  const before = kept();
  const { transport, fail } = failingTransport();
  const starting = startService({ transport, port, timings: FAST, log: (l) => logs.push(l), applets: { examples: false } });
  // A Client that connects while the Service starts, and uploads a file: it goes in the memory store's temporary folder.
  const { ws, answers } = await connectWhileStarting(port);
  await until(() => answers.some((m) => m.type === "hello"), 2000);
  const head = new TextEncoder().encode(JSON.stringify({ type: "file", id: "f" })), bytes = await solidPng(8, 8, RED);
  ws.send(new Uint8Array([...head, 0x0a, ...bytes]));
  await until(() => answers.some((m) => m.type === "file" && m.id === "f"), 2000);
  expect([...kept()].filter((n) => !before.has(n))).toHaveLength(1);
  fail();
  await expect(starting).rejects.toThrow("no MasterHub here");
  ws.close();
  expect(portFree(port)).toBe(true);
  expect([...kept()].filter((n) => !before.has(n))).toEqual([]);
});
