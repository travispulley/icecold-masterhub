import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { boot, FAST, until, type Harness } from "./harness";
import { FakeMasterHub } from "../src/simulated/fake-masterhub";
import { inspectJpeg } from "../src/simulated/jpeg-shape";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";
import { DEFAULTS, PRESET_SLOTS } from "../src/constants";
import type { Placement } from "../src/arrangement";
import { MasterHub, type Snapshot } from "../src/masterhub";
import { fit } from "../src/pictures";
import type { PlaceName } from "../src/places";
import { startService } from "../src/service";
import { defaultStateDir, leftoverRuns, openStore, prepareRunFolders, serviceFolders, unsafeFolder } from "../src/store";

let h: Harness;
const dirs: string[] = [];
// Each harness is stopped and checked once, before its state directory is removed; the pure Store tests boot none.
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined as unknown as Harness;
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  }
});

const RED: [number, number, number] = [220, 0, 0], GREEN: [number, number, number] = [0, 200, 0], BLUE: [number, number, number] = [0, 0, 220];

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

const pictureFiles = (dir: string): string[] => (existsSync(join(dir, "images")) ? readdirSync(join(dir, "images")).sort() : []);

/** Every file under `dir` with its contents, so a test can tell that nothing was renamed, removed or written. */
const everything = (dir: string): Record<string, string> =>
  Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
    const path = join(e.parentPath, e.name);
    return [path.slice(dir.length + 1), readFileSync(path).toString("base64")];
  }));

/** The hub's hand-set look as a Snapshot, with these Placements (none by default). */
const snap = (hub = new MasterHub(), placements: Snapshot["placements"] = []): Snapshot => ({ ...hub.snapshot(), placements });

const uploadedFiles = (dir: string): string[] => (existsSync(join(dir, "files")) ? readdirSync(join(dir, "files")).sort() : []);

/** A picture file name as the Store makes them; the bytes behind it do not matter to the tests that use it. */
const pictureName = (digit: string) => `${digit.repeat(64)}-72x72.png`;

/** Stops the Service, checks its fake, and starts a new one on the same state directory. */
async function restart(stateDir: string): Promise<void> {
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = await boot({ stateDir });
}

/** A Placement as a stored Snapshot holds it. */
const PLACED: Placement = { id: "aa", applet: "solid", places: ["key:1"], settings: { colour: "#ff0000" }, pinned: false };

/** The defaults, as a stored Snapshot was written before Applets: every picture black, and no `placements`, which reads as none. */
function storedState(): any {
  const light = (l: { colour: string; brightness: number; effect: string }) => ({ ...l });
  return {
    version: 1,
    lights: { base: [light(DEFAULTS.base)], fader: Array.from({ length: 5 }, () => light(DEFAULTS.fader)), knob: Array.from({ length: 3 }, () => light(DEFAULTS.knob)) },
    brightness: { key: 40, dial: 40 },
    keys: Array(15).fill(null),
    panel: null,
    dial: null,
  };
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

test("state survives a stop and start", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff2200" });
  c.send({ type: "screen", module: "dial", brightness: 70 });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image");
  await restart(stateDir);
  await h.joined();
  await until(() => h.fake.lights("knob")[1].colour === "#ff2200"); // Lighting goes back as each Module joins
  const { hello } = await h.client();
  expect(hello.modules.knob.knobs[1].light).toEqual({ colour: "#ff2200", brightness: 4, effect: "off" });
  expect(hello.modules.dial.screen.brightness).toBe(70);
  expect(hello.modules.key.keys.filter((k) => k.image !== null)).toHaveLength(1);
  const url = hello.modules.key.keys[3].image!;
  expect(url).toMatch(/^\/image\/key\/3\?r=\d+$/);
  const jpeg = new Uint8Array(await (await h.http(url)).arrayBuffer());
  expect(near(pixel(await decodeRgb(jpeg), 36, 36), RED)).toBe(true);
  // the joins put the held state back on the Screens, Client or no Client
  expect(h.fake.brightness("dial")).toBe(70);
  expect(near(pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 303 + 36, 1 + 36), RED)).toBe(true);
});

test("state is on disk saveDelayMs after a write, without a stop", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff2200" });
  await until(() => saved(stateDir)?.lights.knob[1].colour === "#ff2200");
  expect(saved(stateDir)).toMatchObject({ version: 2, brightness: { key: 40, dial: 40 }, keys: { key: Array(15).fill(null) }, panel: { key: null }, dial: { dial: null } });
});

test("stop writes a pending save at once", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir, timings: { saveDelayMs: 60_000 } }); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff2200" });
  await c.next((m) => m.type === "light");
  expect(saved(stateDir)).toBeUndefined(); // the save waits for its delay
  await h.stop();
  expect(saved(stateDir).lights.knob[1].colour).toBe("#ff2200");
});

test("a write still queued when the Service stops is not saved after the stop", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  await until(() => saved(stateDir)?.lights.knob[1].colour === "#ff0000");
  c.image({ type: "image", module: "dial" }, await solidPng(8000, 8000, RED)); // tens of ms to fit
  c.send({ type: "light", module: "knob", index: 1, colour: "#0000ff" }); // queued behind the picture
  c.send("not json"); // refused at once, so its error proves both were taken
  expect((await c.next((m) => m.type === "error")).code).toBe("bad-message");
  expect(c.inbox.some((m) => m.type === "light" && m.colour === "#0000ff")).toBe(false); // the blue is still queued
  await h.service.stop();
  await Bun.sleep(200); // by now the picture is fitted and the queued write applied: a save it started would be on disk
  expect(saved(stateDir).lights.knob[1].colour).toBe("#ff0000");
  expect(saved(stateDir).dial.dial).toBeNull();
});

/** A WebSocket Client that hands each message to `on` in the turn it arrives (the harness's Client only queues them). Resolves after its hello. */
function watch(port: number, on: (m: any) => void): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === "hello") resolve(ws); else on(m);
    };
    ws.onerror = () => reject(new Error("WebSocket refused or failed"));
  });
}

test("an undo echoed before the Service stops is in the saved state", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED)); // stays on the Key Screen, so the undo composes it
  c.image({ type: "image", module: "key", index: 5 }, await solidPng(72, 72, GREEN));
  await until(() => saved(stateDir)?.keys.key[5] != null, 3000);
  // Stop begins the moment the undo's echo arrives: the Service is still composing the Key Screen for it.
  let stopping: Promise<void> | undefined;
  const w = await watch(h.service.port, (m) => { if (m.type === "image") stopping ??= h.service.stop(); });
  c.send({ type: "undo" });
  await until(() => stopping !== undefined);
  await stopping;
  w.close();
  expect(saved(stateDir).keys.key[5]).toBeNull(); // every Client was told Key 5 is black again
  expect(saved(stateDir).keys.key[3]).not.toBeNull();
});

test("an unusable state file means defaults, a log line, and state.json.bad", async () => {
  const fourteen = storedState();
  fourteen.lights.knob[1].colour = "#ff2200";
  fourteen.keys.pop();
  for (const [text, why] of [["not json", "not JSON"], [JSON.stringify(fourteen), "15 Keys"]]) {
    const stateDir = await tempDir();
    await writeFile(join(stateDir, "state.json"), text);
    h = await boot({ stateDir }); await h.joined();
    const { hello } = await h.client();
    expect(hello.modules.knob.knobs[1].light).toEqual(DEFAULTS.knob);
    expect(h.logs.filter((l) => l.startsWith("state.json is unusable"))).toEqual([expect.stringContaining(why)]);
    expect(await readFile(join(stateDir, "state.json.bad"), "utf8")).toBe(text);
    expect(existsSync(join(stateDir, "state.json"))).toBe(false);
    await h.stop();
    expect(h.fake.violations).toEqual([]);
  }
});

test("every wrong shape makes the whole state file unusable", async () => {
  const dir = await tempDir();
  const logs: string[] = [];
  const load = async (state: unknown) => {
    await writeFile(join(dir, "state.json"), JSON.stringify(state));
    return (await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) })).load();
  };
  expect(await load(storedState())).not.toBeNull(); // the shape the cases below each break once
  const placements: Placement[] = [PLACED, { ...PLACED, id: "bb", places: ["key:2", "base"], settings: { colour: "#00ff00", on: true, step: 2.5, picture: { file: "a".repeat(64) } } }];
  expect((await load({ ...storedState(), placements }))!.placements).toEqual(placements);
  expect(await load({ ...storedState(), loaded: { slot: 5, changed: true } })).not.toBeNull();
  expect(await load({ ...storedState(), loaded: { slot: null, changed: false } })).not.toBeNull();
  expect(logs).toEqual([]);
  const cases: [string, (s: any) => void][] = [
    ["version 2", (s) => { s.version = 2; }],
    ["4 Fader Lights", (s) => { s.lights.fader.pop(); }],
    ["no Base Light", (s) => { s.lights.base = []; }],
    ["a colour that is not #rrggbb", (s) => { s.lights.knob[0].colour = "red"; }],
    ["Light brightness 0", (s) => { s.lights.base[0].brightness = 0; }],
    ["Light brightness 2.5", (s) => { s.lights.fader[1].brightness = 2.5; }],
    ["an unknown Effect", (s) => { s.lights.fader[2].effect = "disco"; }],
    ["Screen brightness 101", (s) => { s.brightness.dial = 101; }],
    ["no Key Screen brightness", (s) => { delete s.brightness.key; }],
    ["16 Keys", (s) => { s.keys.push(null); }],
    ["a picture name outside images/", (s) => { s.panel = "../state.json"; }],
    ["a picture that is not a name", (s) => { s.keys[0] = 7; }],
    ["an array", (s) => { s.lights = [s.lights]; }],
    ["placements that are not a list", (s) => { s.placements = {}; }],
    ["a Placement that is not an object", (s) => { s.placements = [null]; }],
    ["a Placement with no id", (s) => { s.placements = [{ ...PLACED, id: "" }]; }],
    ["a Placement with no Applet", (s) => { s.placements = [{ ...PLACED, applet: 5 }]; }],
    ["a Placement whose Places are not a list", (s) => { s.placements = [{ ...PLACED, places: "key:1" }]; }],
    ["a Placement with no Places", (s) => { s.placements = [{ ...PLACED, places: [] }]; }],
    ["a Place that is no Place", (s) => { s.placements = [{ ...PLACED, places: ["key:15"] }]; }],
    ["a Place listed twice", (s) => { s.placements = [{ ...PLACED, places: ["key:1", "key:1"] }]; }],
    ["two Placements on one Place", (s) => { s.placements = [PLACED, { ...PLACED, id: "bb", places: ["key:2", "key:1"] }]; }],
    ["an id twice", (s) => { s.placements = [PLACED, { ...PLACED, places: ["key:2"] }]; }],
    ["a Pinned Placement", (s) => { s.placements = [{ ...PLACED, pinned: true }]; }],
    ["a Placement with no pinned", (s) => { s.placements = [{ ...PLACED, pinned: undefined }]; }],
    ["settings that are not an object", (s) => { s.placements = [{ ...PLACED, settings: ["#ff0000"] }]; }],
    ["a setting that is null", (s) => { s.placements = [{ ...PLACED, settings: { colour: null } }]; }],
    ["a setting that is a list", (s) => { s.placements = [{ ...PLACED, settings: { colours: ["#ff0000"] } }]; }],
    ["a file that is not a SHA-256", (s) => { s.placements = [{ ...PLACED, settings: { picture: { file: "../state.json" } } }]; }],
    ["a file with more than its name", (s) => { s.placements = [{ ...PLACED, settings: { picture: { file: "a".repeat(64), path: "/etc/passwd" } } }]; }],
    ["loaded that is not an object", (s) => { s.loaded = 1; }],
    ["a loaded slot of 6", (s) => { s.loaded = { slot: 6, changed: false }; }],
    ["a loaded slot of 1.5", (s) => { s.loaded = { slot: 1.5, changed: false }; }],
    ["loaded with no changed", (s) => { s.loaded = { slot: 1 }; }],
  ];
  for (const [what, breakIt] of cases) {
    const s = storedState();
    breakIt(s);
    logs.length = 0;
    expect([what, await load(s)]).toEqual([what, null]);
    expect([what, logs]).toEqual([what, [expect.stringMatching(/^state\.json is unusable \(.+\)/)]]);
    expect(existsSync(join(dir, "state.json.bad"))).toBe(false); // only tidy sets it aside
  }
});

test("loaded: absent, it reads as no slot and nothing changed; set, it is written with the next save of the state, and read back", async () => {
  const dir = await tempDir();
  const opts = { saveDelayMs: 20, log() {} };
  await writeFile(join(dir, "state.json"), JSON.stringify(storedState())); // written before `loaded` was
  let store = await openStore(dir, opts);
  const s = (await store.load())!;
  expect(store.loaded()).toEqual({ slot: null, changed: false });
  store.setLoaded({ slot: 4, changed: true });
  expect(saved(dir).loaded).toBeUndefined(); // only a save writes it
  store.save(s);
  expect(await store.flush()).toBeUndefined();
  expect(saved(dir).loaded).toEqual({ slot: 4, changed: true });
  await store.savePreset(0, "Work", s);
  expect(JSON.parse(readFileSync(join(dir, "presets/0.json"), "utf8")).snapshot.loaded).toBeUndefined(); // it is the state's, not a Preset's
  store = await openStore(dir, opts);
  await store.load();
  expect(store.loaded()).toEqual({ slot: 4, changed: true });
  const memory = await openStore(undefined, opts);
  expect(memory.loaded()).toEqual({ slot: null, changed: false });
  memory.setLoaded({ slot: 0, changed: false });
  expect(memory.loaded()).toEqual({ slot: 0, changed: false });
});

test("a second Service on the same port and state directory changes no file", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, RED));
  await until(() => saved(stateDir)?.keys.key[0] != null, 3000);
  const first = saved(stateDir).keys.key[0];
  c.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, GREEN));
  await until(() => saved(stateDir).keys.key[0] !== first, 3000);
  expect(pictureFiles(stateDir)).toHaveLength(2); // the replaced picture waits for the next start's tidy
  /** Starts a second Service on the same port and directory: it must fail at the port having changed no file. */
  const second = async () => {
    const before = everything(stateDir);
    await expect(startService({ transport: new FakeMasterHub({ timings: FAST }), port: h.service.port, timings: FAST, log() {}, stateDir })).rejects.toThrow();
    await Bun.sleep(50);
    expect(everything(stateDir)).toEqual(before);
  };
  await second(); // no picture removed
  await writeFile(join(stateDir, "state.json"), "not json"); // as if spoiled by hand
  await second(); // not set aside either
});

test("an unusable state file keeps every picture file until state.json.bad is removed", async () => {
  const stateDir = await tempDir();
  const named = pictureName("a"), unnamed = pictureName("b");
  const bad = storedState();
  bad.keys[0] = named;
  bad.brightness.key = 0; // its one fault
  await mkdir(join(stateDir, "images"));
  for (const f of [named, unnamed]) await writeFile(join(stateDir, "images", f), await solidPng(72, 72, RED));
  await writeFile(join(stateDir, "state.json"), JSON.stringify(bad));
  const kept = () => h.logs.filter((l) => l.startsWith("kept every picture and uploaded file"));
  h = await boot({ stateDir }); await h.joined();
  expect(pictureFiles(stateDir)).toEqual([named, unnamed]);
  expect(JSON.parse(await readFile(join(stateDir, "state.json.bad"), "utf8"))).toEqual(bad);
  expect(kept()).toEqual(["kept every picture and uploaded file: state.json was unusable"]);
  await restart(stateDir); // state.json.bad is still there
  expect(pictureFiles(stateDir)).toEqual([named, unnamed]);
  expect(kept()).toEqual(["kept every picture and uploaded file: state.json.bad is there"]);
  await rm(join(stateDir, "state.json.bad")); // a person has finished with it
  await restart(stateDir);
  expect(pictureFiles(stateDir)).toEqual([]); // nothing names them, so clean-up resumes
  expect(kept()).toEqual([]);
});

test("openStore and load change nothing on disk; tidy sets an unusable state aside and removes unnamed pictures", async () => {
  const logs: string[] = [];
  const opts = { saveDelayMs: 20, log: (l: string) => logs.push(l) };
  const unnamed = pictureName("b");
  const dirWith = async (state: string) => {
    const dir = await tempDir();
    await mkdir(join(dir, "images"));
    await writeFile(join(dir, "images", unnamed), "picture");
    await writeFile(join(dir, "state.json"), state);
    return dir;
  };

  const clean = await dirWith(JSON.stringify(storedState()));
  let before = everything(clean);
  let store = await openStore(clean, opts);
  expect(await store.load()).not.toBeNull();
  expect(everything(clean)).toEqual(before);
  await store.tidy();
  expect(pictureFiles(clean)).toEqual([]);
  expect(saved(clean)).toEqual(storedState());
  expect(logs).toEqual([]);

  const spoiled = await dirWith("not json");
  before = everything(spoiled);
  store = await openStore(spoiled, opts);
  expect(await store.load()).toBeNull();
  expect(everything(spoiled)).toEqual(before);
  expect(logs).toEqual([expect.stringMatching(/^state\.json is unusable \(not JSON\)/)]);
  await store.tidy();
  expect(existsSync(join(spoiled, "state.json"))).toBe(false);
  expect(await readFile(join(spoiled, "state.json.bad"), "utf8")).toBe("not json");
  expect(pictureFiles(spoiled)).toEqual([unnamed]); // kept, since a stored file was unusable
});

test("while a stored file was unusable at start, or a file set aside is there, no picture file is removed", async () => {
  // Each case: the file that keeps every picture, and the lines open and tidy log
  const cases: [string, string[]][] = [
    ["presets/1.json", [expect.stringContaining("presets/1.json is unusable"), "kept every picture and uploaded file: presets/1.json was unusable"]],
    ["state.json.bad", ["kept every picture and uploaded file: state.json.bad is there"]],
    ["state.json.bad.1", ["kept every picture and uploaded file: state.json.bad.1 is there"]],
    ["presets/1.json.bad", ["kept every picture and uploaded file: presets/1.json.bad is there"]],
    ["presets/4.json.bad.2", ["kept every picture and uploaded file: presets/4.json.bad.2 is there"]],
  ];
  for (const [file, lines] of cases) {
    const dir = await tempDir();
    await mkdir(join(dir, "images"));
    await mkdir(join(dir, "presets"));
    await writeFile(join(dir, "images", pictureName("b")), "picture");
    await writeFile(join(dir, file), "not json");
    const logs: string[] = [];
    const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
    expect(await store.load()).toBeNull();
    await store.tidy();
    expect(logs).toEqual(lines);
    await store.savePreset(0, "Work", snap());
    await store.clearPreset(0);
    expect([file, pictureFiles(dir)]).toEqual([file, [pictureName("b")]]);
    expect(await readFile(join(dir, file), "utf8")).toBe("not json"); // left where it is
  }
});

test("a file set aside takes the next free name, so an earlier one is never replaced", async () => {
  const dir = await tempDir();
  await mkdir(join(dir, "presets"));
  for (const [file, text] of [["state.json.bad", "first"], ["state.json", "second"], ["presets/1.json.bad", "first"], ["presets/1.json", "second"]]) await writeFile(join(dir, file), text);
  const logs: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
  expect(await store.load()).toBeNull();
  await store.tidy();
  await store.savePreset(1, "Work", snap());
  for (const [file, text] of [["state.json.bad", "first"], ["state.json.bad.1", "second"], ["presets/1.json.bad", "first"], ["presets/1.json.bad.1", "second"]]) {
    expect([file, await readFile(join(dir, file), "utf8")]).toEqual([file, text]);
  }
  expect(logs).toContain("state.json set aside as state.json.bad.1");
  expect(logs).toContain("presets/1.json set aside as presets/1.json.bad.1");
});

test("a Preset file unusable at start is set aside before a save or clear touches it", async () => {
  const dir = await tempDir();
  const named = pictureName("a");
  const bad = { name: "Old", savedAt: "2026-12-09T20:14:00Z", snapshot: { ...storedState(), keys: [named, ...Array(14).fill(null)], brightness: { key: 0, dial: 40 } } };
  await mkdir(join(dir, "images"));
  await mkdir(join(dir, "presets"));
  await writeFile(join(dir, "images", named), "picture");
  for (const slot of [1, 2]) await writeFile(join(dir, "presets", `${slot}.json`), JSON.stringify(bad));
  const logs: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
  await store.tidy();
  expect(store.presets()).toEqual(Array(PRESET_SLOTS).fill(null));

  const hub = new MasterHub();
  hub.applyLight({ type: "light", module: "base", colour: "#ff2200" });
  const info = await store.savePreset(1, "New", snap(hub));
  expect(JSON.parse(await readFile(join(dir, "presets", "1.json.bad"), "utf8"))).toEqual(bad); // the old bytes, kept
  expect(store.presets()[1]).toEqual(info);
  expect((await store.loadPreset(1))!.lights.base[0].colour).toBe("#ff2200");
  await store.savePreset(1, "Newer", snap(hub)); // from then on the slot behaves normally
  expect(existsSync(join(dir, "presets", "1.json.bad.1"))).toBe(false);

  await store.clearPreset(2);
  expect(JSON.parse(await readFile(join(dir, "presets", "2.json.bad"), "utf8"))).toEqual(bad);
  expect(existsSync(join(dir, "presets", "2.json"))).toBe(false);
  expect(store.presets()[2]).toBeNull();

  expect(pictureFiles(dir)).toEqual([named]); // the pictures the old files name are still there
  expect(logs.filter((l) => l.includes("set aside"))).toEqual(["presets/1.json set aside as presets/1.json.bad", "presets/2.json set aside as presets/2.json.bad"]);
});

test("a Preset file that is not JSON does not stop the Service", async () => {
  const stateDir = await tempDir();
  await mkdir(join(stateDir, "presets"));
  await writeFile(join(stateDir, "presets", "2.json"), "not json");
  h = await boot({ stateDir }); await h.joined();
  await h.client();
  expect(h.logs.filter((l) => l.includes("presets/2.json"))).toEqual([expect.stringMatching(/^presets\/2\.json is unusable \(not JSON\)/), "kept every picture and uploaded file: presets/2.json was unusable"]);
  expect(await readFile(join(stateDir, "presets", "2.json"), "utf8")).toBe("not json"); // left where it is
});

test("a missing picture file leaves that picture black and is logged", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff2200" });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  c.image({ type: "image", module: "key", index: 5 }, await solidPng(72, 72, GREEN));
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, BLUE));
  await until(() => saved(stateDir)?.dial.dial != null, 3000);
  await h.stop();
  const { keys: { key: [, , , missing, , wrongSize] } } = saved(stateDir);
  await rm(join(stateDir, "images", missing));
  await writeFile(join(stateDir, "images", wrongSize), await solidPng(10, 10, GREEN)); // decodes, but not to a Key's size
  h = await boot({ stateDir }); await h.joined();
  const { hello } = await h.client();
  expect(hello.modules.key.keys[3].image).toBeNull();
  expect(hello.modules.key.keys[5].image).toBeNull();
  expect(hello.modules.dial.screen.image).toMatch(/^\/image\/dial\?r=\d+$/); // the rest of the state is there
  expect(hello.modules.knob.knobs[1].light.colour).toBe("#ff2200");
  expect(h.logs.filter((l) => l.includes(missing))).toHaveLength(1);
  expect(h.logs.filter((l) => l.includes(wrongSize))).toHaveLength(1);
});

test("a directory that cannot be written logs once and the write still works", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  const failures = () => h.logs.filter((l) => l.startsWith("could not save state: "));
  await chmod(stateDir, 0o500);
  try {
    for (const colour of ["#ff0000", "#00ff00"]) {
      c.send({ type: "light", module: "knob", index: 1, colour });
      expect(await c.next((m) => m.type === "light")).toMatchObject({ colour });
      await until(() => h.fake.lights("knob")[1].colour === colour);
      await until(() => failures().length === 1);
      await Bun.sleep(60); // the save was tried after its delay
    }
    expect(failures()).toHaveLength(1); // the second failure, for the same reason, is not logged again
    expect(saved(stateDir)).toBeUndefined();
    await chmod(stateDir, 0o700);
    c.send({ type: "light", module: "knob", index: 1, colour: "#0000ff" }); // later saves are tried again
    await until(() => saved(stateDir)?.lights.knob[1].colour === "#0000ff");
    await chmod(stateDir, 0o500);
    c.send({ type: "light", module: "knob", index: 1, colour: "#ffff00" });
    await until(() => failures().length === 2); // a save succeeded in between, so this failure is logged
    await chmod(stateDir, 0o700);
    await h.stop(); // the failed save is tried again on stop
    expect(saved(stateDir).lights.knob[1].colour).toBe("#ffff00");
  } finally {
    await chmod(stateDir, 0o700);
  }
});

test("picture files nothing names are removed at start", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, RED));
  await until(() => saved(stateDir)?.keys.key[0] != null, 3000);
  const first = saved(stateDir).keys.key[0];
  c.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, GREEN));
  await until(() => saved(stateDir).keys.key[0] !== first, 3000);
  const second = saved(stateDir).keys.key[0];
  expect(pictureFiles(stateDir)).toEqual([first, second].sort()); // the replaced one is still there while running
  await restart(stateDir);
  expect(pictureFiles(stateDir)).toEqual([second]);
});

test("tidy keeps the uploaded files a stored Snapshot names and removes the rest, but none while state.json.bad is there", async () => {
  const dir = await tempDir();
  const open = async () => { const store = await openStore(dir, { saveDelayMs: 20, log() {} }); await store.load(); return store; };
  const bytes = (text: string) => new TextEncoder().encode(text);
  const picture = (id: string, place: PlaceName, file: string): Placement => ({ ...PLACED, id, applet: "picture", places: [place], settings: { picture: { file } } });
  let store = await open();
  const byPreset = await store.putFile(bytes("one")), byState = await store.putFile(bytes("two")), unnamed = await store.putFile(bytes("three"));
  expect(byPreset).toBe(new Bun.CryptoHasher("sha256").update(bytes("one")).digest("hex"));
  expect(await store.putFile(bytes("one"))).toBe(byPreset); // the same bytes are the same file
  await store.savePreset(3, "Pictures", snap(undefined, [picture("aa", "key:0", byPreset)]));
  store.save(snap(undefined, [picture("bb", "key:1", byState)]));
  await store.flush();
  await mkdir(join(dir, "files", "mine"));
  await writeFile(join(dir, "files", "notes.txt"), "mine"); // not a name the Store makes: left alone
  const every = [byPreset, byState, unnamed, "mine", "notes.txt"].sort();
  expect(uploadedFiles(dir)).toEqual(every); // nothing is removed but by tidy

  await writeFile(join(dir, "state.json.bad"), "set aside earlier");
  store = await open();
  await store.tidy();
  expect(uploadedFiles(dir)).toEqual(every); // none while it is there
  await rm(join(dir, "state.json.bad"));
  store = await open();
  expect(store.filePath(unnamed)).toBe(join(dir, "files", unnamed));
  await store.tidy();
  expect(uploadedFiles(dir)).toEqual([byPreset, byState, "mine", "notes.txt"].sort());
  expect(store.filePath(unnamed)).toBeUndefined();
  expect(await store.file(unnamed)).toBeNull();
  expect(store.filePath(byPreset)).toBe(join(dir, "files", byPreset));
  expect(await store.file(byPreset)).toEqual(bytes("one"));
  expect((await store.loadPreset(3))!.placements).toEqual([picture("aa", "key:0", byPreset)]);
  await store.clearPreset(3); // a Preset save or clear removes pictures nothing names, never files
  expect(uploadedFiles(dir)).toContain(byPreset);
  for (const name of ["../state.json", "notes.txt", byPreset.toUpperCase()]) {
    expect([name, store.filePath(name), await store.file(name)]).toEqual([name, undefined, null]);
  }
});

test("tidy keeps the uploaded files a Pinned Placement names, and removes none while pinned.json.bad is there", async () => {
  const dir = await tempDir();
  const logs: string[] = [];
  const open = async () => { const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) }); await store.load(); return store; };
  const bytes = (text: string) => new TextEncoder().encode(text);
  let store = await open();
  const byPin = await store.putFile(bytes("pinned")), unnamed = await store.putFile(bytes("nothing"));
  await store.savePinned([{ ...PLACED, id: "cc", applet: "picture", settings: { picture: { file: byPin } }, pinned: true }]);
  await writeFile(join(dir, "pinned.json.bad"), "set aside earlier");
  store = await open();
  await store.tidy();
  expect(uploadedFiles(dir)).toEqual([byPin, unnamed].sort());
  expect(logs).toEqual(["kept every picture and uploaded file: pinned.json.bad is there"]);
  await rm(join(dir, "pinned.json.bad"));
  store = await open();
  await store.tidy();
  expect(uploadedFiles(dir)).toEqual([byPin]);
});

test("pinned.json: savePinned writes it at once, a Store opened later reads it, and placementIds names every id the stored files hold", async () => {
  const dir = await tempDir();
  const open = () => openStore(dir, { saveDelayMs: 20, log() {} });
  let store = await open();
  expect(store.pinned()).toEqual([]);
  const pin: Placement = { ...PLACED, id: "cc", places: ["key:9"], pinned: true };
  await store.savePinned([pin]);
  expect(JSON.parse(await readFile(join(dir, "pinned.json"), "utf8"))).toEqual({ version: 1, placements: [pin] });
  expect(store.pinned()).toEqual([pin]);
  await store.savePreset(2, "Work", snap(undefined, [{ ...PLACED, id: "bb" }]));
  store.save(snap(undefined, [PLACED]));
  await store.flush();
  store = await open();
  expect(store.pinned()).toEqual([pin]);
  expect(store.placementIds().sort()).toEqual(["aa", "bb", "cc"]);

  // The memory store keeps them in memory.
  const memory = await openStore(undefined, { saveDelayMs: 20, log() {} });
  expect(memory.pinned()).toEqual([]);
  await memory.savePinned([pin]);
  await memory.savePreset(0, "Work", snap(undefined, [{ ...PLACED, id: "bb" }]));
  memory.save(snap(undefined, [PLACED]));
  expect(memory.pinned()).toEqual([pin]);
  expect(memory.placementIds().sort()).toEqual(["aa", "bb", "cc"]);
});

test("fresh: a store opened on a directory with neither state.json nor pinned.json, usable or not, and the memory store", async () => {
  const fresh = async (files: Record<string, string>) => {
    const dir = await tempDir();
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
    const store = await openStore(dir, { saveDelayMs: 20, log() {} });
    const was = store.fresh();
    store.save(snap()); // what happens after the open changes nothing
    await store.flush();
    expect(store.fresh()).toBe(was);
    return was;
  };
  expect(await fresh({})).toBe(true);
  expect(await fresh({ "state.json": JSON.stringify(storedState()) })).toBe(false);
  expect(await fresh({ "state.json": "not JSON" })).toBe(false);
  expect(await fresh({ "pinned.json": JSON.stringify({ version: 1, placements: [] }) })).toBe(false);
  expect(await fresh({ "pinned.json": "not JSON" })).toBe(false);
  expect((await openStore(undefined, { saveDelayMs: 20, log() {} })).fresh()).toBe(true);
});

test("Review Focus 4: a pinned.json the Service would not write reads as no pins, logged, changes nothing at open, and tidy sets it aside", async () => {
  const pin = { ...PLACED, id: "cc", pinned: true };
  const pins = (...placements: object[]) => JSON.stringify({ version: 1, placements });
  const cases: [string, string, string][] = [
    ["not JSON", "not json", "not JSON"],
    ["a truncated file", pins(pin).slice(0, 40), "not JSON"],
    ["two Placements on key:1", pins(pin, { ...pin, id: "dd" }), "placements: pinned Placement solid (dd): key:1 is held by another pinned Placement"],
    ["version 2", JSON.stringify({ version: 2, placements: [pin] }), "version is not 1"],
    ["an array", JSON.stringify([pin]), "the file is not an object"],
    ["placements that are not a list", JSON.stringify({ version: 1, placements: pin }), "placements is not a list"],
    ["a Placement not marked pinned", pins({ ...pin, pinned: false }), "placements: pinned Placement solid (cc) is not marked pinned"],
    ["an id twice", pins(pin, { ...pin, places: ["key:2"] }), "placements: pinned Placement solid (cc) repeats an id"],
    ["a Placement with no Applet", pins({ ...pin, applet: "" }), "placements[0].applet is not an Applet's id"],
    ["the id of a Placement state.json holds", pins({ ...pin, id: "aa", places: ["key:9"] }), "placements: pinned Placement solid (aa) has the id of an unpinned Placement"],
  ];
  for (const [what, text, why] of cases) {
    const dir = await tempDir();
    await writeFile(join(dir, "state.json"), JSON.stringify({ ...storedState(), placements: [PLACED] }));
    await writeFile(join(dir, "pinned.json"), text);
    const before = everything(dir);
    const logs: string[] = [];
    const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
    expect([what, store.pinned(), logs]).toEqual([what, [], [`pinned.json is unusable (${why}): starting with no Pinned Placements`]]);
    expect((await store.load())!.placements).toEqual([PLACED]); // state.json is not touched by it
    expect(everything(dir)).toEqual(before);
    await store.tidy();
    expect([what, await readFile(join(dir, "pinned.json.bad"), "utf8"), existsSync(join(dir, "pinned.json"))]).toEqual([what, text, false]);
    expect(logs.slice(1)).toEqual(["pinned.json set aside as pinned.json.bad", "kept every picture and uploaded file: pinned.json was unusable"]);
  }
  const dir = await tempDir();
  await writeFile(join(dir, "pinned.json"), pins(pin, { ...pin, id: "dd", places: ["key:2", "base"] }));
  expect((await openStore(dir, { saveDelayMs: 20, log() {} })).pinned()).toEqual([pin, { ...pin, id: "dd", places: ["key:2", "base"] }]); // the shape the cases break
});

test("Review Focus 4: the Service starts with no pins from a pinned.json that is not JSON, truncated, or holds two Placements on key:1", async () => {
  const pin = { ...PLACED, id: "cc", pinned: true };
  for (const text of ["not json", JSON.stringify({ version: 1, placements: [pin] }).slice(0, 40), JSON.stringify({ version: 1, placements: [pin, { ...pin, id: "dd" }] })]) {
    const stateDir = await tempDir();
    await writeFile(join(stateDir, "pinned.json"), text);
    h = await boot({ stateDir }); await h.joined();
    const { hello } = await h.client();
    expect(hello.placements).toEqual([]);
    expect(h.logs.filter((l) => l.startsWith("pinned.json is unusable"))).toHaveLength(1);
    expect([await readFile(join(stateDir, "pinned.json.bad"), "utf8"), existsSync(join(stateDir, "pinned.json"))]).toEqual([text, false]);
    await h.stop();
    expect(h.fake.violations).toEqual([]);
    h = undefined as unknown as Harness;
  }
});

test("the memory store keeps uploaded files in a temporary folder until it is closed, since an Applet reads one by its path", async () => {
  const store = await openStore(undefined, { saveDelayMs: 20, log() {} });
  const bytes = new TextEncoder().encode("picture");
  const sha = await store.putFile(bytes);
  const path = store.filePath(sha)!;
  expect(path.startsWith(tmpdir())).toBe(true);
  expect(new Uint8Array(readFileSync(path))).toEqual(bytes);
  expect(await store.file(sha)).toEqual(bytes);
  expect(store.filePath("0".repeat(64))).toBeUndefined();
  expect(await store.file("0".repeat(64))).toBeNull();
  await store.close(); // as the Service does at stop
  expect(existsSync(path)).toBe(false);
  expect(existsSync(dirname(path))).toBe(false);
  expect(store.filePath(sha)).toBeUndefined();
  await expect(store.putFile(bytes)).rejects.toThrow("the store is closed");
});

test("presets: save, list, load, clear, and they survive reopening", async () => {
  const dir = await tempDir();
  const logs: string[] = [];
  const open = () => openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
  let store = await open();
  expect(store.presets()).toEqual(Array(PRESET_SLOTS).fill(null));
  const hub = new MasterHub();
  hub.applyLight({ type: "light", module: "knob", index: 1, colour: "#ff2200", effect: "static" });
  hub.applyScreen({ type: "screen", module: "key", brightness: 70 });
  const red = await fit(await solidPng(72, 72, RED), 72, 72);
  hub.applyImage({ type: "image", module: "key", index: 3 }, red);
  const s = snap(hub);
  const info = await store.savePreset(2, "Work", s);
  expect(info).toEqual({ name: "Work", savedAt: expect.stringMatching(ISO_UTC) });
  expect(store.presets()).toEqual([null, null, info, null, null, null]);
  expect((await store.loadPreset(2))!.keys.key[3]).toBe(red); // a picture the Store holds comes back as the same picture
  expect(pictureFiles(dir)).toHaveLength(1);

  store = await open();
  expect(store.presets()).toEqual([null, null, info, null, null, null]);
  const back = (await store.loadPreset(2))!;
  expect(back.lights).toEqual(s.lights);
  expect(back.brightness).toEqual({ key: 70, dial: 40 });
  expect(back.keys.key.filter((k) => k !== null)).toHaveLength(1);
  expect(back.keys.key[3]!.rgb).toEqual(red.rgb); // lossless
  expect(inspectJpeg(back.keys.key[3]!.jpeg)).toMatchObject({ width: 72, height: 72 });
  expect(back.panel.key).toBeNull();
  expect(back.dial.dial).toBeNull();
  expect(await store.loadPreset(0)).toBeNull();

  await store.clearPreset(2);
  expect(store.presets()[2]).toBeNull();
  expect(await store.loadPreset(2)).toBeNull();
  expect(pictureFiles(dir)).toEqual([]); // nothing names the picture now
  expect((await open()).presets()).toEqual(Array(PRESET_SLOTS).fill(null));
  expect(logs).toEqual([]);
});

test("a preset file with the wrong shape reads as an empty slot, logged", async () => {
  const dir = await tempDir();
  await mkdir(join(dir, "presets"));
  const good = { name: "Work", savedAt: "2026-12-09T20:14:00Z", snapshot: storedState() };
  const fourteen = storedState();
  fourteen.keys.pop();
  const dark = storedState();
  dark.brightness.key = 0;
  const files = ["not json", JSON.stringify({ ...good, snapshot: fourteen }), JSON.stringify({ ...good, name: 5 }), JSON.stringify({ ...good, savedAt: "yesterday" }), JSON.stringify(good), JSON.stringify({ ...good, snapshot: dark })];
  for (const [slot, text] of files.entries()) await writeFile(join(dir, "presets", `${slot}.json`), text);
  const logs: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
  expect(store.presets()).toEqual([null, null, null, null, { name: "Work", savedAt: "2026-12-09T20:14:00Z" }, null]);
  expect(logs).toEqual([0, 1, 2, 3, 5].map((slot) => expect.stringContaining(`presets/${slot}.json`)));
  expect(await store.loadPreset(1)).toBeNull();
  expect(await store.loadPreset(4)).not.toBeNull();
});

test("savePreset refuses a name it would not read back, and keeps a name trimmed", async () => {
  const dir = await tempDir();
  const opts = { saveDelayMs: 20, log() {} };
  const s = snap();
  for (const store of [await openStore(undefined, opts), await openStore(dir, opts)]) {
    for (const name of ["", "   ", "x".repeat(41)]) await expect(store.savePreset(0, name, s)).rejects.toThrow("name must be 1 to 40 characters");
    expect(store.presets()).toEqual(Array(PRESET_SLOTS).fill(null));
    expect(await store.savePreset(0, `  ${"x".repeat(40)}  `, s)).toEqual({ name: "x".repeat(40), savedAt: expect.stringMatching(ISO_UTC) });
  }
  expect((await openStore(dir, opts)).presets()[0]!.name).toBe("x".repeat(40)); // read back as written
});

test("the memory store keeps presets and writes no file", async () => {
  const dir = await tempDir();
  const cwd = process.cwd();
  process.chdir(dir); // a path made from the missing directory would land here
  try {
    const logs: string[] = [];
    const store = await openStore(undefined, { saveDelayMs: 20, log: (l) => logs.push(l) });
    expect(await store.load()).toBeNull();
    expect(store.presets()).toEqual(Array(PRESET_SLOTS).fill(null));
    const hub = new MasterHub();
    hub.applyImage({ type: "image", module: "dial" }, await fit(await solidPng(240, 240, RED), 240, 240));
    hub.applyLight({ type: "light", module: "base", colour: "#ff2200" });
    const s = snap(hub);
    const info = await store.savePreset(5, "Evening", s);
    expect(info).toEqual({ name: "Evening", savedAt: expect.stringMatching(ISO_UTC) });
    expect(store.presets()[5]).toEqual(info);
    const back = (await store.loadPreset(5))!;
    expect(back.lights).toEqual(s.lights);
    expect(back.dial).toBe(s.dial);
    store.save(s);
    await store.flush();
    await store.clearPreset(5);
    expect(store.presets()[5]).toBeNull();
    expect(await store.loadPreset(5)).toBeNull();
    expect(await readdir(dir)).toEqual([]);
    expect(logs).toEqual([]);
  } finally {
    process.chdir(cwd);
  }
});

test("a picture state.json names that is there but cannot be used: black, and state.json is copied aside so the picture file is kept", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  await until(() => saved(stateDir)?.keys.key[3] != null, 3000);
  await h.stop();
  const name = saved(stateDir).keys.key[3];
  await writeFile(join(stateDir, "images", name), "damaged"); // or a read that failed for a passing reason
  const named = await readFile(join(stateDir, "state.json"), "utf8");

  h = await boot({ stateDir }); await h.joined();
  c = await h.client();
  expect(c.hello.modules.key.keys[3].image).toBeNull();
  expect(await readFile(join(stateDir, "state.json.bad"), "utf8")).toBe(named); // a copy: the names are kept
  expect(await readFile(join(stateDir, "state.json"), "utf8")).toBe(named); // the original stays in place and in use
  expect(h.logs.filter((l) => l.includes("state.json.bad"))).toEqual(["state.json names a picture that cannot be used: copied it to state.json.bad; every picture file is kept while that copy is there"]);

  c.send({ type: "light", module: "base", colour: "#ff0000" }); // state.json no longer names the picture
  await until(() => saved(stateDir)?.lights.base[0].colour === "#ff0000");
  expect(saved(stateDir).keys.key[3]).toBeNull();
  await restart(stateDir); await h.joined();
  expect(pictureFiles(stateDir)).toEqual([name]); // kept while state.json.bad is there
  expect(h.logs).toContain("kept every picture and uploaded file: state.json.bad is there");
});

test("a picture that is missing is no reason to copy state.json aside", async () => {
  const dir = await tempDir();
  const state = storedState();
  state.keys[0] = pictureName("a");
  await writeFile(join(dir, "state.json"), JSON.stringify(state));
  const logs: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
  expect((await store.load())!.keys.key[0]).toBeNull();
  await store.tidy();
  expect(existsSync(join(dir, "state.json.bad"))).toBe(false);
  expect(logs).toEqual([`state.json: the Key 0 image is black: images/${pictureName("a")} is missing`]);
});

test("a picture a Preset names that is there but cannot be used: black, and the Preset file is copied aside when it is loaded", async () => {
  const dir = await tempDir();
  const name = pictureName("a");
  const file = { name: "Old", savedAt: "2026-12-09T20:14:00Z", snapshot: { ...storedState(), keys: [name, ...Array(14).fill(null)] } };
  await mkdir(join(dir, "images"));
  await mkdir(join(dir, "presets"));
  await writeFile(join(dir, "images", name), "damaged");
  await writeFile(join(dir, "presets", "1.json"), JSON.stringify(file));
  const logs: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
  await store.tidy();
  expect(pictureFiles(dir)).toEqual([name]); // named by the Preset
  expect((await store.loadPreset(1))!.keys.key[0]).toBeNull();
  expect(JSON.parse(await readFile(join(dir, "presets", "1.json.bad"), "utf8"))).toEqual(file);
  expect(JSON.parse(await readFile(join(dir, "presets", "1.json"), "utf8"))).toEqual(file); // still in place and in use
  expect(logs.filter((l) => l.includes("presets/1.json.bad"))).toEqual(["presets/1.json names a picture that cannot be used: copied it to presets/1.json.bad; every picture file is kept while that copy is there"]);
  await store.loadPreset(1); // copied once
  expect(existsSync(join(dir, "presets", "1.json.bad.1"))).toBe(false);
  await store.savePreset(1, "New", snap()); // the Preset no longer names the picture
  await store.clearPreset(2);
  expect(pictureFiles(dir)).toEqual([name]);
});

test("a state.json already kept aside with the same bytes is not copied again at the next start; one that differs is", async () => {
  const dir = await tempDir();
  const state = storedState();
  state.keys[0] = pictureName("a");
  await mkdir(join(dir, "images"));
  await writeFile(join(dir, "images", pictureName("a")), "damaged");
  await writeFile(join(dir, "state.json"), JSON.stringify(state));
  const start = async () => {
    const logs: string[] = [];
    const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
    await store.load();
    await store.tidy();
    return logs.filter((l) => l.startsWith("state.json names"));
  };
  expect(await start()).toEqual(["state.json names a picture that cannot be used: copied it to state.json.bad; every picture file is kept while that copy is there"]);
  for (let i = 0; i < 2; i++) expect(await start()).toEqual(["state.json names a picture that cannot be used: already kept as state.json.bad; every picture file is kept while that copy is there"]);
  expect(readdirSync(dir).filter((f) => f.startsWith("state.json.bad"))).toEqual(["state.json.bad"]);
  state.brightness.dial = 70; // another state.json naming the same picture
  await writeFile(join(dir, "state.json"), JSON.stringify(state));
  expect(await start()).toEqual(["state.json names a picture that cannot be used: copied it to state.json.bad.1; every picture file is kept while that copy is there"]);
  expect(pictureFiles(dir)).toEqual([pictureName("a")]);
});

test("a Preset file already kept aside with the same bytes is not copied again in a later run that loads it", async () => {
  const dir = await tempDir();
  const name = pictureName("a");
  await mkdir(join(dir, "images"));
  await mkdir(join(dir, "presets"));
  await writeFile(join(dir, "images", name), "damaged");
  await writeFile(join(dir, "presets", "1.json"), JSON.stringify({ name: "Old", savedAt: "2026-12-09T20:14:00Z", snapshot: { ...storedState(), keys: [name, ...Array(14).fill(null)] } }));
  const lines: string[][] = [];
  for (let run = 0; run < 3; run++) {
    const logs: string[] = [];
    const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
    await store.tidy();
    await store.loadPreset(1);
    await store.loadPreset(1);
    lines.push(logs.filter((l) => l.startsWith("presets/1.json names")));
  }
  expect(lines).toEqual([
    ["presets/1.json names a picture that cannot be used: copied it to presets/1.json.bad; every picture file is kept while that copy is there"],
    ["presets/1.json names a picture that cannot be used: already kept as presets/1.json.bad; every picture file is kept while that copy is there"],
    ["presets/1.json names a picture that cannot be used: already kept as presets/1.json.bad; every picture file is kept while that copy is there"],
  ]);
  expect(readdirSync(join(dir, "presets")).sort()).toEqual(["1.json", "1.json.bad"]);
});

test("the sweep removes only the picture files the Store makes, and a directory in images/ does not stop it", async () => {
  const stateDir = await tempDir();
  const images = join(stateDir, "images");
  await mkdir(join(images, "originals"), { recursive: true });
  const mine = ["my-original-upload.png", "notes.txt", `${"a".repeat(64)}.png`, "originals/photo.png"];
  for (const f of mine) await writeFile(join(images, f), "mine");
  const left = [pictureName("b"), `${pictureName("c")}.tmp`]; // the Store's own names: an unnamed picture, a temporary file
  for (const f of left) await writeFile(join(images, f), "picture");
  h = await boot({ stateDir }); await h.joined();
  for (const f of mine) expect([f, existsSync(join(images, f))]).toEqual([f, true]);
  for (const f of left) expect([f, existsSync(join(images, f))]).toEqual([f, false]);
  expect(h.logs.filter((l) => l.includes("remove"))).toEqual([]);
});

test("a picture swept from disk and written again is the same picture: a Preset equal to the held state loads with no echo and no undo step", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, RED));
  await until(() => saved(stateDir)?.keys.key[0] != null, 3000);
  const red = saved(stateDir).keys.key[0];
  c.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, GREEN));
  await until(() => saved(stateDir).keys.key[0] !== red, 3000);
  c.send({ type: "preset", slot: 0, action: "save", name: "Green" }); // its sweep removes the red file: only undo names it
  await c.next((m) => m.type === "preset");
  expect(pictureFiles(stateDir)).not.toContain(red);
  c.send({ type: "undo" }); // red again, and its file written again
  await c.next((m) => m.type === "history" && m.redo === 1);
  await until(() => saved(stateDir).keys.key[0] === red, 3000);
  c.send({ type: "preset", slot: 1, action: "save", name: "Red" });
  await c.next((m) => m.type === "preset" && m.slot === 1);
  await c.collect(30);
  const { undo, redo } = (await h.client()).hello.history;
  c.send({ type: "preset", slot: 1, action: "load", id: "l" });
  expect(await c.next()).toMatchObject({ type: "history", undo, redo, id: "l" }); // no image echo before it
  expect(await c.collect(30)).toEqual([]);
});

test("a save still failing at stop is logged again at stop", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  await chmod(stateDir, 0o500);
  try {
    c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
    await until(() => h.logs.some((l) => l.startsWith("could not save state: ")));
    await h.stop();
    expect(h.logs.filter((l) => l.startsWith("could not save state"))).toEqual([
      expect.stringMatching(/^could not save state: /),
      expect.stringMatching(/^could not save state at stop: .*EACCES/),
    ]);
  } finally {
    await chmod(stateDir, 0o700);
  }
});

test("after a restart a restored picture's URL differs from every URL the earlier run gave", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  let c = await h.client();
  const urls: string[] = [];
  for (const colour of [RED, GREEN]) {
    c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, colour));
    urls.push((await c.next((m) => m.type === "image")).url);
  }
  await restart(stateDir); await h.joined();
  c = await h.client();
  const url = c.hello.modules.key.keys[3].image!;
  expect(url).toMatch(/^\/image\/key\/3\?r=\d+$/);
  expect(urls).not.toContain(url); // a tab left open across the restart cannot show a cached older picture under it
});

test("the start says which state directory it read and what it restored; with none it says nothing", async () => {
  const stateDir = await tempDir();
  const stateLines = () => h.logs.filter((l) => l.startsWith("state: "));
  h = await boot({ stateDir }); await h.joined();
  expect(stateLines()).toEqual([`state: ${stateDir}: none saved, starting from defaults`]);
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, BLUE));
  // One Placement in the state, and one Pinned in pinned.json: both are counted.
  c.send({ type: "place", applet: "solid", places: ["key:7"], id: "p1" });
  c.send({ type: "place", applet: "solid", places: ["base"], pinned: true, id: "p2" });
  await c.next((m) => m.type === "placement" && m.id === "p2", 3000);
  await until(() => saved(stateDir)?.dial.dial != null && saved(stateDir)?.placements?.length === 1, 3000);
  await restart(stateDir); await h.joined();
  expect(stateLines()).toEqual([`state: ${stateDir}: restored, 2 pictures, 2 Placements`]);
  expect(h.logs.indexOf(stateLines()[0])).toBeLessThan(h.logs.findIndex((l) => l.startsWith("joined "))); // at start, before any Module
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = await boot(); await h.joined();
  expect(h.logs.filter((l) => l.startsWith("state"))).toEqual([]);
});

test("defaultStateDir follows XDG_STATE_HOME, else ~/.local/state", () => {
  expect(defaultStateDir({ XDG_STATE_HOME: "/x/state", HOME: "/home/u" })).toBe("/x/state/masterhub");
  expect(defaultStateDir({ HOME: "/home/u" })).toBe("/home/u/.local/state/masterhub");
  expect(defaultStateDir({ XDG_STATE_HOME: "", HOME: "/home/u" })).toBe("/home/u/.local/state/masterhub"); // empty counts as unset
  expect(defaultStateDir({ XDG_STATE_HOME: "state", HOME: "/home/u" })).toBe("/home/u/.local/state/masterhub"); // a relative one is ignored
});

test("serviceFolders: the state, configuration and run folders follow XDG_STATE_HOME, XDG_CONFIG_HOME and XDG_RUNTIME_DIR; an empty or relative one counts as unset; with no runtime folder the run folders are in the state directory, never /tmp", () => {
  expect(serviceFolders({ HOME: "/home/u", XDG_STATE_HOME: "/x/state", XDG_CONFIG_HOME: "/x/config", XDG_RUNTIME_DIR: "/run/user/1000" }, 4242)).toEqual({
    stateDir: "/x/state/masterhub", configDir: "/x/config/masterhub", applets: "/x/config/masterhub/applets",
    runs: "/run/user/1000/masterhub", stage: "/run/user/1000/masterhub/run-4242",
  });
  // XDG_RUNTIME_DIR unset: the run folders go in the state directory, wherever that is.
  expect(serviceFolders({ HOME: "/home/u", XDG_STATE_HOME: "/x/state" }, 7)).toMatchObject({ runs: "/x/state/masterhub/run", stage: "/x/state/masterhub/run/run-7" });
  const unset = {
    stateDir: "/home/u/.local/state/masterhub", configDir: "/home/u/.config/masterhub", applets: "/home/u/.config/masterhub/applets",
    runs: "/home/u/.local/state/masterhub/run", stage: "/home/u/.local/state/masterhub/run/run-7",
  };
  expect(serviceFolders({ HOME: "/home/u" }, 7)).toEqual(unset);
  expect(serviceFolders({ HOME: "/home/u", XDG_STATE_HOME: "", XDG_CONFIG_HOME: "", XDG_RUNTIME_DIR: "" }, 7)).toEqual(unset); // empty
  expect(serviceFolders({ HOME: "/home/u", XDG_STATE_HOME: "s", XDG_CONFIG_HOME: "config", XDG_RUNTIME_DIR: "run/user/1000" }, 7)).toEqual(unset); // relative
});

test("unsafeFolder: a folder to load code from must be a folder, not a link, the given user's, and writable by nobody else", () => {
  const folder = (o: { link?: boolean; dir?: boolean; uid?: number; mode?: number }) => ({
    isSymbolicLink: () => o.link ?? false, isDirectory: () => o.dir ?? true, uid: o.uid ?? 1000, mode: 0o040000 | (o.mode ?? 0o700),
  });
  expect(unsafeFolder(folder({}), 1000)).toBeUndefined();
  expect(unsafeFolder(folder({ mode: 0o755 }), 1000)).toBeUndefined(); // others may read and enter, not write
  expect(unsafeFolder(folder({ link: true, dir: false }), 1000)).toBe("is a link");
  expect(unsafeFolder(folder({ dir: false }), 1000)).toBe("is not a folder");
  expect(unsafeFolder(folder({ uid: 1001 }), 1000)).toBe("belongs to uid 1001, not to this user (uid 1000)");
  expect(unsafeFolder(folder({ uid: 0 }), 1000)).toBe("belongs to uid 0, not to this user (uid 1000)");
  expect(unsafeFolder(folder({ mode: 0o777 }), 1000)).toBe("can be written by others than its owner (mode 777)");
  expect(unsafeFolder(folder({ mode: 0o770 }), 1000)).toBe("can be written by others than its owner (mode 770)");
  expect(unsafeFolder(folder({ mode: 0o702 }), 1000)).toBe("can be written by others than its owner (mode 702)");
  expect(unsafeFolder(folder({ mode: 0o1777 }), 1000)).toBe("can be written by others than its owner (mode 777)"); // as /tmp is
});

test("leftoverRuns: the run-<pid> names whose pid is not running, and this process's own pid's; nothing else", () => {
  const running = (pid: number) => pid === 100 || pid === 300;
  const names = ["run-100", "run-200", "run-300", "run-400", "run-0500", "run-", "run-x1", "run-12.bak", "Run-600", "run-700 ", " run-800", "run-9/x", "masterhub.sock", "other"];
  expect(leftoverRuns(names, 300, running).sort()).toEqual(["run-0500", "run-200", "run-300", "run-400"]);
  expect(leftoverRuns([], 300, running)).toEqual([]);
});

test("prepareRunFolders makes a missing folder for the run folders, private, its parents and all", async () => {
  const runs = join(await tempDir(), "state", "masterhub", "run");
  const lines: string[] = [];
  expect(await prepareRunFolders(runs, process.pid, (l) => lines.push(l))).toBe(true);
  expect((await stat(runs)).mode & 0o777).toBe(0o700);
  expect(await readdir(runs)).toEqual([]);
  expect(lines).toEqual([]);
});

test("prepareRunFolders removes only the leftover run-<pid> entries of that one folder; a link is unlinked and never followed", async () => {
  const top = await tempDir();
  const runs = join(top, "masterhub"), outside = join(top, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "keep"), "kept");
  await mkdir(runs, { mode: 0o755 });
  const alive = Bun.spawn(["sleep", "30"]); // a running process that is not this one
  try {
    const dead = 4194305; // past the kernel's highest pid (PID_MAX_LIMIT is 4194304): never running
    const folder = async (name: string) => { await mkdir(join(runs, name)); await writeFile(join(runs, name, "worker.js"), "x"); };
    await folder(`run-${process.pid}`); // an earlier process's with this pid
    await folder(`run-${dead}`);
    await symlink(outside, join(runs, `run-${dead}`, "node_modules")); // as a run folder links the Service's node_modules
    await symlink(outside, join(runs, `run-${dead + 1}`)); // the entry itself a link
    await writeFile(join(runs, `run-${dead + 2}`), "a file"); // the entry itself a file
    await folder(`run-${alive.pid}`);
    await folder("run-1"); // init's: running, and not ours to signal
    await folder("run-abc");
    await folder("other");
    await writeFile(join(runs, "run-5.bak"), "x");
    await mkdir(join(top, `run-${dead + 3}`)); // beside the folder, not in it
    const lines: string[] = [];
    expect(await prepareRunFolders(runs, process.pid, (l) => lines.push(l))).toBe(true);
    expect((await readdir(runs)).sort()).toEqual([`run-${alive.pid}`, "other", "run-1", "run-5.bak", "run-abc"].sort());
    expect(await readdir(outside)).toEqual(["keep"]);
    expect(await readFile(join(outside, "keep"), "utf8")).toBe("kept");
    expect(existsSync(join(top, `run-${dead + 3}`))).toBe(true);
    expect(lines.sort()).toEqual([process.pid, dead, dead + 1, dead + 2].map((n) => `applets: removed the leftover run folder ${join(runs, `run-${n}`)}`).sort());
  } finally {
    alive.kill();
  }
});

test("prepareRunFolders refuses a folder for the run folders that is a link, or that others can write in: one line, and nothing removed or written in it", async () => {
  const top = await tempDir();
  const leftover = "run-4194305"; // a pid that never runs: removed from a folder that passed
  const real = join(top, "real"), link = join(top, "masterhub");
  await mkdir(join(real, leftover), { recursive: true });
  await symlink(real, link);
  const open = join(top, "open");
  await mkdir(join(open, leftover), { recursive: true });
  await chmod(open, 0o777);
  for (const [runs, inside, problem] of [[link, real, "is a link"], [open, open, "can be written by others than its owner (mode 777)"]]) {
    const lines: string[] = [];
    expect(await prepareRunFolders(runs, process.pid, (l) => lines.push(l))).toBe(false);
    expect(lines).toEqual([`applets: ${runs} ${problem}: no run folder is made, and every Applet loads from where it lies`]);
    expect(await readdir(inside)).toEqual([leftover]);
    expect(await readdir(join(inside, leftover))).toEqual([]);
  }
});

// --- The nudge in a stored Snapshot ---

/** The defaults as a version 2 file holds them, written by hand: everything under its Module's name, and no `nudge`. */
function storedV2(): any {
  const { keys, panel, dial, ...rest } = storedState();
  return { ...rest, version: 2, keys: { key: keys }, panel: { key: panel }, dial: { dial } };
}

const ZEROS = Array(15).fill({ x: 0, y: 0 });

test("the nudge is saved with the state, as 15 pairs for every Key module, and read back; the version stays 2", async () => {
  const dir = await tempDir();
  const logs: string[] = [];
  const open = () => openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
  const hub = new MasterHub();
  hub.modules.add("key2");
  hub.applyNudge({ type: "nudge", module: "key", index: 7, x: 2, y: -1 });
  hub.applyNudge({ type: "nudge", module: "key2", index: 14, x: -5, y: 5 });
  const s = snap(hub);
  let store = await open();
  store.save(s);
  expect(await store.flush()).toBeUndefined();
  const file = saved(dir);
  expect(file.version).toBe(2);
  expect(file.nudge).toEqual({
    key: Array.from({ length: 15 }, (_, i) => (i === 7 ? [2, -1] : [0, 0])),
    key2: Array.from({ length: 15 }, (_, i) => (i === 14 ? [-5, 5] : [0, 0])),
  });
  store = await open();
  const back = (await store.load())!;
  expect(back.nudge).toEqual(s.nudge);
  expect(back.nudge.key[7]).toEqual({ x: 2, y: -1 });
  // A Preset carries it the same way.
  await store.savePreset(1, "Nudged", s);
  expect(JSON.parse(readFileSync(join(dir, "presets", "1.json"), "utf8")).snapshot.nudge).toEqual(file.nudge);
  expect((await (await open()).loadPreset(1))!.nudge).toEqual(s.nudge);
  expect(logs).toEqual([]);
});

test("a version 2 file from before the nudge reads as no nudge: 15 of 0, 0 for every Key module it holds", async () => {
  const dir = await tempDir();
  const logs: string[] = [];
  const load = async (state: unknown) => {
    await writeFile(join(dir, "state.json"), JSON.stringify(state));
    return (await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) })).load();
  };
  expect((await load(storedV2()))!.nudge).toEqual({ key: ZEROS });
  // A nudge for one Key module and none for another the file holds: the other's are 0, 0.
  const two = storedV2();
  two.keys.key2 = Array(15).fill(null);
  two.nudge = { key2: Array.from({ length: 15 }, (_, i) => [i - 7 > 5 ? 5 : i - 7 < -5 ? -5 : i - 7, 0]) };
  const back = (await load(two))!;
  expect(back.nudge.key).toEqual(ZEROS);
  expect(back.nudge.key2[0]).toEqual({ x: -5, y: 0 });
  expect(back.nudge.key2[9]).toEqual({ x: 2, y: 0 });
  // A version 1 file holds none, and reads the same.
  expect((await load(storedState()))!.nudge).toEqual({ key: ZEROS });
  expect((await load({ ...storedV2(), nudge: {} }))!.nudge).toEqual({ key: ZEROS });
  expect(logs).toEqual([]);
});

test("a nudge of the wrong shape makes the whole file unusable, and it is set aside as state.json.bad, not half-read", async () => {
  const pairs = (change: (list: unknown[]) => void) => { const list: unknown[] = Array.from({ length: 15 }, () => [0, 0]); change(list); return { key: list }; };
  const cases: [string, unknown, string][] = [
    ["14 pairs", pairs((l) => { l.pop(); }), "nudge.key is not 15 pairs"],
    ["16 pairs", pairs((l) => { l.push([0, 0]); }), "nudge.key is not 15 pairs"],
    ["a list that is not a list", { key: "none" }, "nudge.key is not 15 pairs"],
    ["a 6", pairs((l) => { l[3] = [6, 0]; }), "nudge.key[3] is not two whole numbers from -5 to 5"],
    ["a -6", pairs((l) => { l[0] = [0, -6]; }), "nudge.key[0] is not two whole numbers from -5 to 5"],
    ["a 1.5", pairs((l) => { l[3] = [1.5, 0]; }), "nudge.key[3] is not two whole numbers from -5 to 5"],
    ["one number", pairs((l) => { l[14] = [1]; }), "nudge.key[14] is not two whole numbers from -5 to 5"],
    ["three numbers", pairs((l) => { l[14] = [1, 1, 1]; }), "nudge.key[14] is not two whole numbers from -5 to 5"],
    ["a pair as an object", pairs((l) => { l[2] = { x: 1, y: 1 }; }), "nudge.key[2] is not two whole numbers from -5 to 5"],
    ["a pair of text", pairs((l) => { l[2] = ["1", "1"]; }), "nudge.key[2] is not two whole numbers from -5 to 5"],
    ["a Dial module's name", { dial: Array.from({ length: 15 }, () => [0, 0]) }, "nudge.dial is not under the name of a Key module"],
    ["a list", [], "nudge is not an object"],
    ["null", null, "nudge is not an object"],
  ];
  for (const [what, nudge, why] of cases) {
    const dir = await tempDir();
    const logs: string[] = [];
    const text = JSON.stringify({ ...storedV2(), brightness: { key: 77, dial: 40 }, nudge });
    await writeFile(join(dir, "state.json"), text);
    const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
    expect([what, await store.load()]).toEqual([what, null]); // nothing of it is read: not its brightness either
    expect([what, logs]).toEqual([what, [`state.json is unusable (${why}): starting from defaults`]]);
    await store.tidy();
    expect([what, existsSync(join(dir, "state.json"))]).toEqual([what, false]);
    expect([what, readFileSync(join(dir, "state.json.bad"), "utf8")]).toEqual([what, text]);
  }
  // A Preset file is checked the same way: the slot reads as empty.
  const dir = await tempDir();
  const logs: string[] = [];
  await mkdir(join(dir, "presets"));
  await writeFile(join(dir, "presets", "0.json"), JSON.stringify({ name: "Bad", savedAt: "2026-12-11T10:00:00Z", snapshot: { ...storedV2(), nudge: pairs((l) => { l.pop(); }) } }));
  const store = await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) });
  expect(store.presets()[0]).toBeNull();
  expect(await store.loadPreset(0)).toBeNull();
  expect(logs).toEqual(["presets/0.json is unusable (nudge.key is not 15 pairs): that Preset slot reads as empty"]);
});

test("a nudge survives a stop and start of the Service, and is where the picture shows", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  c.send({ type: "nudge", module: "key", index: 7, x: 5, y: 5 });
  await c.next((m) => m.type === "nudge");
  await until(() => saved(stateDir)?.nudge?.key[7][0] === 5);
  expect(saved(stateDir).nudge.key[7]).toEqual([5, 5]);
  await restart(stateDir);
  await h.joined();
  const { hello } = await h.client();
  expect(hello.modules.key.keys[7].nudge).toEqual({ x: 5, y: 5 });
  expect(hello.modules.key.keys.filter((k) => k.nudge.x !== 0 || k.nudge.y !== 0)).toHaveLength(1);
  expect(hello.history).toMatchObject({ undo: 0, redo: 0 });
  const shown = await decodeRgb(h.fake.images("panel").at(-1)!);
  expect(near(pixel(shown, 212, 110), RED, 24)).toBe(true);
  expect(near(pixel(shown, 204, 102), [0, 0, 0], 24)).toBe(true);
});

// --- Placements that list LED Places are kept under `ledPlacements`, where an older Service leaves the rest alone ---

const ON_KEY: Placement = { id: "aa", applet: "solid", places: ["key:0"], settings: {}, pinned: false };
const ON_LEDS: Placement = { id: "bb", applet: "ring", places: ["knob:0", "knob:0.1"], settings: { colour: "#00ff00" }, pinned: false };
const ON_DIAL: Placement = { id: "cc", applet: "solid", places: ["dial"], settings: {}, pinned: false };
const ON_BASE_LED: Placement = { id: "dd", applet: "beacon", places: ["base.3"], settings: {}, pinned: false };

test("a Snapshot's Placements with LED Places are written under ledPlacements, the rest under placements, and read back as one list in order", async () => {
  const dir = await tempDir();
  const open = () => openStore(dir, { saveDelayMs: 20, log() {} });
  let store = await open();
  const all = [ON_LEDS, ON_KEY, ON_BASE_LED, ON_DIAL];
  store.save(snap(undefined, all));
  await store.flush();
  expect(saved(dir).placements).toEqual([ON_KEY, ON_DIAL]);
  expect(saved(dir).ledPlacements).toEqual([{ ...ON_LEDS, at: 0 }, { ...ON_BASE_LED, at: 2 }]);
  store = await open();
  expect((await store.load())!.placements).toEqual(all);
  expect(store.placementIds().sort()).toEqual(["aa", "bb", "cc", "dd"]);

  store.save(snap(undefined, [ON_KEY, ON_LEDS]));
  await store.flush();
  expect(saved(dir).placements).toEqual([ON_KEY]);
  expect(saved(dir).ledPlacements).toEqual([{ ...ON_LEDS, at: 1 }]);
  expect((await (await open()).load())!.placements).toEqual([ON_KEY, ON_LEDS]);

  store.save(snap(undefined, [ON_KEY])); // with no LED Place anywhere the file is as it always was
  await store.flush();
  expect("ledPlacements" in saved(dir)).toBe(false);
});

test("a Preset and pinned.json keep Placements with LED Places the same way", async () => {
  const dir = await tempDir();
  const open = () => openStore(dir, { saveDelayMs: 20, log() {} });
  let store = await open();
  await store.savePreset(1, "Lit", snap(undefined, [ON_KEY, ON_LEDS]));
  const preset = JSON.parse(await readFile(join(dir, "presets", "1.json"), "utf8"));
  expect(preset.snapshot.placements).toEqual([ON_KEY]);
  expect(preset.snapshot.ledPlacements).toEqual([{ ...ON_LEDS, at: 1 }]);
  const pins: Placement[] = [{ ...ON_BASE_LED, pinned: true }, { ...ON_DIAL, pinned: true }];
  await store.savePinned(pins);
  expect(JSON.parse(await readFile(join(dir, "pinned.json"), "utf8"))).toEqual({ version: 1, placements: [pins[1]], ledPlacements: [{ ...pins[0], at: 0 }] });
  expect((await store.loadPreset(1))!.placements).toEqual([ON_KEY, ON_LEDS]);
  expect(store.pinned()).toEqual(pins);
  store = await open();
  expect((await store.loadPreset(1))!.placements).toEqual([ON_KEY, ON_LEDS]);
  expect(store.pinned()).toEqual(pins);
  expect(store.placementIds().sort()).toEqual(["aa", "bb", "cc", "dd"]);
});

test("a stored file from before LED Places reads as before, and a ledPlacements list that breaks a rule makes the file unusable", async () => {
  const dir = await tempDir();
  const logs: string[] = [];
  const load = async (state: unknown) => {
    await writeFile(join(dir, "state.json"), JSON.stringify(state));
    return (await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) })).load();
  };
  expect((await load({ ...storedState(), placements: [ON_KEY] }))!.placements).toEqual([ON_KEY]);
  expect((await load({ ...storedState(), placements: [ON_KEY], ledPlacements: [] }))!.placements).toEqual([ON_KEY]);
  expect((await load({ ...storedState(), ledPlacements: [{ ...ON_LEDS, at: 0 }] }))!.placements).toEqual([ON_LEDS]); // no `placements` at all
  // a position past the end, or none, puts it last: an older Service may have rewritten `placements` meanwhile
  expect((await load({ ...storedState(), placements: [ON_KEY], ledPlacements: [{ ...ON_LEDS, at: 7 }] }))!.placements).toEqual([ON_KEY, ON_LEDS]);
  expect((await load({ ...storedState(), placements: [ON_KEY], ledPlacements: [ON_LEDS] }))!.placements).toEqual([ON_KEY, ON_LEDS]);
  expect(logs).toEqual([]);
  const cases: [string, unknown][] = [
    ["not a list", {}],
    ["an entry that lists no LED Place", [{ ...ON_KEY, id: "zz", at: 0 }]],
    ["an id that placements holds too", [{ ...ON_LEDS, id: "aa", at: 1 }]],
    ["a Place that is no Place", [{ ...ON_LEDS, places: ["knob:0.3"], at: 1 }]],
    ["an LED Place another Placement holds", [{ ...ON_LEDS, at: 1 }, { ...ON_LEDS, id: "ee", places: ["knob:0.1"], at: 2 }]],
    ["a position that is no whole number", [{ ...ON_LEDS, at: 1.5 }]],
    ["a Pinned Placement", [{ ...ON_LEDS, pinned: true, at: 1 }]],
  ];
  for (const [what, ledPlacements] of cases) {
    logs.length = 0;
    expect([what, await load({ ...storedState(), placements: [ON_KEY], ledPlacements })]).toEqual([what, null]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("unusable");
  }
  // pinned.json: the same rules
  await rm(join(dir, "state.json"));
  const pinned = async (file: unknown) => {
    await writeFile(join(dir, "pinned.json"), JSON.stringify(file));
    logs.length = 0;
    return (await openStore(dir, { saveDelayMs: 20, log: (l) => logs.push(l) })).pinned();
  };
  const pin: Placement = { ...ON_DIAL, pinned: true }, ledPin: Placement = { ...ON_LEDS, pinned: true };
  expect(await pinned({ version: 1, placements: [pin] })).toEqual([pin]);
  expect(await pinned({ version: 1, placements: [pin], ledPlacements: [{ ...ledPin, at: 0 }] })).toEqual([ledPin, pin]);
  expect(logs).toEqual([]);
  expect(await pinned({ version: 1, placements: [pin], ledPlacements: [{ ...pin, id: "zz", places: ["key:1"], at: 0 }] })).toEqual([]);
  expect(logs).toHaveLength(1);
  expect(await pinned({ version: 1, placements: [pin], ledPlacements: [{ ...ledPin, id: "cc", at: 0 }] })).toEqual([]);
  expect(logs).toHaveLength(1);
});

test("the memory store keeps Placements with LED Places as any others", async () => {
  const memory = await openStore(undefined, { saveDelayMs: 20, log() {} });
  memory.save(snap(undefined, [ON_KEY, ON_LEDS]));
  expect((await memory.load())!.placements).toEqual([ON_KEY, ON_LEDS]);
  await memory.savePinned([{ ...ON_BASE_LED, pinned: true }]);
  expect(memory.pinned()).toEqual([{ ...ON_BASE_LED, pinned: true }]);
});
