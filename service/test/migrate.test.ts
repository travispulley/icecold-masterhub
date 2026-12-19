// Saved state from before a Module had a name (version 1) read by this Service: nothing is lost, each file is copied beside
// itself (`*.v1`) before it is first written over, and what the copies name is kept. The fixture in fixtures/state-v1 was
// written by the Service as it was at commit a830f62 (see its make.ts), which also wrote down what it held on those files:
// its hello, and the SHA-256 of every picture it served (expected.json).
import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, until, type Harness, type TestClient } from "./harness";
import type { Hello } from "../src/messages";
import { openStore } from "../src/store";

const FIXTURE = join(import.meta.dir, "fixtures/state-v1");
const BUILTINS = join(import.meta.dir, "../applets");
const expected = JSON.parse(readFileSync(join(FIXTURE, "expected.json"), "utf8"));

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

/** A copy of the fixture's state folder, as the older Service left it, for one test to start on. */
async function stateFolder(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-v1-"));
  dirs.push(d);
  for (const part of ["state.json", "pinned.json", "presets", "images", "files"]) await cp(join(FIXTURE, part), join(d, part), { recursive: true });
  return d;
}

const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const sha = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");
const FIVE = ["base", "key", "fader", "knob", "dial"] as const;

/** A hello's five first Modules as the older Service said them: without what an entry has gained since, each picture URL without its `?r=`. */
function asBefore(modules: Hello["modules"]): unknown {
  return JSON.parse(JSON.stringify(Object.fromEntries(FIVE.map((name) => {
    // A Module with Lighting's entry has gained its firmware and its LEDs.
    const { kind: _kind, hub: _hub, pad: _pad, cells: _cells, turn: _turn, serial: _serial, firmware: _firmware, leds: _leds, ...rest } = modules[name] as Hello["modules"][typeof name] & { firmware?: unknown; leds?: unknown };
    if (name !== "key") return [name, rest];
    // A Key module's entry has gained the canvas's size, its void and its probe, its table of Key windows, and each Key its window and its nudge.
    const { screen: { width: _width, height: _height, probe: _probe, void: _void, ...screen }, keys, windows: _windows, ...others } = rest as Hello["modules"]["key"];
    return [name, { ...others, screen, keys: keys.map(({ window: _window, nudge: _nudge, ...key }) => key) }];
  })), (_k, v) => (typeof v === "string" && v.startsWith("/image/") ? v.split("?")[0] : v)));
}

/** The SHA-256 of every picture a hello names, by its URL without the `?r=`. */
async function pictures(c: TestClient): Promise<Record<string, string>> {
  const m = c.hello.modules, out: Record<string, string> = {};
  for (const url of [m.key.screen.panel, m.dial.screen.image, ...m.key.keys.map((k) => k.image)]) {
    if (url !== null) out[url.split("?")[0]] = sha(new Uint8Array(await (await h.http(url)).arrayBuffer()));
  }
  return out;
}

const placements = (hello: Hello) => hello.placements.map(({ placement, applet, places, settings, pinned }) => ({ placement, applet, places, settings, pinned }));

test("a version 1 state folder starts with everything it held: every Light, brightness, picture, Placement, Pin and Preset, and nothing on disk changes until something is changed", async () => {
  const stateDir = await stateFolder();
  const before = Object.fromEntries(["state.json", "pinned.json", "presets/2.json"].map((f) => [f, text(stateDir, f)]));
  h = await boot({ stateDir, applets: { builtin: BUILTINS } });
  await h.joined();
  const c = await h.client();
  expect(asBefore(c.hello.modules)).toEqual(expected.state.modules);
  // A version 1 file holds no nudge: every Key's is 0, 0.
  expect(c.hello.modules.key.keys.map((k) => k.nudge)).toEqual(Array(15).fill({ x: 0, y: 0 }));
  expect(await pictures(c)).toEqual(expected.state.pictures);
  expect(placements(c.hello)).toEqual(expected.state.placements);
  expect(c.hello.presets).toEqual(expected.state.presets);
  expect(c.hello.placements.every((p) => p.state === "running")).toBe(true);
  expect(h.logs).toContain(`state: ${stateDir}: restored, 3 pictures, 5 Placements`);
  expect(h.logs.filter((l) => l.includes("unusable") || l.includes("set aside") || l.includes("is black"))).toEqual([]);
  // The uploaded file a Placement's picture setting names is served still.
  const file = (expected.state.placements as { settings: Record<string, { file?: string }> }[]).flatMap((p) => Object.values(p.settings)).find((v) => v.file)!.file!;
  expect((await h.http(`/file/${file}`)).status).toBe(200);

  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = undefined as unknown as Harness;
  // Read, shown and stopped, with nothing changed: every file is as the older Service left it, and no copy was needed.
  for (const [f, was] of Object.entries(before)) expect(text(stateDir, f)).toBe(was);
  expect(readdirSync(stateDir).sort()).toEqual(["files", "images", "modules.json", "pinned.json", "presets", "state.json"]);
  expect(readdirSync(join(stateDir, "images")).sort()).toEqual(readdirSync(join(FIXTURE, "images")).sort());
});

test("the first change writes state.json as version 2 and keeps the version 1 file beside it, once; a restart reads it back the same", async () => {
  const stateDir = await stateFolder();
  const v1 = text(stateDir, "state.json");
  h = await boot({ stateDir, applets: { builtin: BUILTINS } });
  await h.joined();
  let c = await h.client();
  c.send({ type: "light", module: "base", brightness: 34 });
  await until(() => existsSync(join(stateDir, "state.json.v1")), 3000);
  expect(text(stateDir, "state.json.v1")).toBe(v1); // byte for byte
  expect(h.logs).toContain("state.json is from before Module names: kept as it was in state.json.v1");
  await until(() => JSON.parse(text(stateDir, "state.json")).version === 2, 3000);
  const v2 = JSON.parse(text(stateDir, "state.json")), was = JSON.parse(v1);
  // The same content, keyed by Module name.
  expect(v2.lights).toEqual({ ...was.lights, base: [{ ...was.lights.base[0], brightness: 34 }] });
  expect(v2.brightness).toEqual(was.brightness);
  expect(v2.keys).toEqual({ key: was.keys });
  expect(v2.panel).toEqual({ key: was.panel });
  expect(v2.dial).toEqual({ dial: was.dial });
  expect(v2.placements).toEqual(was.placements);
  expect(v2.loaded).toEqual({ ...was.loaded, changed: true });

  // A later write leaves the copy alone, and logs nothing more of it.
  c.send({ type: "light", module: "base", brightness: 35 });
  await until(() => JSON.parse(text(stateDir, "state.json")).lights.base[0].brightness === 35, 3000);
  expect(text(stateDir, "state.json.v1")).toBe(v1);
  expect(h.logs.filter((l) => l.includes("state.json.v1"))).toHaveLength(1);

  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = await boot({ stateDir, applets: { builtin: BUILTINS } });
  await h.joined();
  c = await h.client();
  const now = { ...expected.state.modules, base: { ...expected.state.modules.base, light: { ...expected.state.modules.base.light, brightness: 35 } } };
  expect(asBefore(c.hello.modules)).toEqual(now);
  expect(await pictures(c)).toEqual(expected.state.pictures);
  expect(placements(c.hello)).toEqual(expected.state.placements);
  expect(text(stateDir, "state.json.v1")).toBe(v1);
  // The picture only the Preset and the version 1 copy name is kept through the start's clean-up.
  expect(readdirSync(join(stateDir, "images")).sort()).toEqual(readdirSync(join(FIXTURE, "images")).sort());
});

test("a version 1 Preset loads as it was saved; saving over it keeps the version 1 file beside it, and what that copy names is never swept", async () => {
  const stateDir = await stateFolder();
  const v1 = text(stateDir, "presets/2.json");
  h = await boot({ stateDir, applets: { builtin: BUILTINS } });
  await h.joined();
  let c = await h.client();
  c.send({ type: "preset", slot: 2, action: "load" });
  await c.next((m) => m.type === "history", 5000);
  c = await h.client();
  expect(asBefore(c.hello.modules)).toEqual(expected.preset2.modules);
  expect(await pictures(c)).toEqual(expected.preset2.pictures);
  expect(placements(c.hello)).toEqual(expected.preset2.placements);
  expect(text(stateDir, "presets/2.json")).toBe(v1); // a load writes no Preset file
  expect(existsSync(join(stateDir, "presets/2.json.v1"))).toBe(false);

  // Everything the Preset's pictures were is cleared, and the slot saved again: only the version 1 copy names them now.
  for (const header of [{ module: "key", index: 3 }, { module: "key", index: 14 }, { module: "key", panel: true }, { module: "dial" }]) c.image({ type: "image", ...header }, new Uint8Array());
  c.send({ type: "preset", slot: 2, action: "save" });
  expect(await c.next((m) => m.type === "preset", 5000)).toMatchObject({ slot: 2, name: "Before many" });
  expect(text(stateDir, "presets/2.json.v1")).toBe(v1);
  expect(JSON.parse(text(stateDir, "presets/2.json")).snapshot).toMatchObject({ version: 2, keys: { key: Array(15).fill(null) }, panel: { key: null }, dial: { dial: null } });
  expect(h.logs).toContain("presets/2.json is from before Module names: kept as it was in presets/2.json.v1");
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  // The next start sweeps what nothing names: the state's and the copies' pictures all stay.
  h = await boot({ stateDir, applets: { builtin: BUILTINS } });
  await h.joined();
  expect(text(stateDir, "presets/2.json.v1")).toBe(v1);
  expect(text(stateDir, "state.json.v1")).toBe(text(FIXTURE, "state.json"));
  expect(readdirSync(join(stateDir, "images")).sort()).toEqual(readdirSync(join(FIXTURE, "images")).sort());
  expect(readdirSync(join(stateDir, "files")).sort()).toEqual(readdirSync(join(FIXTURE, "files")).sort());

  // Going back: the copies put back are what the older Service wrote, and they read as they did.
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = undefined as unknown as Harness;
  await cp(join(stateDir, "state.json.v1"), join(stateDir, "state.json"));
  await cp(join(stateDir, "presets/2.json.v1"), join(stateDir, "presets/2.json"));
  const logs: string[] = [];
  const store = await openStore(stateDir, { saveDelayMs: 0, log: (l) => logs.push(l) });
  const state = (await store.load())!, preset = (await store.loadPreset(2))!;
  expect(logs).toEqual([]); // every picture they name is there
  expect(state.keys.key[3]).not.toBeNull();
  expect([preset.keys.key[3], preset.keys.key[14], preset.panel.key, preset.dial.dial].every((p) => p !== null)).toBe(true);
});

test("a .v1 copy already there is the older one, and is never written over", async () => {
  const stateDir = await stateFolder();
  await Bun.write(join(stateDir, "state.json.v1"), text(stateDir, "state.json").replace('"brightness": 33', '"brightness": 32'));
  const kept = text(stateDir, "state.json.v1");
  h = await boot({ stateDir, applets: { builtin: BUILTINS } });
  await h.joined();
  (await h.client()).send({ type: "light", module: "base", brightness: 34 });
  await until(() => JSON.parse(text(stateDir, "state.json")).version === 2, 3000);
  expect(text(stateDir, "state.json.v1")).toBe(kept);
});

test("a version 2 state holds every Module by name: the look of a second Key module and a second Fader module comes back after a restart", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "mh-v2-"));
  dirs.push(stateDir);
  const fake = { modules: [...FIVE, "key", "fader"] as ("base" | "key" | "fader" | "knob" | "dial")[] };
  h = await boot({ stateDir, fake });
  await h.joined(7);
  let c = await h.client();
  c.send({ type: "screen", module: "key2", brightness: 66 });
  c.send({ type: "light", module: "fader2", index: 4, colour: "#123456", brightness: 77, effect: "wave" });
  c.image({ type: "image", module: "key2", index: 9 }, readFileSync(join(FIXTURE, "images", readdirSync(join(FIXTURE, "images")).find((f) => f.endsWith("72x72.png"))!)));
  await c.next((m) => m.type === "image", 5000);
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  const saved = JSON.parse(text(stateDir, "state.json"));
  expect(saved.version).toBe(2);
  expect(Object.keys(saved.lights)).toEqual(["base", "fader", "fader2", "knob"]);
  expect(Object.keys(saved.brightness)).toEqual(["key", "key2", "dial"]);
  expect(Object.keys(saved.keys)).toEqual(["key", "key2"]);
  expect(saved.keys.key2[9]).toMatch(/-72x72\.png$/);
  expect(saved.lights.fader2[4]).toEqual({ colour: "#123456", brightness: 77, effect: "wave" });

  h = await boot({ stateDir, fake });
  await h.joined(7);
  c = await h.client();
  expect(c.hello.modules.key2).toMatchObject({ present: true, screen: { brightness: 66 } });
  expect(c.hello.modules.fader2).toMatchObject({ faders: [{}, {}, {}, {}, { light: { colour: "#123456", brightness: 77, effect: "wave" } }] });
  expect((await h.http("/image/key2/9")).status).toBe(200);
  expect(h.fake.brightness("FAKE-key-2")).toBe(66);
  expect(h.fake.brightness("FAKE-key")).toBe(40);
  expect(h.fake.lights("FAKE-fader-2")[4]).toEqual({ colour: "#123456", brightness: 77, effect: "wave" });
  expect(h.logs).toContain(`state: ${stateDir}: restored, 1 picture, 0 Placements`);
});

test("a version 2 state written by hand that names a Module under one part only (a picture, and no brightness) keeps that Module and its pictures through the next save", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "mh-v2-"));
  dirs.push(stateDir);
  const [key, panel, dial] = ["72x72", "480x272", "240x240"].map((size) => readdirSync(join(FIXTURE, "images")).find((f) => f.endsWith(`-${size}.png`))!);
  await mkdir(join(stateDir, "images"));
  for (const f of [key, panel, dial]) await cp(join(FIXTURE, "images", f), join(stateDir, "images", f));
  const keys = [null, null, key, ...Array(12).fill(null)];
  const light = { colour: "#ffffff", brightness: 10, effect: "static" };
  // `key2` is named only under `keys`, `key3` only under `panel`, `dial2` only under `dial`, and `knob2` only under `lights`.
  await writeFile(join(stateDir, "state.json"), JSON.stringify({
    version: 2, lights: { base: [light], knob2: [light, light, light] }, brightness: { key: 40 },
    keys: { key2: keys }, panel: { key3: panel }, dial: { dial2: dial }, placements: [],
  }));
  h = await boot({ stateDir });
  await h.joined();
  const c = await h.client();
  expect(h.logs).toContain(`state: ${stateDir}: restored, 3 pictures, 0 Placements`);
  expect(Object.keys(c.hello.modules)).toEqual(["base", "key", "key2", "key3", "fader", "knob", "knob2", "dial", "dial2", "roller"]);
  const m = c.hello.modules as Hello["modules"] & { key2: Hello["modules"]["key"]; key3: Hello["modules"]["key"]; dial2: Hello["modules"]["dial"] };
  expect(m.key2.keys.map((k) => k.image?.split("?")[0] ?? null)).toEqual(keys.map((k, i) => k && `/image/key2/${i}`));
  expect(m.key3.screen.panel).toStartWith("/image/key3/panel?r=");
  expect(m.dial2.screen.image).toStartWith("/image/dial2?r=");
  expect((await h.http("/image/key2/2")).status).toBe(200);
  // The next save holds them still, each Module now under every part its kind has.
  c.send({ type: "light", module: "base", colour: "#123456" });
  await until(() => JSON.parse(text(stateDir, "state.json")).lights.base[0].colour === "#123456", 3000);
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  const now = JSON.parse(text(stateDir, "state.json"));
  expect(now.keys.key2).toEqual(keys);
  expect(now.panel.key3).toBe(panel);
  expect(now.dial.dial2).toBe(dial);
  expect([now.brightness.key2, now.brightness.key3, now.brightness.dial2]).toEqual([40, 40, 40]);
  expect(readdirSync(join(stateDir, "images")).sort()).toEqual([key, panel, dial].sort());
  // And a restart shows them.
  h = await boot({ stateDir });
  await h.joined();
  expect((await h.http("/image/key2/2")).status).toBe(200);
  expect((await h.http("/image/key3/panel")).status).toBe(200);
  expect((await h.http("/image/dial2")).status).toBe(200);
});

test("a version 1 state and a version 1 Preset hold no nudge: each reads as 0, 0, and loading the Preset puts a nudge set since back to 0, 0", async () => {
  const stateDir = await stateFolder();
  h = await boot({ stateDir, applets: { builtin: BUILTINS } });
  await h.joined();
  const c = await h.client();
  expect(c.hello.modules.key.keys.map((k) => k.nudge)).toEqual(Array(15).fill({ x: 0, y: 0 }));
  c.send({ type: "nudge", module: "key", index: 4, x: -2, y: 3 });
  await c.next((m) => m.type === "nudge");
  await until(() => JSON.parse(text(stateDir, "state.json")).nudge?.key[4][1] === 3, 3000);
  expect(JSON.parse(text(stateDir, "state.json"))).toMatchObject({ version: 2 });
  c.inbox.splice(0);
  c.send({ type: "preset", slot: 2, action: "load" });
  expect(await c.next((m) => m.type === "nudge", 5000)).toEqual({ type: "nudge", module: "key", index: 4, x: 0, y: 0 });
  await c.next((m) => m.type === "history", 5000);
  expect((await h.client()).hello.modules.key.keys[4].nudge).toEqual({ x: 0, y: 0 });
});
