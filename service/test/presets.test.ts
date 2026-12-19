import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, until, type Harness, type TestClient } from "./harness";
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

const RED: [number, number, number] = [220, 0, 0], GREEN: [number, number, number] = [0, 200, 0], BLACK: [number, number, number] = [0, 0, 0];
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const EMPTY = [null, null, null, null, null, null];
const counts = (undo: number, redo: number) => ({ type: "history" as const, undo, redo });
/** A `history` as its counts alone (and its `id`), without the steps it lists; any other message as it is. */
const counted = (m: any) => { if (m.type !== "history") return m; const { at: _at, steps: _steps, ...rest } = m; return rest; };
const IMAGE_URL = /^\/image\/key\/3\?r=\d+$/;

/** A new state directory of the test's own, removed after the test. */
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}

/** Key 3's slot (column 3, row 0) on the Key Screen the fake shows now. */
async function key3(): Promise<[number, number, number]> {
  return pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 303 + 36, 1 + 36);
}

/** Sends a Preset save and returns the echo it gets. */
async function save(c: TestClient, slot: number, name?: string): Promise<any> {
  c.send({ type: "preset", slot, action: "save", ...(name === undefined ? {} : { name }) });
  return c.next((m) => m.type === "preset" && m.slot === slot);
}

test("save echoes the slot to every Client and hello lists it", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  expect(a.hello.presets).toEqual(EMPTY);
  a.send({ type: "preset", slot: 0, action: "save", name: "  Work  ", id: "p1" });
  const echo = await a.next();
  expect(echo).toEqual({ type: "preset", slot: 0, name: "Work", savedAt: expect.stringMatching(ISO_UTC), id: "p1" });
  expect(Number.isNaN(Date.parse(echo.savedAt))).toBe(false);
  expect(await b.next()).toEqual({ type: "preset", slot: 0, name: "Work", savedAt: echo.savedAt });
  const { hello } = await h.client();
  expect(hello.presets).toEqual([{ name: "Work", savedAt: echo.savedAt }, null, null, null, null, null]);
  expect(hello.history).toMatchObject({ undo: 0, redo: 0 }); // a save is no undo step
  expect(await a.collect(30)).toEqual([]);
});

test("load puts everything back, as ordinary echoes, and is one undo step", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "light", module: "knob", index: 1, colour: "#ff2200", effect: "static" });
  a.send({ type: "light", module: "base", colour: "#00ff00" });
  a.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  a.send({ type: "screen", module: "dial", brightness: 70 });
  await a.next((m) => m.type === "screen");
  await save(a, 1, "Work");
  // everything but the Base, changed
  a.send({ type: "light", module: "knob", index: 1, colour: "#0000ff", effect: "breathing" });
  a.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, GREEN));
  a.send({ type: "screen", module: "dial", brightness: 20 });
  expect(await a.next((m) => m.type === "history" && m.undo === 7)).toMatchObject(counts(7, 0));
  await until(() => h.fake.lights("knob")[1].colour === "#0000ff" && h.fake.brightness("dial") === 20);
  await h.quiet();
  a.inbox.splice(0); b.inbox.splice(0);
  let n = h.fake.images("panel").length;

  a.send({ type: "preset", slot: 1, action: "load", id: "l" });
  const echoes = [
    { type: "light", module: "knob", index: 1, colour: "#ff2200", brightness: 4, effect: "static" },
    { type: "screen", module: "dial", brightness: 70 },
    { type: "image", module: "key", index: 3, url: expect.stringMatching(IMAGE_URL) },
    counts(8, 0),
  ];
  for (const c of [a, b]) {
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await c.next());
    expect(got.map(counted)).toEqual(c === a ? echoes.map((e) => ({ ...e, id: "l" })) : echoes); // the sender's copies carry its id
    expect(await c.collect(30)).toEqual([]); // nothing for the Base, which the load left as it was
  }
  await until(() => h.fake.lights("knob")[1].colour === "#ff2200" && h.fake.brightness("dial") === 70 && h.fake.images("panel").length > n);
  await h.quiet();
  expect(h.fake.lights("knob")[1]).toEqual({ colour: "#ff2200", brightness: 4, effect: "static" });
  expect(near(await key3(), RED)).toBe(true);

  n = h.fake.images("panel").length;
  a.send({ type: "undo" }); // one step back to the changed state
  expect(await a.next()).toEqual({ type: "light", module: "knob", index: 1, colour: "#0000ff", brightness: 4, effect: "breathing" });
  expect(await a.next()).toEqual({ type: "screen", module: "dial", brightness: 20 });
  expect(await a.next()).toMatchObject({ type: "image", module: "key", index: 3, url: expect.stringMatching(IMAGE_URL) });
  expect(await a.next()).toMatchObject(counts(7, 1));
  await until(() => h.fake.lights("knob")[1].colour === "#0000ff" && h.fake.brightness("dial") === 20 && h.fake.images("panel").length > n);
  await h.quiet();
  expect(near(await key3(), GREEN)).toBe(true);
});

test("a load that changes nothing makes no step and is still answered", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  a.send({ type: "undo" });
  expect(await a.next((m) => m.type === "history" && m.redo === 1)).toMatchObject(counts(0, 1));
  await save(a, 0, "Plain");
  await b.next((m) => m.type === "preset");
  a.inbox.splice(0); b.inbox.splice(0);
  a.send({ type: "preset", slot: 0, action: "load", id: "l" });
  expect(await a.next()).toMatchObject({ ...counts(0, 1), id: "l" }); // no echo, and redo is kept: no step was made
  expect(await b.next()).toMatchObject(counts(0, 1));
  expect(await a.collect(30)).toEqual([]);
  a.send({ type: "redo" });
  expect(await a.next()).toMatchObject({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
});

test("save with no name keeps the name, or names an empty slot Preset N", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  expect(await save(c, 4)).toMatchObject({ slot: 4, name: "Preset 5" });
  c.send({ type: "light", module: "knob", index: 0, brightness: 30 });
  const first = await save(c, 2, "Evening");
  c.send({ type: "light", module: "knob", index: 0, brightness: 60 });
  const second = await save(c, 2);
  expect(second).toEqual({ type: "preset", slot: 2, name: "Evening", savedAt: expect.stringMatching(ISO_UTC) });
  expect(Date.parse(second.savedAt)).toBeGreaterThanOrEqual(Date.parse(first.savedAt));
  expect((await h.client()).hello.presets).toEqual([null, null, { name: "Evening", savedAt: second.savedAt }, null, { name: "Preset 5", savedAt: expect.stringMatching(ISO_UTC) }, null]);
  c.send({ type: "light", module: "knob", index: 0, brightness: 90 });
  c.send({ type: "preset", slot: 2, action: "load", id: "l" }); // the second save replaced the first
  expect(await c.next((m) => m.type === "light" && m.id === "l")).toMatchObject({ module: "knob", index: 0, brightness: 60 });
});

test("a save holds every write sent before it and none sent after, even behind a picture being fitted", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "dial" }, await solidPng(3000, 3000, RED)); // tens of ms to fit
  c.send({ type: "light", module: "knob", index: 1, colour: "#00ff00" }); // waits behind the picture
  c.send({ type: "preset", slot: 0, action: "save", name: "Before" });
  c.send({ type: "light", module: "knob", index: 1, colour: "#0000ff" }); // after the save
  const got = [];
  for (let i = 0; i < 7; i++) got.push(await c.next(undefined, 3000));
  expect(got.map((m) => m.type === "light" ? m.colour : m.type)).toEqual(["image", "history", "#00ff00", "history", "preset", "#0000ff", "history"]);
  c.image({ type: "image", module: "dial" }, new Uint8Array());
  await c.next((m) => m.type === "image" && m.url === null);
  c.inbox.splice(0);
  c.send({ type: "preset", slot: 0, action: "load" });
  expect(await c.next()).toEqual({ type: "light", module: "knob", index: 1, colour: "#00ff00", brightness: 4, effect: "off" });
  expect(await c.next()).toMatchObject({ type: "image", module: "dial", url: expect.stringMatching(/^\/image\/dial\?r=\d+$/) });
});

test("loading an empty slot is an error", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "preset", slot: 2, action: "load", id: "e" });
  expect(await a.next()).toEqual({ type: "error", code: "bad-value", message: "preset 3 is empty", id: "e" });
  a.send({ type: "preset", slot: 0, action: "load" });
  expect(await a.next()).toEqual({ type: "error", code: "bad-value", message: "preset 1 is empty" });
  expect(await b.collect(30)).toEqual([]);
  expect(await a.collect(0)).toEqual([]);
  expect((await h.client()).hello.history).toMatchObject({ undo: 0, redo: 0 });
});

test("clear empties the slot", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  await save(a, 3, "Work");
  await b.next((m) => m.type === "preset");
  a.send({ type: "preset", slot: 3, action: "clear", id: "c" });
  expect(await a.next()).toEqual({ type: "preset", slot: 3, name: null, id: "c" });
  expect(await b.next()).toEqual({ type: "preset", slot: 3, name: null });
  expect((await h.client()).hello.presets).toEqual(EMPTY);
  a.send({ type: "preset", slot: 3, action: "clear", id: "again" }); // an empty slot: the same, and no error
  expect(await a.next()).toEqual({ type: "preset", slot: 3, name: null, id: "again" });
  expect(await b.next()).toEqual({ type: "preset", slot: 3, name: null });
  a.send({ type: "preset", slot: 3, action: "load" });
  expect(await a.next()).toEqual({ type: "error", code: "bad-value", message: "preset 4 is empty" });
  expect((await h.client()).hello.history).toMatchObject({ undo: 0, redo: 0 }); // neither a save nor a clear is an undo step
});

test("bad slot, bad action, bad name are bad-value", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const SLOT = "slot must be an integer 0 to 5", ACTION = "action must be save, load or clear", NAME = "name must be 1 to 40 characters", ONLY_SAVE = "only a save takes a name";
  const cases: [object, string][] = [
    [{ slot: 6, action: "save" }, SLOT],
    [{ slot: 1.5, action: "load" }, SLOT],
    [{ slot: -1, action: "clear" }, SLOT],
    [{ slot: "1", action: "save" }, SLOT],
    [{ action: "save" }, SLOT],
    [{ slot: 1, action: "rename" }, ACTION],
    [{ slot: 1 }, ACTION],
    [{ slot: 1, action: "save", name: "" }, NAME],
    [{ slot: 1, action: "save", name: "   " }, NAME],
    [{ slot: 1, action: "save", name: "x".repeat(41) }, NAME],
    [{ slot: 1, action: "save", name: 5 }, NAME],
    [{ slot: 1, action: "save", name: null }, NAME],
    [{ slot: 1, action: "load", name: "Work" }, ONLY_SAVE],
    [{ slot: 1, action: "clear", name: "Work" }, ONLY_SAVE],
  ];
  for (const [fields, message] of cases) {
    c.send({ type: "preset", ...fields, id: "x" });
    expect([fields, await c.next()]).toEqual([fields, { type: "error", code: "bad-value", message, id: "x" }]);
  }
  expect((await h.client()).hello.presets).toEqual(EMPTY);
  // 40 characters after trimming is a name
  expect(await save(c, 1, `  ${"x".repeat(40)}  `)).toMatchObject({ slot: 1, name: "x".repeat(40) });
});

test("a preset loaded while a Module is absent reaches it when it joins", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#00ff00" });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, GREEN));
  await c.next((m) => m.type === "image");
  await save(c, 0, "Green");
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image");
  await until(() => h.fake.lights("knob")[1].colour === "#ff0000");
  await h.quiet();
  h.fake.unplug("knob");
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && m.module === "knob");
  await c.next((m) => m.type === "module" && m.module === "key");
  c.inbox.splice(0);
  c.send({ type: "preset", slot: 0, action: "load" });
  expect(await c.next()).toEqual({ type: "light", module: "knob", index: 1, colour: "#00ff00", brightness: 4, effect: "off" });
  expect(await c.next()).toMatchObject({ type: "image", module: "key", index: 3, url: expect.stringMatching(IMAGE_URL) });
  expect(await c.next()).toMatchObject(counts(5, 0));
  h.fake.plug("knob");
  h.fake.plug("key");
  await c.next((m) => m.type === "module" && m.module === "knob" && m.present);
  expect(h.fake.lights("knob")[1].colour).toBe("#00ff00");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  expect(near(await key3(), GREEN)).toBe(true);
});

test("presets survive a stop and start", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff2200" });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image");
  const kept = await save(c, 5, "Evening");
  c.send({ type: "light", module: "knob", index: 1, colour: "#0000ff" });
  c.image({ type: "image", module: "key", index: 3 }, new Uint8Array()); // black again
  await c.next((m) => m.type === "image" && m.url === null);
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  h = await boot({ stateDir }); await h.joined();
  c = await h.client();
  expect(c.hello.presets).toEqual([null, null, null, null, null, { name: "Evening", savedAt: kept.savedAt }]);
  expect(c.hello.modules.knob.knobs[1].light.colour).toBe("#0000ff"); // the state as it was at the stop
  expect(near(await key3(), BLACK)).toBe(true);
  const n = h.fake.images("panel").length;
  c.send({ type: "preset", slot: 5, action: "load" });
  expect(await c.next()).toEqual({ type: "light", module: "knob", index: 1, colour: "#ff2200", brightness: 4, effect: "off" });
  expect(await c.next()).toMatchObject({ type: "image", module: "key", index: 3, url: expect.stringMatching(IMAGE_URL) });
  expect(await c.next()).toMatchObject(counts(1, 0));
  await until(() => h.fake.lights("knob")[1].colour === "#ff2200" && h.fake.images("panel").length > n);
  await h.quiet();
  expect(near(await key3(), RED)).toBe(true);
});

test("a save or clear the disk refuses is an error to the sender, and the Service goes on", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const presets = join(stateDir, "presets");
  const refused = (what: string, id: string) => ({ type: "error", code: "bad-value", message: expect.stringMatching(new RegExp(`^could not ${what} preset 1: .+`)), id });
  await chmod(stateDir, 0o500); // presets/ cannot be made
  try {
    a.send({ type: "preset", slot: 0, action: "save", name: "Work", id: "s1" });
    expect(await a.next()).toEqual(refused("save", "s1"));
    await chmod(stateDir, 0o700);
    const saved = await save(a, 0, "Work");
    expect(await b.next()).toEqual({ type: "preset", slot: 0, name: "Work", savedAt: saved.savedAt });
    await chmod(presets, 0o500); // presets/0.json can be neither replaced nor removed
    a.send({ type: "preset", slot: 0, action: "save", name: "Other", id: "s2" });
    expect(await a.next()).toEqual(refused("save", "s2"));
    a.send({ type: "preset", slot: 0, action: "clear", id: "c1" });
    expect(await a.next()).toEqual(refused("clear", "c1"));
    expect(await b.collect(30)).toEqual([]); // nothing is echoed
    // the journal keeps what the notice on the page shows only for a moment
    expect(h.logs.filter((l) => / preset 1: /.test(l))).toEqual([
      expect.stringMatching(/^could not save preset 1: .+/),
      expect.stringMatching(/^could not save preset 1: .+/),
      expect.stringMatching(/^could not clear preset 1: .+/),
    ]);
    expect((await h.client()).hello.presets[0]).toEqual({ name: "Work", savedAt: saved.savedAt });
    a.send({ type: "light", module: "knob", index: 1, colour: "#ff2200", id: "w" }); // the Service goes on
    expect(await a.next()).toMatchObject({ type: "light", colour: "#ff2200", id: "w" });
    await until(() => h.fake.lights("knob")[1].colour === "#ff2200");
    await chmod(presets, 0o700);
    a.send({ type: "preset", slot: 0, action: "clear", id: "c2" });
    expect(await a.next((m) => m.type === "preset")).toEqual({ type: "preset", slot: 0, name: null, id: "c2" });
  } finally {
    await chmod(stateDir, 0o700);
    await chmod(presets, 0o700).catch(() => {});
  }
});

// --- The nudge in a Preset ---

const isNudge = (m: any) => m.type === "nudge";
const nudges = async () => (await h.client()).hello.modules.key.keys.map((k) => [k.nudge.x, k.nudge.y]);

test("a Preset carries the nudge: a load puts it back as a `nudge` echo, in one undo step, and it survives a stop and start", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let [a, b] = [await h.client(), await h.client()];
  a.send({ type: "nudge", module: "key", index: 7, x: 3, y: 3 });
  await a.next(isNudge);
  await save(a, 0, "Nudged");
  a.send({ type: "nudge", module: "key", index: 7, x: 0, y: 0 });
  expect(await a.next((m) => m.type === "history")).toMatchObject(counts(1, 0)); // the first nudge's step
  expect(await a.next((m) => m.type === "history")).toMatchObject(counts(2, 0));
  a.inbox.splice(0); b.inbox.splice(0);

  a.send({ type: "preset", slot: 0, action: "load", id: "l" });
  expect(await a.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 3, y: 3, id: "l" });
  expect(await a.next()).toMatchObject({ ...counts(3, 0), id: "l" });
  expect(await b.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 3, y: 3 });
  expect(await a.collect(30)).toEqual([]);
  expect((await nudges())[7]).toEqual([3, 3]);
  a.send({ type: "undo" }); // one step back
  expect(await a.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 0, y: 0 });
  expect(await a.next()).toMatchObject(counts(2, 1));
  expect((await nudges())[7]).toEqual([0, 0]);

  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = await boot({ stateDir }); await h.joined();
  a = await h.client();
  expect(a.hello.modules.key.keys[7].nudge).toEqual({ x: 0, y: 0 }); // the state as it was at the stop
  a.send({ type: "preset", slot: 0, action: "load" });
  expect(await a.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 3, y: 3 });
  expect(await a.next()).toMatchObject(counts(1, 0));
  expect((await nudges())[7]).toEqual([3, 3]);
});

test("Review Focus 4: a Preset saved before the nudge, loaded after Keys were nudged, puts every nudge of its Modules to 0, 0 in the load's one undo step", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  c.send({ type: "light", module: "base", colour: "#00ff00" });
  await save(c, 0, "Before");
  c.send({ type: "light", module: "base", colour: "#0000ff" });
  c.send({ type: "nudge", module: "key", index: 2, x: 1, y: -4 });
  c.send({ type: "nudge", module: "key", index: 7, x: 5, y: 5 });
  await c.next((m) => isNudge(m) && m.index === 7);
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  // The Preset file as a Service from before the nudge wrote it: the field is not there.
  const file = join(stateDir, "presets", "0.json");
  const preset = JSON.parse(readFileSync(file, "utf8"));
  expect(preset.snapshot.nudge.key).toHaveLength(15);
  delete preset.snapshot.nudge;
  writeFileSync(file, JSON.stringify(preset, null, 2));

  h = await boot({ stateDir }); await h.joined();
  c = await h.client();
  const before = await nudges();
  expect([before[2], before[7]]).toEqual([[1, -4], [5, 5]]);
  c.send({ type: "preset", slot: 0, action: "load", id: "l" });
  const got = [];
  for (let i = 0; i < 4; i++) got.push(await c.next());
  expect(got.map(counted)).toEqual([
    { type: "light", module: "base", colour: "#00ff00", brightness: 10, effect: "static", id: "l" },
    { type: "nudge", module: "key", index: 2, x: 0, y: 0, id: "l" },
    { type: "nudge", module: "key", index: 7, x: 0, y: 0, id: "l" },
    { ...counts(1, 0), id: "l" },
  ]);
  expect(await c.collect(30)).toEqual([]); // exactly Keys 2 and 7
  expect(await nudges()).toEqual(Array(15).fill([0, 0]));
  c.send({ type: "undo" }); // the load's one step: both nudges come back, with the Light
  expect(await c.next()).toMatchObject({ type: "light", module: "base", colour: "#0000ff" });
  expect(await c.next()).toEqual({ type: "nudge", module: "key", index: 2, x: 1, y: -4 });
  expect(await c.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 5, y: 5 });
  expect(await c.next()).toMatchObject(counts(0, 1));
  expect(await nudges()).toEqual(before);
});

test("Review Focus 4: a Preset file whose nudge is 14 pairs, or holds a 6, is unusable: the slot reads as empty and nothing of it is loaded", async () => {
  for (const spoil of [(n: number[][]) => { n.pop(); }, (n: number[][]) => { n[7] = [6, 0]; }]) {
    const stateDir = await tempDir();
    h = await boot({ stateDir }); await h.joined();
    let c = await h.client();
    c.send({ type: "light", module: "base", colour: "#00ff00" });
    await save(c, 0, "Spoiled");
    c.send({ type: "light", module: "base", colour: "#0000ff" });
    await c.next((m) => m.type === "light" && m.colour === "#0000ff");
    await h.stop();
    expect(h.fake.violations).toEqual([]);
    const file = join(stateDir, "presets", "0.json");
    const preset = JSON.parse(readFileSync(file, "utf8"));
    spoil(preset.snapshot.nudge.key);
    writeFileSync(file, JSON.stringify(preset));

    h = await boot({ stateDir }); await h.joined();
    c = await h.client();
    expect(c.hello.presets[0]).toBeNull();
    expect(h.logs.filter((l) => l.startsWith("presets/0.json is unusable"))).toHaveLength(1);
    c.send({ type: "preset", slot: 0, action: "load", id: "l" });
    expect(await c.next()).toEqual({ type: "error", code: "bad-value", message: "preset 1 is empty", id: "l" });
    expect((await h.client()).hello.modules.base.light.colour).toBe("#0000ff"); // not half-read: the Light it held is not put back
    // A save over it sets the file aside first.
    await save(c, 0, "Again");
    expect(existsSync(join(stateDir, "presets", "0.json.bad"))).toBe(true);
    await h.stop();
    expect(h.fake.violations).toEqual([]);
    h = undefined as unknown as Harness;
  }
});
