// Void pixels are black unless a Key module's void is opened: the last step of composing a Key Screen blacks every pixel in
// no Key window, so nothing lit between the Keys bleeds into a window's edge. `void: "shown"` on a `screen` write sends them
// as they were written. It is part of the hand-set look: an undo step, saved with the state, carried by Presets.
import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SIZES } from "../src/constants";
import type { Nudge } from "../src/messages";
import { composeKey, composeKeyPixels, encode, type Fitted, type KeyOverlay } from "../src/pictures";
import { isVoid, KEY_WINDOWS, surfaceRect } from "../src/places";
import { probePixels } from "../src/probe";
import { boot, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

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
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}

type RGB = [number, number, number];
const [W, H] = SIZES.panel;
const BLACK: RGB = [0, 0, 0], GREEN: RGB = [0, 200, 0], WHITE: RGB = [255, 255, 255];
const counts = (undo: number, redo: number) => ({ type: "history" as const, undo, redo });
const isScreen = (m: any) => m.type === "screen";

// ---------- on composed pixels, before JPEG coding ----------

const at = (px: Uint8Array, x: number, y: number): number[] => [...px.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)];
const solid = (width: number, height: number, c: number[]): Uint8Array => {
  const data = new Uint8Array(width * height * c.length);
  for (let i = 0; i < width * height; i++) data.set(c, i * c.length);
  return data;
};
const PANEL_GREEN: Fitted = { jpeg: new Uint8Array(), rgb: solid(W, H, GREEN), width: W, height: H };
const NONE: null[] = Array<null>(15).fill(null);
const only = <T,>(index: number, v: T): (T | null)[] => { const a: (T | null)[] = Array(15).fill(null); a[index] = v; return a; };
/** A 72x72 picture whose every pixel says where it came from. */
const G: Fitted = (() => {
  const rgb = new Uint8Array(72 * 72 * 3);
  for (let j = 0; j < 72; j++) for (let i = 0; i < 72; i++) rgb.set([i * 3, j * 3, 99], (j * 72 + i) * 3);
  return { jpeg: new Uint8Array(), rgb, width: 72, height: 72 };
})();

test("by default every void pixel is black under a Whole-panel image of one colour, and every window is untouched to the pixel at every edge", () => {
  const px = composeKeyPixels(PANEL_GREEN, NONE, null, NONE);
  expect(px).toEqual(composeKeyPixels(PANEL_GREEN, NONE, null, NONE, null, "black")); // black is the default
  let voids = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const want = isVoid(x, y) ? BLACK : GREEN;
    if (isVoid(x, y)) voids++;
    if (at(px, x, y).join() !== want.join()) throw new Error(`(${x}, ${y}), ${isVoid(x, y) ? "void" : "in a window"}, is ${at(px, x, y)}, not ${want}`);
  }
  expect(voids).toBe(38731);
  // said again at every edge of every window: the outermost pixel inside is the panel's, the first one outside is black
  for (const w of KEY_WINDOWS) {
    const x1 = w.x + w.width - 1, y1 = w.y + w.height - 1, mx = w.x + 40, my = w.y + 37;
    for (const [x, y] of [[w.x, my], [x1, my], [mx, w.y], [mx, y1], [w.x, w.y], [x1, w.y], [w.x, y1], [x1, y1]]) expect(at(px, x, y)).toEqual(GREEN);
    for (const [x, y] of [[w.x - 1, my], [x1 + 1, my], [mx, w.y - 1], [mx, y1 + 1], [w.x - 1, w.y - 1], [x1 + 1, y1 + 1]]) {
      if (x >= 0 && x < W && y >= 0 && y < H) expect(at(px, x, y)).toEqual(BLACK);
    }
  }
  expect(PANEL_GREEN.rgb.every((v, i) => v === (i % 3 === 1 ? 200 : 0))).toBe(true); // the held Whole-panel image is not blacked: the void is there again when it is shown
});

test("with the void shown, void pixels are sent as they were written", () => {
  const px = composeKeyPixels(PANEL_GREEN, NONE, null, NONE, null, "shown");
  expect(px).toEqual(PANEL_GREEN.rgb);
  expect(px).not.toBe(PANEL_GREEN.rgb);
});

test("the void is blacked last, after Key images and Applets' pictures: every window is as it is with the void shown", () => {
  const nudges: Nudge[] = Array.from({ length: 15 }, () => ({ x: 0, y: 0 }));
  nudges[7] = { x: 5, y: 5 };
  nudges[0] = { x: -5, y: -5 };
  const rect = surfaceRect([8, 9]);
  const surface: KeyOverlay = { from: "surface", rect, pixels: { data: solid(rect.width, rect.height, [0, 0, 220]), width: rect.width, height: rect.height } };
  const overlays = only<KeyOverlay>(3, { from: "key", pixels: { data: solid(72, 72, [220, 0, 0, 128]), width: 72, height: 72 } });
  overlays[8] = surface; overlays[9] = surface;
  const keys = only(7, G); keys[0] = G;
  const black = composeKeyPixels(PANEL_GREEN, keys, nudges, overlays);
  const shown = composeKeyPixels(PANEL_GREEN, keys, nudges, overlays, null, "shown");
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const want = isVoid(x, y) ? BLACK : at(shown, x, y);
    if (at(black, x, y).join() !== want.join()) throw new Error(`(${x}, ${y}) is ${at(black, x, y)}, not ${want}`);
  }
  expect(at(shown, 290, 120)).toEqual(GREEN); // between Keys 7 and 8: the panel's when shown
  // with no Whole-panel image the void is black either way
  expect(composeKeyPixels(null, keys, nudges, overlays)).toEqual(composeKeyPixels(null, keys, nudges, overlays, null, "shown"));
});

test("a probe shows over everything, the void included, whatever the Module's void is", () => {
  for (const probe of [{ show: "row", at: 85 }, { show: "column", at: 90 }, { show: "ruler" }] as const) {
    const px = composeKeyPixels(PANEL_GREEN, only(7, G), null, NONE, probe);
    expect(px).toEqual(probePixels(probe));
    expect(px).toEqual(composeKeyPixels(PANEL_GREEN, only(7, G), null, NONE, probe, "shown"));
  }
  // a line that lies in the void is lit from end to end
  const row = composeKeyPixels(PANEL_GREEN, NONE, null, NONE, { show: "row", at: 85 });
  for (const x of [0, 40, 90, 240, 479]) expect(at(row, x, 85)).toEqual(WHITE);
  const column = composeKeyPixels(null, NONE, null, NONE, { show: "column", at: 90 });
  for (const y of [0, 37, 85, 271]) expect(at(column, 90, y)).toEqual(WHITE);
});

test("composeKey codes the same pixels: black void by default, the void as written when shown", async () => {
  expect(await composeKey(PANEL_GREEN, NONE, null, NONE)).toEqual(await encode(composeKeyPixels(PANEL_GREEN, NONE, null, NONE, null, "black"), W, H));
  expect(await composeKey(PANEL_GREEN, NONE, null, NONE, null, "shown")).toEqual(await encode(PANEL_GREEN.rgb, W, H));
  expect(await composeKey(PANEL_GREEN, NONE, null, NONE)).not.toEqual(await composeKey(PANEL_GREEN, NONE, null, NONE, null, "shown"));
});

// ---------- through the Service ----------

/** Void pixels well away from any window (JPEG coding rings at a hard edge), and window pixels well inside. */
const VOID_AT: [number, number][] = [[90, 136], [190, 40], [290, 235], [389, 136], [240, 86], [40, 185], [90, 86]];
const WINDOW_AT: [number, number][] = [[40, 37], [240, 136], [440, 235], [140, 235], [340, 37]];

/** Until `/shown/<module>` has each of these colours at its pixel, to within 40 a channel. */
async function shows(want: [number, number, RGB][], module = "key"): Promise<void> {
  const end = performance.now() + 3000;
  let got: RGB[] = [];
  for (;;) {
    const res = await h.http(`/shown/${module}`);
    if (res.status === 200) {
      const img = await decodeRgb(new Uint8Array(await res.arrayBuffer()));
      got = want.map(([x, y]) => pixel(img, x, y));
      if (want.every(([, , rgb], i) => near(got[i], rgb, 40))) return;
    }
    if (performance.now() > end) throw new Error(`/shown/${module}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    await Bun.sleep(10);
  }
}
const voidIs = (colour: RGB, module = "key") => shows([...VOID_AT.map(([x, y]): [number, number, RGB] => [x, y, colour]), ...WINDOW_AT.map(([x, y]): [number, number, RGB] => [x, y, GREEN])], module);

async function greenPanel(c: TestClient, module = "key"): Promise<void> {
  c.image({ type: "image", module, panel: true }, await solidPng(W, H, GREEN));
  await c.next((m) => m.type === "image");
}
/** Sends a `screen` write and returns the writer's echo. */
async function screen(c: TestClient, write: object): Promise<any> {
  c.send({ type: "screen", module: "key", ...write });
  return c.next(isScreen);
}
const voidOf = async (module = "key") => ((await h.client()).hello.modules[module] as any).screen.void;

test("hello says a Key module's void, black at first; a Dial Screen has none", async () => {
  h = await boot(); await h.joined();
  const { hello } = await h.client();
  expect(hello.modules.key.screen).toEqual({ brightness: 40, void: "black", panel: null, width: 480, height: 272, probe: null });
  expect(hello.modules.dial.screen).toEqual({ brightness: 40, image: null });
});

test("by default what is sent and what /shown returns have black void under a Whole-panel image; the windows show it", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  await greenPanel(c);
  await voidIs(BLACK);
  await h.quiet();
  const sent = await decodeRgb(h.fake.images("panel").at(-1)!); // what the Module was sent is what /shown returns
  for (const [x, y] of VOID_AT) expect(near(pixel(sent, x, y), BLACK, 40)).toBe(true);
  for (const [x, y] of WINDOW_AT) expect(near(pixel(sent, x, y), GREEN, 40)).toBe(true);
  // right up to a window's edge the panel shows: the blacking takes nothing of a window (colour to within JPEG coding at a hard edge)
  for (const w of KEY_WINDOWS) for (const [x, y] of [[w.x + 1, w.y + 37], [w.x + w.width - 2, w.y + 37], [w.x + 40, w.y + 1], [w.x + 40, w.y + w.height - 2]]) {
    if (pixel(sent, x, y)[1] < 110) throw new Error(`(${x}, ${y}), just inside a window, is ${pixel(sent, x, y)}`);
  }
});

test("void shown is echoed to every Client with the brightness, the id on the writer's copy only, and the void is sent as it was written; black blacks it again", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  await greenPanel(a);
  await b.next((m) => m.type === "image");
  await voidIs(BLACK);
  a.inbox.splice(0); b.inbox.splice(0);
  a.send({ type: "screen", module: "key", void: "shown", id: "v1" });
  expect(await a.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "shown", id: "v1" });
  expect(await b.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "shown" });
  expect(await a.next()).toMatchObject(counts(2, 0));
  expect(await a.next((m) => m.type === "shown" && m.module === "key")).toEqual({ type: "shown", module: "key", r: expect.any(Number) });
  await voidIs(GREEN);
  expect(await voidOf()).toBe("shown");
  expect(await screen(a, { void: "black" })).toEqual({ type: "screen", module: "key", brightness: 40, void: "black" });
  await voidIs(BLACK);
  expect(await voidOf()).toBe("black");
});

test("a screen write may carry brightness, void or both: one echo, one undo step, and a brightness write leaves the void as it is", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "screen", module: "key", brightness: 55, void: "shown", id: "both" });
  expect(await c.next()).toEqual({ type: "screen", module: "key", brightness: 55, void: "shown", id: "both" });
  expect(await c.next()).toMatchObject(counts(1, 0));
  expect(await screen(c, { brightness: 60 })).toEqual({ type: "screen", module: "key", brightness: 60, void: "shown" });
  expect(await c.next((m) => m.type === "history")).toMatchObject(counts(2, 0));
  expect((await h.client()).hello.modules.key.screen).toMatchObject({ brightness: 60, void: "shown" });
  await h.quiet();
  expect(h.fake.brightness("key")).toBe(60);
  // the Dial's echo is as it was: no void
  c.send({ type: "screen", module: "dial", brightness: 33 });
  expect(await c.next(isScreen)).toEqual({ type: "screen", module: "dial", brightness: 33 });
  // one undo takes back one write
  c.send({ type: "undo" });
  expect(await c.next(isScreen)).toEqual({ type: "screen", module: "dial", brightness: 40 });
  c.send({ type: "undo" });
  expect(await c.next(isScreen)).toEqual({ type: "screen", module: "key", brightness: 55, void: "shown" });
  c.send({ type: "undo" }); // the write of both is one step
  expect(await c.next(isScreen)).toEqual({ type: "screen", module: "key", brightness: 40, void: "black" });
  expect(await c.next((m) => m.type === "history" && m.redo === 3)).toMatchObject(counts(0, 3));
});

for (const [why, write, message] of [
  ["void as a word it does not know", { module: "key", void: "white" }, "void is black or shown"],
  ["void as true", { module: "key", void: true }, "void is black or shown"],
  ["void as null", { module: "key", void: null }, "void is black or shown"],
  ["a good brightness and a bad void", { module: "key", brightness: 50, void: "open" }, "void is black or shown"],
  ["a bad brightness and a good void", { module: "key", brightness: 0, void: "shown" }, "brightness must be an integer 1 to 100"],
  ["void on a Dial module", { module: "dial", void: "shown" }, "a Dial Screen has no void"],
  ["void and brightness on a Dial module", { module: "dial", brightness: 50, void: "black" }, "a Dial Screen has no void"],
  ["neither brightness nor void, on a Key module", { module: "key" }, "nothing to set: give brightness or void"],
  ["no brightness, on a Dial module", { module: "dial" }, "brightness must be an integer 1 to 100"],
  ["void on a Fader module", { module: "fader", void: "shown" }, "module must be the name of a Key module or a Dial module, such as key or dial"],
  ["void on a Key module there is not", { module: "key5", void: "shown" }, "there is no Module key5"],
] as [string, object, string][]) {
  test(`a screen write with ${why}: bad-value to the writer only, and nothing changes`, async () => {
    h = await boot(); await h.joined();
    const [a, b] = [await h.client(), await h.client()];
    a.send({ type: "screen", ...write, id: "e1" });
    expect(await a.next()).toEqual({ type: "error", code: "bad-value", message, id: "e1" });
    expect(await a.collect(30)).toEqual([]);
    expect(await b.collect(10)).toEqual([]);
    const { hello } = await h.client();
    expect(hello.modules.key.screen).toMatchObject({ brightness: 40, void: "black" });
    expect(hello.modules.dial.screen).toEqual({ brightness: 40, image: null });
    expect(hello.history).toEqual({ undo: 0, redo: 0, at: 0, steps: [] });
  });
}

test("a void write that changes nothing is echoed and makes no undo step", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "screen", module: "key", void: "black", id: "n" });
  expect(await c.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "black", id: "n" });
  expect((await c.collect(30)).filter((m) => m.type === "history")).toEqual([]);
});

test("opening the void is one undo step: undo echoes black and the void is blacked; redo shows it again", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  await greenPanel(a);
  await screen(a, { void: "shown" });
  await voidIs(GREEN);
  expect(await a.next((m) => m.type === "history" && m.undo === 2)).toMatchObject(counts(2, 0));
  await a.collect(30); a.inbox.splice(0); b.inbox.splice(0);

  a.send({ type: "undo", id: "u" });
  expect(await a.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "black", id: "u" });
  expect(await a.next()).toMatchObject({ ...counts(1, 1), id: "u" });
  expect(await b.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "black" });
  await voidIs(BLACK);
  expect(await voidOf()).toBe("black");

  a.send({ type: "redo" });
  expect(await a.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "shown" });
  expect(await a.next()).toMatchObject(counts(2, 0));
  await voidIs(GREEN);
  expect(await voidOf()).toBe("shown");
});

test("a probe shows in the void while the void is black, and the void is black again when it ends", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  await greenPanel(c);
  await voidIs(BLACK);
  c.send({ type: "probe", module: "key", show: "row", at: 85 }); // a row between the first and second rows of Keys
  await shows([[40, 85, WHITE], [90, 85, WHITE], [240, 85, WHITE], [240, 136, BLACK], [90, 136, BLACK]]);
  expect(await voidOf()).toBe("black"); // the probe opens nothing
  c.send({ type: "probe", module: "key", show: null });
  await voidIs(BLACK);
});

test("an Applet's Surface is cut to its windows as before, and the void inside it is black", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  await greenPanel(c);
  c.send({ type: "place", applet: "solid", places: ["key:6", "key:7"], settings: { colour: "#0000ff" }, id: "p" });
  expect((await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === "p", 3000)).type).toBe("placement");
  await shows([[140, 136, [0, 0, 255]], [240, 136, [0, 0, 255]], [190, 136, BLACK], [40, 37, GREEN], [90, 37, BLACK]]);
  await screen(c, { void: "shown" });
  await shows([[140, 136, [0, 0, 255]], [240, 136, [0, 0, 255]], [190, 136, GREEN], [40, 37, GREEN], [90, 37, GREEN]]); // the Whole-panel image's, not the Applet's
});

test("the void of a second Key module is that Module's own", async () => {
  h = await boot({ fake: { modules: ["base", "key", "key"] } }); await h.joined(3);
  const c = await h.client();
  await greenPanel(c, "key");
  await greenPanel(c, "key2");
  c.send({ type: "screen", module: "key2", void: "shown" });
  expect(await c.next(isScreen)).toEqual({ type: "screen", module: "key2", brightness: 40, void: "shown" });
  expect([await voidOf("key"), await voidOf("key2")]).toEqual(["black", "shown"]);
  await voidIs(GREEN, "key2");
  await voidIs(BLACK, "key");
});

test("the void is saved with the state and is there after a stop and a start", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  await greenPanel(c);
  await screen(c, { void: "shown" });
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  const file = JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"));
  expect(file.version).toBe(2);
  expect(file.void).toEqual({ key: "shown" });

  h = await boot({ stateDir }); await h.joined();
  c = await h.client();
  expect(c.hello.modules.key.screen.void).toBe("shown");
  expect(c.hello.history).toEqual({ undo: 0, redo: 0, at: 0, steps: [] });
  await voidIs(GREEN);
});

test("an old state file, with no void, reads as black; one with a void that is neither is unusable", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  await greenPanel(c);
  await screen(c, { void: "shown", brightness: 61 });
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  // The file as a Service from before the void wrote it: the field is not there.
  const path = join(stateDir, "state.json");
  const file = JSON.parse(readFileSync(path, "utf8"));
  expect(file.void).toEqual({ key: "shown" });
  delete file.void;
  writeFileSync(path, JSON.stringify(file, null, 2));

  h = await boot({ stateDir }); await h.joined();
  c = await h.client();
  expect(c.hello.modules.key.screen).toMatchObject({ brightness: 61, void: "black" }); // the rest of the state is there
  expect(c.hello.modules.key.screen.panel).not.toBeNull();
  await voidIs(BLACK);
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  for (const bad of [{ key: "white" }, { key: true }, { dial: "shown" }, "shown"]) {
    writeFileSync(path, JSON.stringify({ ...file, void: bad }, null, 2));
    h = await boot({ stateDir }); await h.joined();
    expect((await h.client()).hello.modules.key.screen).toMatchObject({ brightness: 40, void: "black", panel: null }); // from the defaults
    expect(h.logs.some((l) => l.includes("state.json") && l.includes("void"))).toBe(true);
    await h.stop();
    expect(h.fake.violations).toEqual([]);
  }
});

test("a Preset carries the void: a load puts it back in one undo step; a Preset from before the void loads as black", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  await greenPanel(c);
  await screen(c, { void: "shown" });
  c.send({ type: "preset", slot: 0, action: "save", name: "Open" });
  await c.next((m) => m.type === "preset");
  await screen(c, { void: "black" });
  await voidIs(BLACK);
  await c.collect(30); c.inbox.splice(0);

  c.send({ type: "preset", slot: 0, action: "load", id: "l" });
  expect(await c.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "shown", id: "l" });
  expect(await c.next()).toMatchObject({ ...counts(4, 0), id: "l" });
  await voidIs(GREEN);
  c.send({ type: "undo" });
  expect(await c.next(isScreen)).toEqual({ type: "screen", module: "key", brightness: 40, void: "black" });
  await voidIs(BLACK);
  c.send({ type: "redo" });
  expect(await c.next(isScreen)).toEqual({ type: "screen", module: "key", brightness: 40, void: "shown" });
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  // The Preset file as a Service from before the void wrote it.
  const path = join(stateDir, "presets", "0.json");
  const preset = JSON.parse(readFileSync(path, "utf8"));
  expect(preset.snapshot.void).toEqual({ key: "shown" });
  delete preset.snapshot.void;
  writeFileSync(path, JSON.stringify(preset, null, 2));
  h = await boot({ stateDir }); await h.joined();
  c = await h.client();
  expect(c.hello.modules.key.screen.void).toBe("shown"); // the state as it was at the stop
  c.send({ type: "preset", slot: 0, action: "load" });
  expect(await c.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "black" });
  await voidIs(BLACK);
});
