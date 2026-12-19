// The Arrangement in the Snapshot: saved state, the Presets and undo and redo carry the Placements that are not Pinned; and
// uploaded files, which a `picture` setting names. The Applets are the fixtures (`solid`, `count`, `flood`), plus one written
// into a temporary folder outside the repo that reads its picture setting's file.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { keyWindow } from "../src/places";
import { boot, FIXTURE_APPLETS, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

let h: Harness;
const dirs: string[] = [];
// Each harness is stopped and checked once, before its state directory is removed.
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined as unknown as Harness;
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  }
});

/** state.json as the Service wrote it before Applets: the defaults and one Key image, red (220, 0, 0), on Key 3. */
const BEFORE_APPLETS = join(import.meta.dir, "fixtures/state-before-applets.json");

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0], BLUE: RGB = [0, 0, 255], BLACK: RGB = [0, 0, 0], FIXTURE_RED: RGB = [220, 0, 0];
const counts = (undo: number, redo: number) => ({ type: "history" as const, undo, redo });
const centre = (index: number): [number, number] => { const w = keyWindow(index); return [w.x + Math.floor(w.width / 2), w.y + Math.floor(w.height / 2)]; };
/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

// An Applet of Travis's own, outside the repo: it logs the size of the file its picture setting names, read by its path.
let own: string;
beforeAll(() => {
  own = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  writeFileSync(join(own, "sized.ts"), `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Sized", places: { keys: { min: 1, max: 1 } },
  settings: { picture: { type: "picture", label: "Picture" } },
  async start(ctx) {
    const p = ctx.settings.picture;
    ctx.log(p === undefined ? "no picture" : \`\${p.file}: \${(await Bun.file(p.path).bytes()).length} bytes\`);
  },
});
`);
});
afterAll(() => rmSync(own, { recursive: true, force: true }));

/** A new state directory of the test's own, removed after the test. */
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}

/** state.json as parsed, or undefined while there is none. */
function saved(dir: string): any {
  const file = join(dir, "state.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
}

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], settings?: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...(settings ? { settings } : {}), id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

/** Sends a `placement` change with an id and returns the writer's echo of it, or the error. */
async function change(c: TestClient, placement: string, what: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "placement", placement, ...what, id });
  return c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
}

/** Sends a Preset save and waits for its echo. */
async function save(c: TestClient, slot: number): Promise<void> {
  c.send({ type: "preset", slot, action: "save" });
  await c.next((m) => m.type === "preset" && m.slot === slot);
}

/** A `history` as its counts alone (and its `id`), without the steps it lists; any other message as it is. */
const counted = (m: any) => { if (m.type !== "history") return m; const { at: _at, steps: _steps, ...rest } = m; return rest; };
/** The next n `placement` and `history` messages, in the order they came, each `history` as its counts. */
async function arranging(c: TestClient, n: number): Promise<any[]> {
  const got = [];
  for (let i = 0; i < n; i++) got.push(await c.next((m) => m.type === "placement" || m.type === "history", 3000));
  return got.map(counted);
}

/** A Placement as Clients are told of it, running. */
const running = (placement: string, applet: string, places: string[], settings: object = {}) =>
  ({ type: "placement", placement, applet, places, settings, pinned: false, state: "running", error: null });

/** Until the newest picture the fake Key module received shows `rgb` at the centre of that Key's window. */
async function keyShows(index: number, rgb: RGB, ms = 2000): Promise<void> {
  const end = performance.now() + ms;
  let seen: Uint8Array | undefined;
  for (;;) {
    const last = h.fake.images("panel").at(-1);
    if (last && last !== seen) {
      seen = last;
      if (near(pixel(await decodeRgb(last), ...centre(index)), rgb)) return;
    }
    if (performance.now() > end) throw new Error(`Key ${index} does not show ${rgb} within ${ms} ms`);
    await Bun.sleep(5);
  }
}

/** Until that Placement logs that line. */
const said = (c: TestClient, placement: string, line: string, ms = 2000) =>
  c.next((m) => m.type === "applet-log" && m.placement === placement && m.line === line, ms);

test("undo takes a placed Applet away and the device is black there; redo brings it back under the same id", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const p = await place(a, "solid", ["key:7"]);
  expect(await a.next((m) => m.type === "history")).toMatchObject(counts(1, 0)); // placing is an undo step
  await keyShows(7, RED);

  a.send({ type: "undo", id: "u" });
  const removed = { type: "placement", placement: p.placement, removed: true };
  expect(await arranging(a, 2)).toEqual([{ ...removed, id: "u" }, { ...counts(0, 1), id: "u" }]); // the sender's copies carry its id
  expect(await arranging(b, 4)).toEqual([running(p.placement, "solid", ["key:7"]), counts(1, 0), removed, counts(0, 1)]);
  await keyShows(7, BLACK);
  expect((await h.client()).hello.placements).toEqual([]);

  a.send({ type: "redo" });
  expect(await arranging(a, 2)).toEqual([running(p.placement, "solid", ["key:7"]), counts(1, 0)]);
  await keyShows(7, RED);
});

test("new settings are an undo step: undo puts the old ones back, and the device shows them", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"]);
  await keyShows(7, RED);
  await change(c, p.placement, { settings: { colour: "#0000ff" } });
  expect(await c.next((m) => m.type === "history" && m.undo === 2)).toMatchObject(counts(2, 0));
  await keyShows(7, BLUE);
  await change(c, p.placement, { settings: { colour: "#0000ff" } }); // the same settings: no step
  c.inbox.splice(0);
  c.send({ type: "undo" });
  expect(await arranging(c, 2)).toEqual([running(p.placement, "solid", ["key:7"]), counts(1, 1)]);
  await keyShows(7, RED);
});

test("the same settings sent in another key order are no undo step and no save", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"], { colour: "#0000ff", pressed: "#00ff00" });
  expect(await c.next((m) => m.type === "history")).toMatchObject(counts(1, 0));
  await until(() => saved(stateDir)?.placements?.length === 1);
  const text = readFileSync(join(stateDir, "state.json"), "utf8");
  expect(await change(c, p.placement, { settings: { pressed: "#00ff00", colour: "#0000ff" } })).toMatchObject({ placement: p.placement, settings: { colour: "#0000ff", pressed: "#00ff00" } });
  await Bun.sleep(100); // well past saveDelayMs
  expect(c.inbox.filter((m) => m.type === "history")).toEqual([]);
  expect(readFileSync(join(stateDir, "state.json"), "utf8")).toBe(text);
});

test("a Preset carries the Arrangement: loading it runs what it holds and removes what it does not", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const s = await place(c, "solid", ["key:7"]);
  await save(c, 0);
  await change(c, s.placement, { remove: true });
  const n = await place(c, "count", ["key:1"]);
  await keyShows(7, BLACK);
  c.inbox.splice(0);

  c.send({ type: "preset", slot: 0, action: "load", id: "l" });
  expect(await arranging(c, 3)).toEqual([
    { type: "placement", placement: n.placement, removed: true, id: "l" },
    { ...running(s.placement, "solid", ["key:7"]), id: "l" },
    { ...counts(4, 0), id: "l" }, // place, remove, place, then the load
  ]);
  await said(c, n.placement, "stopped"); // count's Worker was told to stop
  await keyShows(7, RED);
  expect((await h.client()).hello.placements.map((p) => p.placement)).toEqual([s.placement]);
});

test("an unchanged Placement keeps running across a Preset load", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const n = await place(c, "count", ["key:1"]);
  await save(c, 0);
  await place(c, "solid", ["key:7"]); // so the load has something to change
  h.fake.input("key", keysDown(1));
  h.fake.input("key", keysDown());
  await said(c, n.placement, "count 1");
  c.send({ type: "preset", slot: 0, action: "load", id: "l" });
  await c.next((m) => m.type === "history" && m.id === "l");
  await keyShows(7, BLACK);
  h.fake.input("key", keysDown(1));
  await said(c, n.placement, "count 2"); // the same Worker: it counted on
  expect(h.logs.filter((l) => l.startsWith(`applet ${n.placement} `))).toEqual([`applet ${n.placement} (count): count 1`, `applet ${n.placement} (count): count 2`]);
});

test("the Arrangement is saved: another Service on the same state directory runs it and tells Clients of it", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"], { colour: "#0000ff" });
  await until(() => saved(stateDir)?.placements?.length === 1);
  expect(saved(stateDir)).toMatchObject({ version: 2, placements: [{ id: p.placement, applet: "solid", places: ["key:7"], settings: { colour: "#0000ff" }, pinned: false }] });
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  h = await boot({ stateDir }); await h.joined();
  const { hello } = await h.client();
  expect(hello.placements).toEqual([{ placement: p.placement, applet: "solid", places: ["key:7"], settings: { colour: "#0000ff" }, pinned: false, state: "running", error: null }]);
  await keyShows(7, BLUE);
});

test("a state.json from before Applets loads as it is, with no Placements", async () => {
  const stateDir = await tempDir();
  const text = await readFile(BEFORE_APPLETS, "utf8");
  const picture = JSON.parse(text).keys[3];
  // The picture file it names: the Service wrote the fitted Key 3 image under that name, and fitting a solid 72x72 PNG keeps
  // its colour, so the same PNG made again is that picture. The Store reads it by name and checks only its size.
  await mkdir(join(stateDir, "images"));
  await writeFile(join(stateDir, "images", picture), await solidPng(72, 72, FIXTURE_RED));
  await writeFile(join(stateDir, "state.json"), text);
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  expect(c.hello.placements).toEqual([]);
  expect(c.hello.modules.key.keys[3].image).toMatch(/^\/image\/key\/3\?r=\d+$/);
  expect(h.logs).toContain(`state: ${stateDir}: restored, 1 picture, 0 Placements`);
  await keyShows(3, FIXTURE_RED);
  expect(existsSync(join(stateDir, "state.json.bad"))).toBe(false);
  c.send({ type: "light", module: "base", colour: "#ff2200" });
  await until(() => saved(stateDir).lights.base[0].colour === "#ff2200");
  // Written again, it is version 2, the same pictures under the Key module's name; and the file as it was is kept beside it.
  expect(saved(stateDir)).toMatchObject({ version: 2, keys: { key: JSON.parse(text).keys }, placements: [] });
  expect(await readFile(join(stateDir, "state.json.v1"), "utf8")).toBe(text);
});

test("Review Focus 2: a saved Placement of an Applet that is gone: the Service starts, it is missing, and it holds its Place", async () => {
  const stateDir = await tempDir();
  const state = JSON.parse(await readFile(BEFORE_APPLETS, "utf8"));
  state.keys[3] = null;
  state.placements = [{ id: "0badf00d", applet: "gone", places: ["key:2"], settings: {}, pinned: false }];
  await writeFile(join(stateDir, "state.json"), JSON.stringify(state));
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  expect(c.hello.placements).toEqual([{ placement: "0badf00d", applet: "gone", places: ["key:2"], settings: {}, pinned: false, state: "missing", error: "there is no Applet gone" }]);
  c.send({ type: "place", applet: "solid", places: ["key:2"], id: "w" });
  expect(await c.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message: "key:2 is held by gone (0badf00d)", id: "w" });
  expect(existsSync(join(stateDir, "state.json.bad"))).toBe(false);
});

test("an uploaded file is answered with its SHA-256, kept once, and GET /file/<sha> returns it with its type", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const png = await solidPng(72, 72, RED);
  expect(await a.file(png, "f1")).toEqual({ type: "file", file: sha256(png), id: "f1" });
  const res = await h.http(`/file/${sha256(png)}`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  expect(Buffer.compare(new Uint8Array(await res.arrayBuffer()), png)).toBe(0);
  expect(await a.file(png)).toEqual({ type: "file", file: sha256(png) }); // the same bytes again: the same name
  const made = sharp({ create: { width: 8, height: 8, channels: 3, background: "#00ff00" } });
  const [jpeg, gif, webp] = await Promise.all([made.clone().jpeg().toBuffer(), made.clone().gif().toBuffer(), made.clone().webp().toBuffer()]);
  const page = new TextEncoder().encode("<html><script>alert(1)</script></html>"); // never served as a page
  for (const [bytes, type] of [[png, "image/png"], [jpeg, "image/jpeg"], [gif, "image/gif"], [webp, "image/webp"], [page, "application/octet-stream"]] as const) {
    await a.file(bytes);
    const r = await h.http(`/file/${sha256(bytes)}`);
    expect([type, r.headers.get("content-type"), r.headers.get("x-content-type-options")]).toEqual([type, type, "nosniff"]);
  }
  expect((await h.http(`/file/${"0".repeat(64)}`)).status).toBe(404);
  expect((await h.http("/file/../state.json")).status).toBe(404);
  expect(await b.collect(30)).toEqual([]); // the answer goes to the sender only
});

test("Review Focus 5: an upload over 16 MB is too-big; a picture setting naming no uploaded file is bad-value", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  const c = await h.client();
  expect(await c.file(new Uint8Array(16 * 1024 * 1024 + 1), "big")).toEqual({ type: "error", code: "too-big", message: "a file is at most 16 MB", id: "big" });
  expect(await c.file(new Uint8Array(16 * 1024 * 1024), "most")).toMatchObject({ type: "file", id: "most" });
  const none = "0".repeat(64);
  c.send({ type: "place", applet: "sized", places: ["key:1"], settings: { picture: { file: none } }, id: "p" });
  expect(await c.next((m) => m.id === "p")).toEqual({ type: "error", code: "bad-value", message: `setting picture names no uploaded file: ${none}`, id: "p" });
  const p = await place(c, "sized", ["key:1"]);
  expect(await change(c, p.placement, { settings: { picture: { file: none } } })).toEqual({ type: "error", code: "bad-value", message: `setting picture names no uploaded file: ${none}`, id: expect.any(String) });
  expect((await h.client()).hello.placements).toEqual([{ placement: p.placement, applet: "sized", places: ["key:1"], settings: {}, pinned: false, state: "running", error: null }]);
});

test("an Applet reads its picture by path; on a state directory the file is kept under files/ and still read after a restart", async () => {
  // No state directory: the file is kept in a temporary folder, as an Applet needs a path.
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  let c = await h.client();
  const png = await solidPng(72, 72, RED);
  const { file } = await c.file(png);
  const read = (placement: string) => `applet ${placement} (sized): ${file}: ${png.length} bytes`;
  let p = await place(c, "sized", ["key:1"], { picture: { file } });
  await until(() => h.logs.includes(read(p.placement)), 3000);
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  const stateDir = await tempDir();
  h = await boot({ stateDir, applets: { builtin: FIXTURE_APPLETS, own } });
  c = await h.client();
  expect((await c.file(png)).file).toBe(file);
  expect(Buffer.compare(readFileSync(join(stateDir, "files", file)), png)).toBe(0); // kept as uploaded
  p = await place(c, "sized", ["key:1"], { picture: { file } });
  await until(() => h.logs.includes(read(p.placement)), 3000);
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  h = await boot({ stateDir, applets: { builtin: FIXTURE_APPLETS, own } });
  await until(() => h.logs.includes(read(p.placement)), 3000); // state.json names it, so the start's tidy kept it
  expect(existsSync(join(stateDir, "files", file))).toBe(true);
});
