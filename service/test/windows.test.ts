// Key windows a person can set: each Key module has a table of Key windows in force, the default or its own, kept by the
// Module's serial number outside the hand-set look. Everything about the Module follows it: the void, where a Key picture
// is cropped, the Surface of a Placement, the `window` of each Key in `hello`.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SIZES } from "../src/constants";
import { composeKey, composeKeyPixels, type Fitted, type KeyOverlay } from "../src/pictures";
import { DEFAULT_WINDOWS, isVoid, keySlot, keyWindows, type WindowTable } from "../src/places";
import { probePixels } from "../src/probe";
import { openStore } from "../src/store";
import { MasterHub } from "../src/masterhub";
import type { KeyEntry } from "../src/messages";
import { Modules } from "../src/modules";
import { boot, FIXTURE_APPLETS, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

type RGB = [number, number, number];
const [W, H] = SIZES.panel;
const BLACK: RGB = [0, 0, 0], GREEN: RGB = [0, 200, 0];
/** A table a person might map: every edge another pixel or two than the default. */
const OWN: WindowTable = { columns: [[0, 78], [99, 181], [202, 279], [301, 377], [400, 478]], rows: [[2, 76], [95, 170], [198, 270]] };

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
/** A 72x72 picture whose every pixel says where it came from: pixel (i, j) is [i * 3, j * 3, 99]. */
const G: Fitted = (() => {
  const rgb = new Uint8Array(72 * 72 * 3);
  for (let j = 0; j < 72; j++) for (let i = 0; i < 72; i++) rgb.set([i * 3, j * 3, 99], (j * 72 + i) * 3);
  return { jpeg: new Uint8Array(), rgb, width: 72, height: 72 };
})();
const from = (i: number, j: number) => [i * 3, j * 3, 99];

test("composing with no table, and with the default, is composing as before", () => {
  const nudges = Array.from({ length: 15 }, (_, i) => ({ x: (i % 11) - 5, y: 5 - (i % 11) }));
  const keys = Array<Fitted | null>(15).fill(G);
  for (const look of ["black", "shown"] as const) {
    expect(composeKeyPixels(PANEL_GREEN, keys, nudges, NONE, null, look, DEFAULT_WINDOWS)).toEqual(composeKeyPixels(PANEL_GREEN, keys, nudges, NONE, null, look));
  }
});

test("void is black by the table in force: a pixel is blacked exactly when it is in no window of that table, and shown when the void is shown", () => {
  const px = composeKeyPixels(PANEL_GREEN, NONE, null, NONE, null, "black", OWN);
  let differ = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const want = isVoid(x, y, OWN) ? BLACK : GREEN;
    if (isVoid(x, y, OWN) !== isVoid(x, y)) differ++;
    if (at(px, x, y).join() !== want.join()) throw new Error(`(${x}, ${y}) is ${at(px, x, y)}, not ${want}`);
  }
  expect(differ).toBeGreaterThan(1000); // the two tables are not the same void
  expect(at(px, 0, 10)).toEqual(GREEN); // column 0: void by default, in Key 0's window here
  expect(at(px, 10, 0)).toEqual(BLACK); // row 0: the other way round
  expect(at(composeKeyPixels(PANEL_GREEN, NONE, null, NONE, null, "black"), 0, 10)).toEqual(BLACK);
  expect(composeKeyPixels(PANEL_GREEN, NONE, null, NONE, null, "shown", OWN)).toEqual(PANEL_GREEN.rgb);
});

test("a nudged Key image is cropped at the windows of the table in force", () => {
  // Key 0's slot is at (5, 1). Nudged 5 left it lies on columns 0 to 71, rows 1 to 72.
  const nudges = only(0, { x: -5, y: 0 }).map((n) => n ?? { x: 0, y: 0 });
  const byDefault = composeKeyPixels(null, only(0, G), nudges, NONE);
  expect(at(byDefault, 0, 10)).toEqual(BLACK); // column 0 is outside the default window: cropped there
  expect(at(byDefault, 10, 1)).toEqual(from(10, 0)); // row 1 is inside it
  const own = composeKeyPixels(null, only(0, G), nudges, NONE, null, "black", OWN);
  expect(at(own, 0, 10)).toEqual(from(0, 9)); // column 0 is inside this window
  expect(at(own, 10, 1)).toEqual(BLACK); // and row 1 is outside it: cropped at the new top edge
  expect(at(own, 10, 2)).toEqual(from(10, 1));
  expect(at(own, 78, 40)).toEqual(BLACK); // right of the picture, in the window: black round an opaque Key image
  expect(at(composeKeyPixels(PANEL_GREEN, only(0, G), nudges, NONE, null, "shown", OWN), 79, 40)).toEqual(GREEN); // past the window's last column the panel shows
});

test("an opaque Applet picture is cropped at the windows of the table in force, and blacks that window round it", () => {
  // Key 6's slot is at (104, 101), rows 101 to 172. By OWN its window is columns 99 to 181, rows 95 to 170.
  expect(keySlot(6)).toEqual({ x: 104, y: 101, width: 72, height: 72 });
  const overlay: KeyOverlay = { from: "key", pixels: { data: G.rgb, width: 72, height: 72 } };
  const byDefault = composeKeyPixels(PANEL_GREEN, NONE, null, only(6, overlay), null, "shown");
  expect(at(byDefault, 110, 172)).toEqual(from(6, 71));
  expect(at(byDefault, 99, 99)).toEqual(GREEN); // outside the default window: the panel's
  expect(at(byDefault, 102, 99)).toEqual(BLACK);
  const own = composeKeyPixels(PANEL_GREEN, NONE, null, only(6, overlay), null, "shown", OWN);
  expect(at(own, 110, 170)).toEqual(from(6, 69));
  expect(at(own, 110, 171)).toEqual(GREEN); // rows 171 and 172 of the picture are past the window: cropped, the panel shows
  expect(at(own, 110, 172)).toEqual(GREEN);
  expect(at(own, 99, 95)).toEqual(BLACK); // the window's own corner is blacked round the picture
  expect(at(own, 181, 170)).toEqual(BLACK);
  expect(at(own, 98, 95)).toEqual(GREEN);
  expect(at(own, 182, 170)).toEqual(GREEN);
});

test("a Surface picture shows through the windows of the table in force", () => {
  const rect = { x: 99, y: 95, width: 181, height: 76 }; // Keys 6 and 7 by OWN
  const overlay: KeyOverlay = { from: "surface", rect, pixels: { data: solid(rect.width, rect.height, [0, 0, 255]), width: rect.width, height: rect.height } };
  const overlays = NONE.map((_, i) => (i === 6 || i === 7 ? overlay : null));
  const px = composeKeyPixels(PANEL_GREEN, NONE, null, overlays, null, "shown", OWN);
  for (const [x, y] of [[99, 95], [181, 170], [202, 95], [279, 170]]) expect(at(px, x, y)).toEqual([0, 0, 255]);
  for (const [x, y] of [[98, 100], [182, 100], [201, 100], [140, 94], [140, 171]]) expect(at(px, x, y)).toEqual(GREEN);
  expect(at(composeKeyPixels(PANEL_GREEN, NONE, null, overlays, null, "black", OWN), 190, 100)).toEqual(BLACK); // the void between them
});

test("a probe is over everything whatever the table, and composeKey codes the table's pixels", async () => {
  expect(composeKeyPixels(PANEL_GREEN, only(0, G), null, NONE, { show: "ruler" }, "black", OWN)).toEqual(probePixels({ show: "ruler" }));
  const img = await decodeRgb(await composeKey(PANEL_GREEN, NONE, null, NONE, null, "black", OWN));
  const w = keyWindows(OWN)[6];
  expect(near(pixel(img, w.x + 40, w.y + 30), GREEN)).toBe(true);
  expect(near(pixel(img, 190, 30), BLACK)).toBe(true);
  expect(near(pixel(img, 240, 86), BLACK)).toBe(true);
});

// ---------- the Store: windows.json, each table by its Module's serial ----------

const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}
const windowsFile = (dir: string): any => JSON.parse(readFileSync(join(dir, "windows.json"), "utf8"));
const OTHER: WindowTable = { columns: [[2, 80], [101, 180], [200, 279], [300, 379], [399, 479]], rows: [[0, 74], [97, 174], [196, 271]] };

test("the Store keeps each table by serial in windows.json, at once, and reads it back at the next open", async () => {
  const dir = await tempDir(), logs: string[] = [];
  let store = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
  expect(store.windows()).toEqual({});
  expect(existsSync(join(dir, "windows.json"))).toBe(false); // none until one is set
  await store.saveWindows({ "SERIAL-A": OWN, "SERIAL-B": OTHER });
  expect(windowsFile(dir)).toEqual({ version: 1, windows: { "SERIAL-A": { columns: OWN.columns, rows: OWN.rows }, "SERIAL-B": { columns: OTHER.columns, rows: OTHER.rows } } });
  expect(store.windows()).toEqual({ "SERIAL-A": OWN, "SERIAL-B": OTHER });
  await store.close();
  store = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
  expect(store.windows()).toEqual({ "SERIAL-A": OWN, "SERIAL-B": OTHER });
  await store.saveWindows({ "SERIAL-B": OTHER });
  expect(windowsFile(dir)).toEqual({ version: 1, windows: { "SERIAL-B": { columns: OTHER.columns, rows: OTHER.rows } } });
  await store.saveWindows({});
  expect(windowsFile(dir)).toEqual({ version: 1, windows: {} });
  await store.close();
  expect(logs).toEqual([]);
});

test("a table equal to the default is no table of its own: it is not written, and one in the file reads as none", async () => {
  const dir = await tempDir();
  let store = await openStore(dir, { saveDelayMs: 5, log: () => {} });
  await store.saveWindows({ "SERIAL-A": structuredClone(DEFAULT_WINDOWS), "SERIAL-B": OTHER });
  expect(Object.keys(windowsFile(dir).windows)).toEqual(["SERIAL-B"]);
  expect(store.windows()).toEqual({ "SERIAL-B": OTHER });
  await store.close();
  await writeFile(join(dir, "windows.json"), JSON.stringify({ version: 1, windows: { "SERIAL-A": DEFAULT_WINDOWS, "SERIAL-B": OTHER } }));
  store = await openStore(dir, { saveDelayMs: 5, log: () => {} });
  expect(store.windows()).toEqual({ "SERIAL-B": OTHER });
  await store.close();
});

test("a windows.json that cannot be used is logged at open and set aside by tidy, and every Key module uses the default", async () => {
  const cases: [string, string][] = [
    ["not json", "not JSON"],
    [JSON.stringify({ version: 2, windows: {} }), "version is not 1"],
    [JSON.stringify({ version: 1 }), "windows is not an object"],
    [JSON.stringify({ version: 1, windows: { "SERIAL-A": [] } }), "windows.SERIAL-A is not an object"],
    [JSON.stringify({ version: 1, windows: { "SERIAL-A": { columns: OWN.columns } } }), "windows.SERIAL-A: rows must be three pairs of whole numbers, each [first, last]"],
    [JSON.stringify({ version: 1, windows: { "SERIAL-A": { columns: [[1, 80], [80, 180], [200, 279], [300, 379], [399, 479]], rows: OWN.rows } } }), "windows.SERIAL-A: in columns, 1 to 80 must end before 80 to 180 begins"],
    [JSON.stringify({ version: 1, windows: { "": OWN } }), "a table is kept under no serial"],
  ];
  for (const [text, why] of cases) {
    const dir = await tempDir(), logs: string[] = [];
    await writeFile(join(dir, "windows.json"), text);
    const store = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
    expect(logs).toEqual([`windows.json is unusable (${why}): every Key module uses the default windows`]);
    expect(store.windows()).toEqual({});
    expect(readdirSync(dir)).toEqual(["windows.json"]); // opening only reads
    await store.tidy();
    expect(logs[1]).toBe("windows.json set aside as windows.json.bad");
    expect(readdirSync(dir).sort()).toEqual(["windows.json.bad"]);
    expect(readFileSync(join(dir, "windows.json.bad"), "utf8")).toBe(text);
    await store.saveWindows({ "SERIAL-B": OTHER }); // and the next one set is kept as ever
    expect(Object.keys(windowsFile(dir).windows)).toEqual(["SERIAL-B"]);
    await store.close();
  }
});

test("a write of the tables the disk refuses is logged and resolves to why, and what the Store holds is as it was; the same tables again are written", async () => {
  const dir = await tempDir(), logs: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
  expect(await store.saveWindows({ "SERIAL-A": OWN })).toBeUndefined();
  await chmod(dir, 0o500);
  let why: string | undefined;
  try {
    why = await store.saveWindows({ "SERIAL-A": OWN, "SERIAL-B": OTHER });
  } finally {
    await chmod(dir, 0o700);
  }
  expect(why).toMatch(/windows\.json/);
  expect(logs).toEqual([`could not save the Key windows: ${why}`]);
  expect(store.windows()).toEqual({ "SERIAL-A": OWN });
  expect(Object.keys(windowsFile(dir).windows)).toEqual(["SERIAL-A"]);
  expect(await store.saveWindows({ "SERIAL-A": OWN, "SERIAL-B": OTHER })).toBeUndefined();
  expect(Object.keys(windowsFile(dir).windows)).toEqual(["SERIAL-A", "SERIAL-B"]);
  await store.close();
});

test("a table kept under a serial that is a name every object has is read as any other", async () => {
  const dir = await tempDir(), logs: string[] = [];
  await writeFile(join(dir, "windows.json"), `{ "version": 1, "windows": { "__proto__": ${JSON.stringify(OWN)}, "constructor": ${JSON.stringify(OTHER)} } }`);
  const store = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
  expect(Object.entries(store.windows())).toEqual([["__proto__", OWN], ["constructor", OTHER]]);
  const hub = new MasterHub(new Modules({ key: { serial: "__proto__", port: null } }), store.windows());
  expect(hub.windows("key")).toEqual(OWN);
  expect(await store.saveWindows(hub.windowTables())).toBeUndefined();
  const written = readFileSync(join(dir, "windows.json"), "utf8");
  expect(['"__proto__"', '"constructor"'].map((serial) => written.includes(serial))).toEqual([true, true]);
  await store.close();
  expect(logs).toEqual([]);
});

test("a Store in memory keeps the tables for as long as it lives", async () => {
  const store = await openStore(undefined, { saveDelayMs: 5, log: () => {} });
  expect(store.windows()).toEqual({});
  await store.saveWindows({ "SERIAL-A": OWN, "SERIAL-B": structuredClone(DEFAULT_WINDOWS) });
  expect(store.windows()).toEqual({ "SERIAL-A": OWN });
  await store.close();
});

// ---------- the Service: the `windows` write, its echo, `hello`, the Screens, the Placements ----------

// An Applet of a person's own, outside the repo, that logs the Surface and the Key windows it is told, and shows one colour
// across its Surface: a picture of exactly the Surface's size, which is refused if the Surface is another.
let own: string;
beforeAll(() => {
  own = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  writeFileSync(join(own, "sizes.ts"), `import { defineApplet, draw } from "masterhub";
export default defineApplet({
  name: "Sizes", places: { keys: { min: 1, max: 15 } },
  settings: { colour: { type: "colour", label: "Colour", default: "#ff0000" } },
  start(ctx) {
    const s = ctx.surface!;
    ctx.surface!.show(draw.solid(ctx.settings.colour, s.width, s.height));
    const r = (w: { x: number; y: number; width: number; height: number }) => w.x + "," + w.y + " " + w.width + "x" + w.height;
    ctx.log(["surface " + s.width + "x" + s.height + " at " + s.x + "," + s.y, ...ctx.keys.map((k) => "key " + k.index + " window " + r(k.window) + " in " + k.inSurface.x + "," + k.inSurface.y)].join("; "));
    ctx.onStop(() => ctx.log("stopped"));
  },
});
`);
});
afterAll(() => rmSync(own, { recursive: true, force: true }));

let h: Harness;
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined as unknown as Harness;
  }
});

const RED: RGB = [255, 0, 0], BLUE: RGB = [0, 0, 255];
const COLS = DEFAULT_WINDOWS.columns, ROWS = DEFAULT_WINDOWS.rows;
/** Windows well inside the default ones, smaller than a Key slot: what they crop is far enough from an edge to be read in a JPEG. */
const SMALL: WindowTable = { columns: [[20, 60], [120, 160], [220, 260], [320, 360], [420, 460]], rows: [[20, 55], [115, 155], [215, 250]] };
/** Windows that reach well into the default void. */
const BIG: WindowTable = { columns: [[0, 90], [95, 185], [195, 285], [295, 385], [395, 479]], rows: [[0, 85], [90, 180], [190, 271]] };
const isWindows = (m: any) => m.type === "windows";
const error = (c: TestClient) => c.next((m) => m.type === "error", 3000);
const echoOf = (module: string, t: WindowTable, custom = true) => ({ type: "windows", module, columns: t.columns, rows: t.rows, custom });
const entryOf = (t: WindowTable, custom = true) => ({ columns: t.columns, rows: t.rows, custom });
const keyEntry = async (module = "key") => (await h.client()).hello.modules[module] as KeyEntry;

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
/** Until the Key module of that serial was last sent a picture with each of these colours at its pixel. */
async function sent(serial: string, want: [number, number, RGB][]): Promise<void> {
  const end = performance.now() + 3000;
  let got: RGB[] = [];
  for (;;) {
    const jpeg = h.fake.images(serial).at(-1);
    if (jpeg) {
      const img = await decodeRgb(jpeg);
      got = want.map(([x, y]) => pixel(img, x, y));
      if (want.every(([, , rgb], i) => near(got[i], rgb, 40))) return;
    }
    if (performance.now() > end) throw new Error(`sent to ${serial}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    await Bun.sleep(10);
  }
}
async function greenPanel(c: TestClient, module = "key"): Promise<void> {
  c.image({ type: "image", module, panel: true }, await solidPng(W, H, GREEN));
  await c.next((m) => m.type === "image" && m.module === module);
}
/** Sends a `windows` write and returns the writer's echo. */
async function setWindows(c: TestClient, module: string, t: WindowTable | null, more: object = {}): Promise<any> {
  c.send({ type: "windows", module, columns: t?.columns ?? null, rows: t?.rows ?? null, ...more });
  return c.next((m) => isWindows(m) && m.module === module, 3000);
}
// By each table, with a green Whole-panel image and the void black: (40, 37) is in Key 0's window by all three; (10, 37) is
// in it by the default and BIG and void by SMALL; (88, 37) is void by the default and SMALL and in it by BIG.
const AS_DEFAULT: [number, number, RGB][] = [[40, 37, GREEN], [10, 37, GREEN], [88, 37, BLACK], [240, 86, BLACK]];
const AS_SMALL: [number, number, RGB][] = [[40, 37, GREEN], [10, 37, BLACK], [88, 37, BLACK], [240, 86, BLACK]];
const AS_BIG: [number, number, RGB][] = [[40, 37, GREEN], [10, 37, GREEN], [88, 37, GREEN], [240, 86, BLACK]];

test("hello says a Key module's windows, the default at first and not its own, and each Key's window is from it; a Dial module has none", async () => {
  h = await boot(); await h.joined();
  const { hello } = await h.client();
  expect(hello.modules.key.windows).toEqual({ columns: [[1, 80], [101, 180], [200, 279], [300, 379], [399, 479]], rows: [[0, 74], [97, 174], [196, 271]], custom: false });
  expect(hello.modules.key.keys.map((k) => k.window)).toEqual(keyWindows().map((w) => ({ ...w })));
  expect("windows" in hello.modules.dial).toBe(false);
});

test("a windows write sets the Module's table: echoed to every Client, the id on the writer's copy only; hello holds it; the Screen is composed again at once, its void black by the new table", async () => {
  h = await boot(); await h.joined();
  const c = await h.client(), other = await h.client();
  await greenPanel(c);
  await shows(AS_DEFAULT);
  expect(await setWindows(c, "key", SMALL, { id: "w" })).toEqual({ ...echoOf("key", SMALL), id: "w" });
  expect(await other.next(isWindows)).toEqual(echoOf("key", SMALL));
  await shows(AS_SMALL);
  await sent("FAKE-key", AS_SMALL); // and the Module was sent it
  const entry = await keyEntry();
  expect(entry.windows).toEqual(entryOf(SMALL));
  expect(entry.keys.map((k) => k.window)).toEqual(keyWindows(SMALL).map((w) => ({ ...w })));
  expect(entry.keys[0].window).toEqual({ x: 20, y: 20, width: 41, height: 36 });
  // with the void shown, the void of the new table shows as it was written
  c.send({ type: "screen", module: "key", void: "shown" });
  await shows([[40, 37, GREEN], [10, 37, GREEN], [88, 37, GREEN], [240, 86, GREEN]]);
  c.send({ type: "screen", module: "key", void: "black" });
  await shows(AS_SMALL);

  // another table, then the default back with null
  expect(await setWindows(c, "key", BIG)).toEqual(echoOf("key", BIG));
  await shows(AS_BIG);
  expect(await setWindows(c, "key", null, { id: "d" })).toEqual({ ...echoOf("key", DEFAULT_WINDOWS, false), id: "d" });
  expect((await other.collect(30)).filter(isWindows)).toEqual([echoOf("key", BIG), echoOf("key", DEFAULT_WINDOWS, false)]);
  await shows(AS_DEFAULT);
  expect((await keyEntry()).windows).toEqual(entryOf(DEFAULT_WINDOWS, false));
  // a write that changes nothing is echoed all the same
  expect(await setWindows(c, "key", null, { id: "again" })).toEqual({ ...echoOf("key", DEFAULT_WINDOWS, false), id: "again" });
});

test("a table equal to the default is stored as none", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  await setWindows(c, "key", SMALL);
  await until(() => existsSync(join(stateDir, "windows.json")) && "FAKE-key" in windowsFile(stateDir).windows);
  expect(windowsFile(stateDir)).toEqual({ version: 1, windows: { "FAKE-key": { columns: SMALL.columns, rows: SMALL.rows } } });
  expect(await setWindows(c, "key", structuredClone(DEFAULT_WINDOWS), { id: "same" })).toEqual({ ...echoOf("key", DEFAULT_WINDOWS, false), id: "same" });
  await until(() => Object.keys(windowsFile(stateDir).windows).length === 0);
  expect((await keyEntry()).windows.custom).toBe(false);
});

test("a windows write the disk refuses is refused with a sentence, as a Pin is, and nothing changes; the same table again is tried again, and kept", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  const other = await h.client();
  await greenPanel(c);
  await setWindows(c, "key", BIG);
  await shows(AS_BIG);
  for (const o of [c, other]) { await o.collect(30); }
  await chmod(stateDir, 0o500);
  try {
    // a table, and the default put back: neither can be kept, so neither is set
    for (const [t, id] of [[SMALL, "small"], [null, "default"]] as const) {
      c.send({ type: "windows", module: "key", columns: t?.columns ?? null, rows: t?.rows ?? null, id });
      const refused = await error(c);
      expect(refused).toEqual({ type: "error", code: "bad-value", message: expect.stringMatching(/^could not save the Key windows: .*windows\.json/), id });
      expect(h.logs).toContain(refused.message);
    }
    expect((await c.collect(30)).filter(isWindows)).toEqual([]);
    expect((await other.collect(30)).filter((m) => isWindows(m) || m.type === "error")).toEqual([]);
    expect((await keyEntry()).windows).toEqual(entryOf(BIG));
    await shows(AS_BIG);
    // the table in force again changes nothing, so there is nothing to keep and nothing to refuse
    expect(await setWindows(c, "key", BIG, { id: "same" })).toEqual({ ...echoOf("key", BIG), id: "same" });
    expect(await other.next(isWindows)).toEqual(echoOf("key", BIG));
  } finally {
    await chmod(stateDir, 0o700);
  }
  expect(windowsFile(stateDir)).toEqual({ version: 1, windows: { "FAKE-key": { columns: BIG.columns, rows: BIG.rows } } });
  // the disk takes it now: the same write again is set, echoed and kept
  expect(await setWindows(c, "key", SMALL, { id: "again" })).toEqual({ ...echoOf("key", SMALL), id: "again" });
  expect(await other.next(isWindows)).toEqual(echoOf("key", SMALL));
  await shows(AS_SMALL);
  expect(windowsFile(stateDir)).toEqual({ version: 1, windows: { "FAKE-key": { columns: SMALL.columns, rows: SMALL.rows } } }); // written before the echo
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = await boot({ stateDir }); await h.joined();
  c = await h.client();
  expect(c.hello.modules.key.windows).toEqual(entryOf(SMALL));
});

test("a windows write is refused whole, with a sentence saying which rule, and nothing changes", async () => {
  h = await boot({ fake: { modules: ["base", "key", "dial"] } }); await h.joined(3);
  const c = await h.client(), other = await h.client();
  const key = "module must be the name of a Key module";
  const refused: [object, string][] = [
    [{ module: "dial", columns: COLS, rows: ROWS }, key],
    [{ module: "fader", columns: null, rows: null }, key],
    [{ module: "nothing", columns: COLS, rows: ROWS }, key],
    [{ columns: COLS, rows: ROWS }, key],
    [{ module: "key2", columns: COLS, rows: ROWS }, "there is no Module key2"],
    [{ module: "key", columns: COLS, rows: null }, "columns and rows are both given, or both null to put the default back"],
    [{ module: "key", columns: null, rows: ROWS }, "columns and rows are both given, or both null to put the default back"],
    [{ module: "key" }, "columns must be five pairs of whole numbers, each [first, last]"],
    [{ module: "key", columns: COLS }, "rows must be three pairs of whole numbers, each [first, last]"],
    [{ module: "key", columns: COLS.slice(1), rows: ROWS }, "columns must be five pairs of whole numbers, each [first, last]"],
    [{ module: "key", columns: [[1.5, 80], ...COLS.slice(1)], rows: ROWS }, "columns must be five pairs of whole numbers, each [first, last]"],
    [{ module: "key", columns: COLS, rows: [...ROWS, [272, 273]] }, "rows must be three pairs of whole numbers, each [first, last]"],
    [{ module: "key", columns: [[80, 1], ...COLS.slice(1)], rows: ROWS }, "in columns, 80 to 1 has its first after its last"],
    [{ module: "key", columns: COLS, rows: [[0, 74], [174, 97], [196, 271]] }, "in rows, 174 to 97 has its first after its last"],
    [{ module: "key", columns: [...COLS.slice(0, 4), [399, 480]], rows: ROWS }, "columns lie in 0 to 479: 399 to 480 does not"],
    [{ module: "key", columns: [[-1, 80], ...COLS.slice(1)], rows: ROWS }, "columns lie in 0 to 479: -1 to 80 does not"],
    [{ module: "key", columns: COLS, rows: [[0, 74], [97, 174], [196, 272]] }, "rows lie in 0 to 271: 196 to 272 does not"],
    [{ module: "key", columns: [[1, 101], ...COLS.slice(1)], rows: ROWS }, "in columns, 1 to 101 must end before 101 to 180 begins"],
    [{ module: "key", columns: [COLS[1], COLS[0], ...COLS.slice(2)], rows: ROWS }, "in columns, 101 to 180 must end before 1 to 80 begins"],
    [{ module: "key", columns: COLS, rows: [[0, 97], [97, 174], [196, 271]] }, "in rows, 0 to 97 must end before 97 to 174 begins"],
  ];
  for (const [write, message] of refused) {
    c.send({ type: "windows", ...write, id: "r" });
    expect([write, await error(c)]).toEqual([write, { type: "error", code: "bad-value", message, id: "r" }]);
  }
  expect([...(await c.collect(30)), ...(await other.collect(30))].filter(isWindows)).toEqual([]);
  expect((await keyEntry()).windows).toEqual(entryOf(DEFAULT_WINDOWS, false));
});

test("a name no Module has, and a Module that reports no serial, have nothing to keep a table by: refused", async () => {
  h = await boot({ fake: { modules: ["base", "dial"] } }); await h.joined(2);
  const c = await h.client();
  c.send({ type: "windows", module: "key", columns: SMALL.columns, rows: SMALL.rows, id: "n" });
  expect(await error(c)).toEqual({ type: "error", code: "bad-value", message: "no Module has the name key: a table of Key windows is kept by its Module's serial number", id: "n" });
  expect((await keyEntry()).windows).toEqual(entryOf(DEFAULT_WINDOWS, false));
  // held state alone: a Key module bound by its port, with no serial
  const hub = new MasterHub(new Modules({ key: { serial: null, port: "3-1.2" }, key2: { serial: "S2", port: "3-1.3" } }));
  expect(hub.windowsOwner("key")).toEqual({ refused: "the Key module reports no serial number: a table of Key windows is kept by its Module's serial number" });
  expect(hub.windowsOwner("key2")).toEqual({ serial: "S2" });
  expect(hub.windowsOwner("key3")).toEqual({ refused: "there is no Module key3" });
});

test("two Key modules with different tables are composed rightly at once, each by its own", async () => {
  h = await boot({ fake: { modules: ["base", "key", "key", "key"] } }); await h.joined(4);
  const c = await h.client();
  for (const module of ["key", "key2", "key3"]) await greenPanel(c, module);
  expect(await setWindows(c, "key", SMALL)).toEqual(echoOf("key", SMALL));
  expect(await setWindows(c, "key2", BIG)).toEqual(echoOf("key2", BIG));
  await Promise.all([shows(AS_SMALL, "key"), shows(AS_BIG, "key2"), shows(AS_DEFAULT, "key3")]);
  await Promise.all([sent("FAKE-key", AS_SMALL), sent("FAKE-key-2", AS_BIG), sent("FAKE-key-3", AS_DEFAULT)]);
  const { modules } = (await h.client()).hello;
  expect([modules.key, modules.key2, modules.key3].map((m) => (m as KeyEntry).windows)).toEqual([entryOf(SMALL), entryOf(BIG), entryOf(DEFAULT_WINDOWS, false)]);
  expect((modules.key2 as KeyEntry).keys[0].window).toEqual({ x: 0, y: 0, width: 91, height: 86 });
  // a change on all three at once, and each is still its own
  c.send({ type: "windows", module: "key", columns: BIG.columns, rows: BIG.rows });
  c.send({ type: "windows", module: "key2", columns: null, rows: null });
  c.send({ type: "windows", module: "key3", columns: SMALL.columns, rows: SMALL.rows });
  await Promise.all([shows(AS_BIG, "key"), shows(AS_DEFAULT, "key2"), shows(AS_SMALL, "key3")]);
});

test("a nudged Key image and an Applet's opaque Key picture are cropped at the new windows; the nudge stays as it is", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  await greenPanel(c);
  c.send({ type: "screen", module: "key", void: "shown" });
  // Key 0's image, nudged 5 right and 5 down, lies on columns 10 to 81, rows 6 to 77: past the default window's right and bottom edges.
  c.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, RED));
  c.send({ type: "nudge", module: "key", index: 0, x: 5, y: 5 });
  // An opaque Applet picture on Key 6: its slot is columns 104 to 175, rows 101 to 172.
  c.send({ type: "place", applet: "solid", places: ["key:6"], settings: { colour: "#0000ff" }, id: "p" });
  expect((await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === "p", 3000)).type).toBe("placement");
  await shows([[40, 37, RED], [14, 37, RED], [4, 37, BLACK], [140, 136, BLUE], [108, 136, BLUE], [102, 136, BLACK], [98, 136, GREEN]]);

  await setWindows(c, "key", SMALL); // Key 0: columns 20 to 60, rows 20 to 55; Key 6: columns 120 to 160, rows 115 to 155
  await shows([[40, 37, RED], [14, 37, GREEN], [66, 37, GREEN], [40, 12, GREEN], [40, 62, GREEN], [24, 24, RED], [56, 51, RED],
    [140, 136, BLUE], [108, 136, GREEN], [170, 136, GREEN], [140, 108, GREEN], [140, 162, GREEN], [124, 119, BLUE], [156, 151, BLUE]]);
  expect((await keyEntry()).keys[0].nudge).toEqual({ x: 5, y: 5 });

  await setWindows(c, "key", BIG); // Key 0: columns 0 to 90, rows 0 to 85; Key 6: columns 95 to 185, rows 90 to 180
  await shows([[40, 37, RED], [14, 37, RED], [79, 75, RED], [4, 37, BLACK], [87, 37, BLACK], [40, 82, BLACK], [93, 37, GREEN],
    [140, 136, BLUE], [98, 136, BLACK], [182, 136, BLACK], [140, 93, BLACK], [140, 177, BLACK], [190, 136, GREEN]]);
  expect((await keyEntry()).keys[0].nudge).toEqual({ x: 5, y: 5 });
});

test("a running Applet with Keys on the Module is begun anew and draws for the new sizes, with the same id, Places and settings; one with no Key there runs on", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } }); await h.joined();
  const c = await h.client();
  const place = async (applet: string, places: string[], settings: object) => {
    c.send({ type: "place", applet, places, settings, id: "p" });
    const m = await c.next((x) => (x.type === "placement" || x.type === "error") && x.id === "p", 3000);
    expect(m.type).toBe("placement");
    return m;
  };
  const line = (placement: string, text: string) => c.next((m) => m.type === "applet-log" && m.placement === placement && m.line === text, 3000);
  const sizes = await place("sizes", ["key:6", "key:7"], { colour: "#0000ff" });
  await line(sizes.placement, "surface 179x78 at 101,97; key 6 window 101,97 80x78 in 0,0; key 7 window 200,97 80x78 in 99,0");
  const onDial = await place("solid", ["dial"], { colour: "#00ff00" });
  await line(onDial.placement, "started");
  await shows([[105, 136, BLUE], [276, 136, BLUE]]);
  const history = (await h.client()).hello.history;
  await c.collect(40); c.inbox.splice(0);

  await setWindows(c, "key", BIG);
  // it is told the windows and the Surface of the table in force, and its picture of the new size is shown
  await line(sizes.placement, "surface 191x91 at 95,90; key 6 window 95,90 91x91 in 0,0; key 7 window 195,90 91x91 in 100,0");
  await shows([[97, 93, BLUE], [183, 178, BLUE], [197, 93, BLUE], [283, 178, BLUE], [190, 136, BLACK]]);
  const told = await c.collect(60);
  expect(told.filter((m) => m.type === "applet-log" && m.placement === sizes.placement).map((m) => m.line).sort()).toEqual(["started anew: the Key windows of key changed", "stopped"]); // the old run was ended, once
  expect(told.filter((m) => m.type === "applet-log" && m.placement === onDial.placement)).toEqual([]); // the one on the Dial was left running
  expect(told.filter((m) => m.type === "history")).toEqual([]);
  expect(told.filter((m) => m.type === "placement" && m.removed)).toEqual([]);
  const hello = (await h.client()).hello;
  expect(hello.history).toEqual(history);
  expect(hello.placements).toEqual([
    { placement: sizes.placement, applet: "sizes", places: ["key:6", "key:7"], settings: { colour: "#0000ff" }, pinned: false, state: "running", error: null },
    { placement: onDial.placement, applet: "solid", places: ["dial"], settings: { colour: "#00ff00" }, pinned: false, state: "running", error: null },
  ]);

  // a write that changes nothing begins nothing anew
  await setWindows(c, "key", BIG);
  expect((await c.collect(60)).filter((m) => m.type === "applet-log")).toEqual([]);
  // and back to the default it draws for the default sizes again
  await setWindows(c, "key", null);
  await line(sizes.placement, "surface 179x78 at 101,97; key 6 window 101,97 80x78 in 0,0; key 7 window 200,97 80x78 in 99,0");
  await shows([[105, 136, BLUE], [276, 136, BLUE], [97, 93, BLACK]]);
});

test("a windows write is no undo step and sends no history; an undo, a redo and a Preset load leave the table alone; it is in no saved state and no Preset", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  await greenPanel(c);
  c.send({ type: "screen", module: "key", brightness: 50 });
  await c.next((m) => m.type === "history" && m.undo === 2);
  await c.collect(30); c.inbox.splice(0);

  await setWindows(c, "key", SMALL);
  expect((await c.collect(40)).filter((m) => m.type === "history")).toEqual([]);
  expect((await h.client()).hello.history).toMatchObject({ undo: 2, redo: 0, at: 2 });
  c.send({ type: "preset", slot: 0, action: "save", name: "Small" });
  await c.next((m) => m.type === "preset");

  // the default back, then the Preset saved while SMALL was in force: its load changes nothing
  await setWindows(c, "key", null);
  await shows(AS_DEFAULT);
  c.send({ type: "preset", slot: 0, action: "load", id: "l" });
  expect(await c.next((m) => m.id === "l")).toMatchObject({ type: "history", undo: 2, redo: 0 });
  expect((await c.collect(40)).filter(isWindows)).toEqual([]);
  expect((await keyEntry()).windows).toEqual(entryOf(DEFAULT_WINDOWS, false));

  // an undo and a redo across the steps made before and after a table was set
  await setWindows(c, "key", BIG);
  c.send({ type: "screen", module: "key", brightness: 60 });
  await c.next((m) => m.type === "history" && m.undo === 3);
  c.send({ type: "undo", steps: 3, id: "u" });
  await c.next((m) => m.type === "history" && m.id === "u");
  expect((await keyEntry()).windows).toEqual(entryOf(BIG));
  c.send({ type: "redo", steps: 3, id: "r" });
  await c.next((m) => m.type === "history" && m.id === "r");
  expect((await c.collect(40)).filter(isWindows)).toEqual([]);
  expect((await keyEntry()).windows).toEqual(entryOf(BIG));
  await shows(AS_BIG);
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  expect(readFileSync(join(stateDir, "state.json"), "utf8")).not.toContain("windows");
  expect(readFileSync(join(stateDir, "presets", "0.json"), "utf8")).not.toContain("windows");
  expect(Object.keys(windowsFile(stateDir).windows)).toEqual(["FAKE-key"]);
});

test("the table is kept across a Service stop and start, and the Screen is composed by it from the first", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  await greenPanel(c);
  await setWindows(c, "key", SMALL);
  await shows(AS_SMALL);
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  h = await boot({ stateDir }); await h.joined();
  c = await h.client();
  expect(c.hello.modules.key.windows).toEqual(entryOf(SMALL));
  expect(c.hello.modules.key.keys[14].window).toEqual({ x: 420, y: 215, width: 41, height: 36 });
  expect(c.hello.history).toEqual({ undo: 0, redo: 0, at: 0, steps: [] });
  await sent("FAKE-key", AS_SMALL);
  await shows(AS_SMALL);
});

test("the table stays with the Module, not the name: a swap takes it to the other name, and each Screen is composed by its Module's own", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir, fake: { modules: ["base", "key", "key"] }, applets: { builtin: FIXTURE_APPLETS, own } }); await h.joined(3);
  const c = await h.client();
  await greenPanel(c, "key");
  await greenPanel(c, "key2");
  await setWindows(c, "key", SMALL);
  await Promise.all([sent("FAKE-key", AS_SMALL), sent("FAKE-key-2", AS_DEFAULT)]);
  c.send({ type: "place", applet: "sizes", places: ["key:6"], settings: { colour: "#0000ff" }, id: "p" });
  const placed = await c.next((m) => m.type === "placement" && m.id === "p", 3000);
  await c.next((m) => m.type === "applet-log" && m.line === "surface 41x41 at 120,115; key 6 window 120,115 41x41 in 0,0", 3000);
  c.inbox.splice(0);

  c.send({ type: "module", module: "key", swap: "key2", id: "s" });
  const told = [await c.next((m) => m.type === "module" && m.id === "s", 3000), await c.next((m) => m.type === "module" && m.id === "s", 3000)];
  expect(told.map((m) => [m.module, m.serial, m.windows.custom, m.keys[0].window.x])).toEqual([["key", "FAKE-key-2", false, 1], ["key2", "FAKE-key", true, 20]]);
  await c.next((m) => m.type === "module" && m.present, 3000); await c.next((m) => m.type === "module" && m.present, 3000);
  // each Module is sent its name's look by its own table: both green panels, SMALL still on the Module that had it
  await Promise.all([sent("FAKE-key", AS_SMALL), sent("FAKE-key-2", AS_DEFAULT), shows(AS_SMALL, "key2"), shows(AS_DEFAULT, "key")]);
  // the Placement stays on key:6, which is on the other Module now: it is begun anew for that Module's windows
  await c.next((m) => m.type === "applet-log" && m.placement === placed.placement && m.line === "surface 80x78 at 101,97; key 6 window 101,97 80x78 in 0,0", 3000);
  const { modules } = (await h.client()).hello;
  expect([(modules.key as KeyEntry).windows, (modules.key2 as KeyEntry).windows]).toEqual([entryOf(DEFAULT_WINDOWS, false), entryOf(SMALL)]);
  expect(Object.keys(windowsFile(stateDir).windows)).toEqual(["FAKE-key"]);
});

test("forgetting a Module's name keeps its table, and the Module has it still when it comes back under another name", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir, fake: { modules: ["base", "key", "key", "key"] } }); await h.joined(4);
  const c = await h.client();
  await setWindows(c, "key3", SMALL);
  for (const serial of ["FAKE-key-2", "FAKE-key-3"]) { h.fake.unplug(serial); await c.next((m) => m.type === "module" && !m.present); }
  for (const module of ["key2", "key3"]) {
    c.send({ type: "module", module, forget: true });
    expect(await c.next((m) => m.type === "module")).toMatchObject({ module, forgotten: true });
  }
  expect(Object.keys((await h.client()).hello.modules)).not.toContain("key3");
  expect(windowsFile(stateDir)).toEqual({ version: 1, windows: { "FAKE-key-3": { columns: SMALL.columns, rows: SMALL.rows } } });

  // the Module that was key3 comes back: it is key2 now, the lowest free name, and its table is its own still
  h.fake.plug("key", "FAKE-key-3");
  const back = await c.next((m) => m.type === "module" && m.present, 3000);
  expect([back.module, back.serial, back.windows]).toEqual(["key2", "FAKE-key-3", entryOf(SMALL)]);
  expect(back.keys[0].window).toEqual({ x: 20, y: 20, width: 41, height: 36 });
  await greenPanel(c, "key2");
  await Promise.all([shows(AS_SMALL, "key2"), sent("FAKE-key-3", AS_SMALL)]);
  // across a stop and a start too
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = await boot({ stateDir, fake: { modules: ["base", "key", "key", "key"] } }); await h.joined(4);
  const { modules } = (await h.client()).hello;
  expect(Object.fromEntries(["key", "key2", "key3"].map((n) => [(modules[n] as KeyEntry).serial, (modules[n] as KeyEntry).windows.custom]))).toEqual({ "FAKE-key": false, "FAKE-key-3": true, "FAKE-key-2": false });
});

test("forgetting a kind name whose Module has its own table composes nothing for the name, which nothing is bound to: as with the default table", async () => {
  // what a Client hears of the forget, and what /shown/key answers after it, with the default table and with the Module's own
  const heard: { types: string[]; status: number; windows: unknown }[] = [];
  for (const table of [null, SMALL]) {
    h = await boot(); await h.joined();
    const c = await h.client();
    if (table) await setWindows(c, "key", table);
    await greenPanel(c);
    await shows(table ? AS_SMALL : AS_DEFAULT);
    h.fake.unplug("FAKE-key");
    await c.next((m) => m.type === "module" && m.module === "key" && !m.present);
    await c.collect(30);
    c.send({ type: "module", module: "key", forget: true, id: "f" });
    const answer = await c.next((m) => m.type === "module" && m.id === "f", 3000);
    const before = c.inbox.splice(0); // what came before the answer and is still there
    const after = await c.collect(50);
    heard.push({ types: [...before, ...after].map((m) => m.type).sort(), status: (await h.http("/shown/key")).status, windows: answer.windows });
    await h.stop();
    expect(h.fake.violations).toEqual([]);
  }
  h = undefined as unknown as Harness;
  expect(heard[1]).toEqual(heard[0]);
  expect(heard[0].types).not.toContain("shown");
  expect(heard[0].windows).toEqual(entryOf(DEFAULT_WINDOWS, false)); // the name stays, with nothing bound to it and the default
});

test("an unusable windows.json is set aside at start, as the other files are, and the default is used", async () => {
  const stateDir = await tempDir();
  await writeFile(join(stateDir, "windows.json"), JSON.stringify({ version: 1, windows: { "FAKE-key": { columns: [[5, 1]], rows: [] } } }));
  h = await boot({ stateDir }); await h.joined();
  expect(h.logs).toContain("windows.json is unusable (windows.FAKE-key: columns must be five pairs of whole numbers, each [first, last]): every Key module uses the default windows");
  expect(h.logs).toContain("windows.json set aside as windows.json.bad");
  expect(readdirSync(stateDir)).toContain("windows.json.bad");
  expect(readdirSync(stateDir)).not.toContain("windows.json");
  const c = await h.client();
  expect(c.hello.modules.key.windows).toEqual(entryOf(DEFAULT_WINDOWS, false));
  await greenPanel(c);
  await shows(AS_DEFAULT);
  await setWindows(c, "key", SMALL); // and one set now is kept
  await until(() => existsSync(join(stateDir, "windows.json")));
  expect(Object.keys(windowsFile(stateDir).windows)).toEqual(["FAKE-key"]);
});

test("an older Client that never sends windows sees nothing change: the default table, every Key's window as before, no windows message, no windows.json", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  await greenPanel(c);
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  c.send({ type: "nudge", module: "key", index: 3, x: 2, y: -2 });
  c.send({ type: "screen", module: "key", void: "shown" });
  c.send({ type: "screen", module: "key", void: "black" });
  c.send({ type: "place", applet: "solid", places: ["key:6", "key:7"], settings: { colour: "#0000ff", mode: "surface" } });
  await c.next((m) => m.type === "placement", 3000);
  c.send({ type: "undo" });
  await c.next((m) => m.type === "history" && m.redo === 1, 3000);
  c.send({ type: "preset", slot: 1, action: "save" });
  await c.next((m) => m.type === "preset");
  c.send({ type: "preset", slot: 1, action: "load" });
  await shows(AS_DEFAULT);
  expect((await c.collect(60)).filter(isWindows)).toEqual([]);
  const { hello } = await h.client();
  expect(hello.modules.key.keys.map((k) => k.window)).toEqual(keyWindows().map((w) => ({ ...w })));
  expect(hello.modules.key.windows.custom).toBe(false);
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  expect(readdirSync(stateDir)).not.toContain("windows.json");
});
