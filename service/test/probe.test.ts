// The probe: one white line or the ruler picture, shown over everything on one Key Screen while it is set. Written and echoed
// as `probe`, told in `hello`, and no part of any state: no undo step, nothing saved, untouched by undo, redo and Preset loads.
import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";
import type { KeyEntry } from "../src/messages";
import { black, composeKey, composeKeyPixels, encode, type Fitted, type KeyOverlay } from "../src/pictures";
import { probePixels, RULER_COLUMNS, RULER_ROWS } from "../src/probe";

let h: Harness;
const dirs: string[] = [];
afterEach(async () => {
  if (h) { try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; } }
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

type RGB = [number, number, number];
const W = 480, H = 272;
const RED: RGB = [255, 0, 0], GREEN: RGB = [0, 200, 0], BLUE: RGB = [0, 0, 255], BLACK: RGB = [0, 0, 0], WHITE: RGB = [255, 255, 255], YELLOW: RGB = [255, 255, 0];
const at = (px: Uint8Array, x: number, y: number): number[] => [...px.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)];
const isProbe = (m: any) => m.type === "probe";
const probeOf = async (module = "key") => ((await h.client()).hello.modules[module] as KeyEntry).screen.probe;

/** Until `/shown/<module>` has each of these colours at its pixel, to within `tol` a channel; the last picture read is in the failure. */
async function shows(want: [number, number, RGB][], { module = "key", tol = 60 } = {}): Promise<void> {
  const end = performance.now() + 3000;
  let got: RGB[] = [];
  for (;;) {
    const res = await h.http(`/shown/${module}`);
    if (res.status === 200) {
      const img = await decodeRgb(new Uint8Array(await res.arrayBuffer()));
      got = want.map(([x, y]) => pixel(img, x, y));
      if (want.every(([, , rgb], i) => near(got[i], rgb, tol))) return;
    }
    if (performance.now() > end) throw new Error(`/shown/${module}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    await Bun.sleep(10);
  }
}

/** Sends a probe and returns the writer's echo. */
async function probe(c: TestClient, write: object): Promise<any> {
  c.send({ type: "probe", module: "key", ...write });
  return c.next(isProbe);
}

// ---------- the pictures, as raw pixels ----------

test("the probe picture of a column or a row is black with one white line, one pixel wide", () => {
  const col = probePixels({ show: "column", at: 212 });
  expect(col).toHaveLength(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (at(col, x, y).join() !== (x === 212 ? WHITE : BLACK).join()) throw new Error(`column probe at ${x}, ${y}: ${at(col, x, y)}`);
  }
  const row = probePixels({ show: "row", at: 271 });
  let white = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const on = at(row, x, y).join() === WHITE.join();
    if (on !== (y === 271)) throw new Error(`row probe at ${x}, ${y}`);
    if (on) white++;
  }
  expect(white).toBe(480);
  expect(() => probePixels({ show: "column", at: 480 })).toThrow("there is no column 480");
  expect(() => probePixels({ show: "row", at: 1.5 })).toThrow("there is no row 1.5");
});

test("the ruler picture: a tick every pixel, a longer one every 5 and every 10, numbered, white across and yellow down", () => {
  const px = probePixels({ show: "ruler" });
  expect(px).toHaveLength(W * H * 3);
  expect(probePixels({ show: "ruler" })).toEqual(px);
  expect([RULER_ROWS, RULER_COLUMNS]).toEqual([[37, 136, 235], [40, 140, 240, 340, 440]]);
  for (const x of [0, 2, 78]) expect(at(px, x, 37)).toEqual(WHITE);
  for (const x of [1, 79]) expect(at(px, x, 37)).toEqual(BLACK);
  expect(at(px, 100, 43)).toEqual(WHITE); // the long tick
  expect(at(px, 100, 44)).toEqual(BLACK);
  expect(at(px, 105, 43)).toEqual(BLACK);
  expect(at(px, 105, 40)).toEqual(WHITE);
  expect(at(px, 101, 40)).toEqual(BLACK);
  expect(at(px, 240, 100)).toEqual(YELLOW);
  expect(at(px, 240, 101)).toEqual(BLACK);
  expect(at(px, 246, 100)).toEqual(YELLOW); // its long tick, to the right
  expect(at(px, 247, 100)).toEqual(BLACK);
  expect(at(px, 60, 20)).toEqual(BLACK);
  // the three rulers across and the five down run through the void, edge to edge
  for (const y of [37, 136, 235]) for (const x of [80, 98, 478]) expect(at(px, x, y)).toEqual(WHITE);
  for (const x of [40, 140, 240, 340, 440]) for (const y of [0, 76, 270]) expect(at(px, x, y)).toEqual(YELLOW);
  // numbers: only the rows from 8 px under a ruler across hold digits, and they hold some (white); likewise right of one down
  const lit = (x0: number, y0: number, x1: number, y1: number) => {
    const found: number[][] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (at(px, x, y).some((v) => v > 0)) found.push(at(px, x, y));
    return found;
  };
  expect(lit(0, 44, 39, 44)).toEqual([]);
  expect(lit(57, 45, 79, 49).length).toBeGreaterThan(10);
  expect(lit(57, 45, 79, 49).every((c) => c.join() === WHITE.join())).toBe(true);
  expect(lit(47, 0, 47, 271)).toEqual([]);
  expect(lit(48, 8, 54, 32).length).toBeGreaterThan(10);
  expect(lit(48, 8, 54, 32).every((c) => c.join() === YELLOW.join())).toBe(true);
  // where the two cross, the numbers give way: none across over a ruler down, none down over a ruler across and its ticks
  expect(lit(47, 45, 56, 47)).toEqual([]);
  expect(lit(48, 38, 54, 39).every((c) => c.join() === WHITE.join())).toBe(true);
});

test("a probe is the whole canvas, over the whole-panel image, every Key image and every overlay, void included", async () => {
  const solid = (width: number, height: number, c: number[]): Uint8Array => {
    const data = new Uint8Array(width * height * c.length);
    for (let i = 0; i < width * height; i++) data.set(c, i * c.length);
    return data;
  };
  const panel: Fitted = { jpeg: new Uint8Array(), rgb: solid(W, H, GREEN), width: W, height: H };
  const keys: Fitted[] = Array.from({ length: 15 }, () => ({ jpeg: new Uint8Array(), rgb: solid(72, 72, RED), width: 72, height: 72 }));
  const overlays: (KeyOverlay | null)[] = Array.from({ length: 15 }, (_, i) => (i % 2 ? { from: "key" as const, pixels: { data: solid(72, 72, BLUE), width: 72, height: 72 } } : null));
  for (const p of [{ show: "column" as const, at: 90 }, { show: "column" as const, at: 240 }, { show: "row" as const, at: 0 }, { show: "ruler" as const }]) {
    const px = composeKeyPixels(panel, keys, null, overlays, p);
    expect(px).toEqual(probePixels(p));
    expect(await composeKey(panel, keys, null, overlays, p)).toEqual(await encode(probePixels(p), W, H));
  }
  // with nothing beneath it is still the probe, not the shared black picture
  const NONE: null[] = Array<null>(15).fill(null);
  expect(await composeKey(null, NONE, null, NONE, { show: "row", at: 5 })).not.toBe((await black(W, H)).jpeg);
  expect(await composeKey(null, NONE, null, NONE, null)).toBe((await black(W, H)).jpeg);
});

// ---------- the write, the echo and the hello ----------

test("a probe is echoed to every Client, the id on the writer's copy only; hello holds it; a `shown` follows; it is no undo step", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  expect(a.hello.modules.key.screen).toEqual({ brightness: 40, void: "black", panel: null, width: 480, height: 272, probe: null });
  a.send({ type: "probe", module: "key", show: "column", at: 212, id: "c7" });
  expect(await a.next()).toEqual({ type: "probe", module: "key", show: "column", at: 212, id: "c7" });
  expect(await b.next()).toEqual({ type: "probe", module: "key", show: "column", at: 212 });
  expect(await a.next((m) => m.type === "shown" && m.module === "key")).toEqual({ type: "shown", module: "key", r: expect.any(Number) });
  expect(await a.collect(30)).toEqual([]); // no `history`
  const { hello } = await h.client();
  expect(hello.modules.key.screen.probe).toEqual({ show: "column", at: 212 });
  expect(hello.history).toMatchObject({ undo: 0, redo: 0 });
  expect(hello.modules.dial.screen).toEqual({ brightness: 40, image: null }); // the Dial's is as it was

  expect(await probe(a, { show: "row", at: 0 })).toEqual({ type: "probe", module: "key", show: "row", at: 0 });
  expect(await probeOf()).toEqual({ show: "row", at: 0 });
  expect(await probe(a, { show: "ruler" })).toEqual({ type: "probe", module: "key", show: "ruler" });
  expect(await probeOf()).toEqual({ show: "ruler" });
  expect(await probe(a, { show: null, id: "off" })).toEqual({ type: "probe", module: "key", show: null, id: "off" });
  expect(await probeOf()).toBeNull();
  expect(await probe(a, { show: null })).toEqual({ type: "probe", module: "key", show: null }); // one that changes nothing is echoed all the same
  expect((await h.client()).hello.history).toMatchObject({ undo: 0, redo: 0 });
});

test("while a probe is set the Screen shows only it, over the whole-panel image, a Key image and an Applet; off, what lay beneath shows again", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, GREEN));
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image"); await c.next((m) => m.type === "image");
  c.send({ type: "place", applet: "solid", places: ["key:2"], settings: { colour: "#0000ff" }, id: "p" });
  expect((await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === "p", 3000)).type).toBe("placement");
  const beneath: [number, number, RGB][] = [[240, 136, RED], [240, 37, BLUE], [90, 136, BLACK], [40, 37, GREEN]]; // the void is black beneath, and lit by the probe
  await shows(beneath);

  // a column through Keys 2, 7 and 12: white down the whole canvas, black everywhere else, the void too
  await probe(c, { show: "column", at: 240 });
  await shows([[240, 136, WHITE], [240, 37, WHITE], [240, 86, WHITE], [240, 271, WHITE], [230, 136, BLACK], [250, 37, BLACK], [90, 136, BLACK], [40, 37, BLACK]]);
  // the JPEG sent to the Module is that picture
  await h.quiet();
  const sent = await decodeRgb(h.fake.images("panel").at(-1)!);
  expect(near(pixel(sent, 240, 136), WHITE, 60)).toBe(true);
  expect(near(pixel(sent, 230, 136), BLACK, 60)).toBe(true);
  // a column in the void, a row, and the ruler
  await probe(c, { show: "column", at: 90 });
  await shows([[90, 136, WHITE], [90, 0, WHITE], [240, 136, BLACK]]);
  await probe(c, { show: "row", at: 136 });
  await shows([[240, 136, WHITE], [90, 136, WHITE], [0, 136, WHITE], [240, 130, BLACK], [240, 37, BLACK]]);
  await probe(c, { show: "ruler" });
  // The echo comes before the ruler is composed, and the row's picture stays in /shown until it is. Nothing black in the
  // ruler tells the two apart (the row's picture is black there too), so the wait is for the ruler picture itself.
  const want = probePixels({ show: "ruler" });
  const offRuler = async () => {
    const img = await decodeRgb(new Uint8Array(await (await h.http("/shown/key")).arrayBuffer()));
    let off = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.abs(pixel(img, x, y)[1] - want[(y * W + x) * 3 + 1]) > 128) off++; // green is in white and in yellow
    return off;
  };
  let off = await offRuler();
  for (const end = performance.now() + 3000; off >= 200 && performance.now() < end; off = await offRuler()) await Bun.sleep(10);
  expect(off).toBeLessThan(200); // the JPEG of thin lines, pixel for pixel but for its ringing
  await shows([[20, 110, BLACK], [270, 120, BLACK]]);

  await probe(c, { show: null });
  await shows(beneath);
});

for (const [why, write, message] of [
  ["the Dial", { module: "dial" }, "module must be the name of a Key module"],
  ["a Fader module", { module: "fader" }, "module must be the name of a Key module"],
  ["no module", { module: undefined }, "module must be the name of a Key module"],
  ["a Key module there is not", { module: "key5" }, "there is no Module key5"],
  ["no show", { show: undefined }, "a probe shows column, row, ruler or null"],
  ["a show that is none of them", { show: "line" }, "a probe shows column, row, ruler or null"],
  ["show: false", { show: false }, "a probe shows column, row, ruler or null"],
  ["column 480", { at: 480 }, "a column is a whole number from 0 to 479"],
  ["column -1", { at: -1 }, "a column is a whole number from 0 to 479"],
  ["column 1.5", { at: 1.5 }, "a column is a whole number from 0 to 479"],
  ["a column as text", { at: "212" }, "a column is a whole number from 0 to 479"],
  ["a column with no at", { at: undefined }, "a column is a whole number from 0 to 479"],
  ["row 272", { show: "row", at: 272 }, "a row is a whole number from 0 to 271"],
  ["a row with no at", { show: "row", at: undefined }, "a row is a whole number from 0 to 271"],
  ["a ruler with an at", { show: "ruler", at: 3 }, "only a column or a row takes at"],
  ["null with an at", { show: null, at: 3 }, "only a column or a row takes at"],
  ["an id that is not text", { id: 4 }, "id must be a string"],
] as [string, Record<string, unknown>, string][]) {
  test(`a probe with ${why}: bad-value to the writer only, and nothing changes`, async () => {
    h = await boot(); await h.joined();
    const [a, b] = [await h.client(), await h.client()];
    await probe(a, { show: "row", at: 9 });
    await b.next(isProbe);
    a.send({ type: "probe", module: "key", show: "column", at: 212, id: "e1", ...write });
    expect(await a.next()).toEqual({ type: "error", code: "bad-value", message, ...(write.id === undefined ? { id: "e1" } : {}) });
    expect(await a.collect(30)).toEqual([]);
    expect(await b.collect(10)).toEqual([]);
    expect(await probeOf()).toEqual({ show: "row", at: 9 });
  });
}

test("the errors of a probe are checked in order: the module, then what it shows, then where", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "probe", module: "dial", show: "line", at: 999 });
  expect((await c.next()).message).toBe("module must be the name of a Key module");
  c.send({ type: "probe", module: "key", show: "line", at: 999 });
  expect((await c.next()).message).toBe("a probe shows column, row, ruler or null");
  c.send({ type: "probe", module: "key", show: "row", at: 999 });
  expect((await c.next()).message).toBe("a row is a whole number from 0 to 271");
  c.send({ type: "probe", module: "key", show: "column", at: 479 });
  expect(await c.next()).toEqual({ type: "probe", module: "key", show: "column", at: 479 });
});

// ---------- no part of any state ----------

test("a probe is not in the hand-set look: nothing saved, no undo step, and undo, redo and a Preset load change what lies beneath, not it", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "mh-probe-"));
  dirs.push(stateDir);
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  const histories = async () => (await c.collect(40)).filter((m) => m.type === "history");
  c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, RED));
  await c.next((m) => m.type === "image");
  c.send({ type: "preset", slot: 0, action: "save" });
  await c.next((m) => m.type === "preset");
  c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, GREEN));
  await c.next((m) => m.type === "image");
  expect((await histories()).at(-1)).toMatchObject({ type: "history", undo: 2, redo: 0 });
  await shows([[300, 136, GREEN]]);

  await probe(c, { show: "column", at: 240 });
  for (let x = 0; x < 30; x++) await probe(c, { show: "column", at: x }); // a mapping session: not one step
  await probe(c, { show: "column", at: 240 });
  expect(await histories()).toEqual([]);
  await shows([[240, 136, WHITE], [300, 136, BLACK]]);

  c.send({ type: "undo", id: "u" }); // the green panel goes, the red one is back beneath; the probe stays on top
  expect(await c.next((m) => m.type === "history")).toMatchObject({ type: "history", undo: 1, redo: 1, id: "u" });
  expect((await c.collect(40)).filter(isProbe)).toEqual([]);
  expect(await probeOf()).toEqual({ show: "column", at: 240 });
  await Bun.sleep(40);
  await shows([[240, 136, WHITE], [300, 136, BLACK]]);
  c.send({ type: "redo" });
  expect(await c.next((m) => m.type === "history")).toMatchObject({ type: "history", undo: 2, redo: 0 });
  c.send({ type: "preset", slot: 0, action: "load" });
  expect(await c.next((m) => m.type === "history")).toMatchObject({ type: "history", undo: 3, redo: 0 });
  expect((await c.collect(40)).filter(isProbe)).toEqual([]);
  expect(await probeOf()).toEqual({ show: "column", at: 240 });
  await Bun.sleep(40);
  await shows([[240, 136, WHITE], [300, 136, BLACK]]);

  // the saved state and the Preset hold no probe, and a Service started on them shows none
  await until(() => existsSync(join(stateDir, "state.json")), 3000);
  await Bun.sleep(80);
  const files = readdirSync(join(stateDir, "presets"));
  expect(files).toHaveLength(1);
  const preset = readFileSync(join(stateDir, "presets", files[0]), "utf8");
  expect(readFileSync(join(stateDir, "state.json"), "utf8") + preset).not.toContain("probe");
  await probe(c, { show: null });
  await shows([[240, 136, RED], [300, 136, RED]]); // what the Preset load put beneath
  await probe(c, { show: "ruler" });
  await h.stop();
  expect(readFileSync(join(stateDir, "state.json"), "utf8")).not.toContain("probe");
  h = await boot({ stateDir }); await h.joined();
  expect(await probeOf()).toBeNull();
  await shows([[240, 136, RED], [300, 136, RED]]);
});

// ---------- when it ends ----------

test("a probe ends when the Client that set it last disconnects: the last writer owns it", async () => {
  h = await boot(); await h.joined();
  const [a, b, c] = [await h.client(), await h.client(), await h.client()];
  await probe(a, { show: "column", at: 100 });
  await b.next(isProbe); await c.next(isProbe);
  await a.close();
  expect(await b.next(isProbe)).toEqual({ type: "probe", module: "key", show: null });
  expect(await probeOf()).toBeNull();
  await shows([[100, 136, BLACK]]);

  // a second Client may change it, and then it is that Client's: the first one leaving ends nothing
  const d = await h.client();
  await probe(d, { show: "column", at: 100 });
  expect(await b.next(isProbe)).toEqual({ type: "probe", module: "key", show: "column", at: 100 });
  expect(await probe(b, { show: "row", at: 50, id: "mine" })).toEqual({ type: "probe", module: "key", show: "row", at: 50, id: "mine" });
  await c.collect(30);
  await d.close();
  expect((await c.collect(60)).filter(isProbe)).toEqual([]);
  expect(await probeOf()).toEqual({ show: "row", at: 50 });
  await b.close();
  expect(await c.next(isProbe)).toEqual({ type: "probe", module: "key", show: null });

  // one a Client ended itself is nobody's: its leaving echoes nothing
  const e = await h.client();
  await probe(e, { show: "ruler" });
  await probe(e, { show: null });
  await c.collect(20);
  await e.close();
  expect((await c.collect(60)).filter(isProbe)).toEqual([]);
});

test("each Key module has a probe of its own; a Module that is unplugged and comes back shows it again; forgetting the Module ends it", async () => {
  h = await boot({ fake: { modules: ["base", "key", "key"] } }); await h.joined(3);
  const c = await h.client();
  c.send({ type: "probe", module: "key2", show: "column", at: 300 });
  expect(await c.next()).toEqual({ type: "probe", module: "key2", show: "column", at: 300 });
  expect(await probeOf("key2")).toEqual({ show: "column", at: 300 });
  expect(await probeOf("key")).toBeNull();
  await shows([[300, 136, WHITE], [310, 136, BLACK]], { module: "key2" });
  await h.quiet();

  h.fake.unplug("FAKE-key-2");
  expect(await c.next((m) => m.type === "module" && !m.present)).toMatchObject({ module: "key2", screen: { probe: { show: "column", at: 300 } } });
  const id = h.fake.plug("key", "FAKE-key-2");
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "key2", screen: { probe: { show: "column", at: 300 } } });
  await h.quiet();
  const back = await decodeRgb(h.fake.images(id).at(-1)!);
  expect(near(pixel(back, 300, 136), WHITE, 60)).toBe(true);
  expect(near(pixel(back, 310, 136), BLACK, 60)).toBe(true);

  h.fake.unplug("FAKE-key-2");
  await c.next((m) => m.type === "module" && !m.present);
  c.inbox.length = 0;
  c.send({ type: "module", module: "key2", forget: true });
  expect(await c.next()).toEqual({ type: "probe", module: "key2", show: null }); // before the name goes
  expect(await c.next()).toMatchObject({ type: "module", module: "key2", forgotten: true });
  h.fake.plug("key", "FAKE-key-2");
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "key2", screen: { probe: null } });
});

test("a probe ends at Service stop: every Client is told before the link closes", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  await probe(a, { show: "ruler" });
  await b.next(isProbe);
  const stopping = h.service.stop();
  expect(await b.next(isProbe)).toEqual({ type: "probe", module: "key", show: null });
  expect(await a.next(isProbe)).toEqual({ type: "probe", module: "key", show: null });
  await stopping;
});

test("probes written as fast as they can be are each echoed, in order, and the Screen ends on the newest, composed at the usual pace", async () => {
  h = await boot({ timings: { frameMs: 40 } }); await h.joined();
  const c = await h.client();
  await h.quiet();
  const before = h.fake.images("panel").length;
  for (let x = 100; x < 160; x++) c.send({ type: "probe", module: "key", show: "column", at: x, id: `p${x}` });
  const echoes: any[] = [];
  for (let x = 100; x < 160; x++) echoes.push(await c.next(isProbe));
  expect(echoes.map((e) => [e.at, e.id])).toEqual(Array.from({ length: 60 }, (_, i) => [100 + i, `p${100 + i}`]));
  await shows([[159, 136, WHITE], [150, 136, BLACK]]);
  await h.quiet();
  expect(h.fake.images("panel").length - before).toBeLessThan(20); // not one JPEG a write
  expect((await h.client()).hello.history).toMatchObject({ undo: 0, redo: 0 });
});
