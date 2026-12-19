// The built-in Applets that signal (Signal and Preset dial), run from the real built-ins folder over the WebSocket and the
// fake MasterHub. Signal's checks are small scripts in a temporary configuration folder's signals/. What they show is read from
// the Lights and pictures the fake Modules received, from `shown`, and from the state the Service saved.
import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Light } from "../src/messages";
import { keyWindow } from "../src/places";
import { boot, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

/** The built-in Applets, as the Service ships them. */
const BUILTIN = join(import.meta.dir, "../applets");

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

/** A configuration folder whose signals/ holds these scripts, each executable. */
async function configWith(scripts: Record<string, string> = {}): Promise<string> {
  const dir = await tempDir();
  await mkdir(join(dir, "signals"));
  for (const [name, text] of Object.entries(scripts)) await executable(join(dir, "signals", name), text);
  return dir;
}

async function executable(path: string, text: string): Promise<void> {
  await writeFile(path, text);
  await chmod(path, 0o755);
}

type RGB = [number, number, number];
const BLUE: RGB = [0, 0, 255], BLACK: RGB = [0, 0, 0];
const AMBER = { colour: "#ffaa00", effect: "breathing" } as const;
/** The hand-set Base Light a Service starts with. */
const HAND_SET_BASE: Light = { colour: "#ffffff", brightness: 10, effect: "static" };
/** #ffaa00 at any brightness: red, about two thirds as much green, no blue. */
const amberish = ([r, g, b]: number[]) => r > 60 && b < 40 && g > r * 0.45 && g < r * 0.85;
const centre = (index: number): [number, number] => { const w = keyWindow(index); return [w.x + Math.floor(w.width / 2), w.y + Math.floor(w.height / 2)]; };

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], o: { settings?: object; pinned?: boolean } = {}): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...o, id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

/** Sends a write with an id and returns the writer's echo of it, of type `answer`. */
async function write(c: TestClient, m: object, answer: string): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ ...m, id });
  const r = await c.next((x) => (x.type === answer || x.type === "error") && x.id === id, 3000);
  if (r.type === "error") throw new Error(`refused: ${r.message}`);
  return r;
}

/** Until the newest picture the fake received for that Screen satisfies `ok`; returns it decoded. */
async function newest(target: "panel" | "dial", ok: (img: Awaited<ReturnType<typeof decodeRgb>>) => boolean, ms = 3000) {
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

/** The Lights the fake holds for one Light Place. */
const lightOf = (place: "base" | "fader:0") => (place === "base" ? h.fake.lights("base")[0] : h.fake.lights("fader")[0]);

/** The applet-log lines a Placement has sent that are still in the inbox. */
const linesOf = (c: TestClient, p: { placement: string }) => c.inbox.filter((m: any) => m.type === "applet-log" && m.placement === p.placement).map((m: any) => m.line);

/** How many running processes have `name` in their command line. */
async function processesNamed(name: string): Promise<number> {
  const p = Bun.spawn(["pgrep", "-f", name], { stdout: "pipe", stderr: "ignore" });
  const out = await new Response(p.stdout).text();
  await p.exited;
  return out.split("\n").filter(Boolean).length;
}

/** Polls `cond` every 10 ms until it holds; throws on timeout. */
async function untilAsync(cond: () => Promise<boolean>, ms: number, what: string): Promise<void> {
  const end = performance.now() + ms;
  while (!(await cond())) {
    if (performance.now() > end) throw new Error(`not within ${ms} ms: ${what}`);
    await Bun.sleep(10);
  }
}

// --- Signal ---

test("Signal: while its check exits 0, its Lights take the colour with the Effect, `shown` says so, and its Key window and the Dial Screen pulse in the colour; once it does not, the hand-set look returns", async () => {
  const flag = join(await tempDir(), "flag");
  const config = await configWith({ ok: `#!/bin/sh\ntest -e '${flag}'\n` });
  await writeFile(flag, "");
  h = await boot({ applets: { builtin: BUILTIN }, configDir: config });
  await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 3, id: "i3" }, await solidPng(72, 72, BLUE));
  await c.next((m) => m.type === "image" && m.id === "i3");
  await newest("panel", (img) => near(pixel(img, ...centre(3)), BLUE));

  const p = await place(c, "signal", ["key:3", "fader:0", "dial", "base"], { settings: { check: "ok", every: 1 } });
  // The first run is at start, and the flag is there: on.
  expect(await c.next((m) => m.type === "shown" && m.place === "base", 3000)).toEqual({ type: "shown", place: "base", light: { ...AMBER, brightness: 10 } });
  await until(() => lightOf("base").colour === AMBER.colour && lightOf("base").effect === AMBER.effect, 2000);
  await until(() => lightOf("fader:0").colour === AMBER.colour && lightOf("fader:0").effect === AMBER.effect, 2000);
  expect(lightOf("base").brightness).toBe(10); // the hand-set brightness: Signal leaves it out
  await newest("panel", (img) => amberish(pixel(img, ...centre(3))));
  await newest("dial", (img) => amberish(pixel(img, 120, 120)));

  // The Dial Screen's brightness follows a 2 s sine between 35 % and 100 %, about 10 pictures a second.
  const from = h.fake.images("dial").length, began = performance.now();
  await Bun.sleep(2100);
  const pulse = h.fake.images("dial").slice(from);
  const reds = await Promise.all(pulse.map(async (jpeg) => pixel(await decodeRgb(jpeg), 120, 120)[0]));
  const perSecond = pulse.length / ((performance.now() - began) / 1000);
  expect(perSecond, `${pulse.length} Dial pictures`).toBeGreaterThanOrEqual(6);
  expect(perSecond, `${pulse.length} Dial pictures`).toBeLessThanOrEqual(14);
  expect(Math.min(...reds), `reds ${reds.join(" ")}`).toBeGreaterThanOrEqual(70); // never under about 35 % of 255
  expect(Math.min(...reds), `reds ${reds.join(" ")}`).toBeLessThanOrEqual(115);
  expect(Math.max(...reds), `reds ${reds.join(" ")}`).toBeGreaterThanOrEqual(230);

  // No flag: off at the next run, a second later. The hand-set look shows again everywhere.
  await rm(flag);
  expect(await c.next((m) => m.type === "shown" && m.place === "base", 3000)).toEqual({ type: "shown", place: "base", light: null });
  await until(() => lightOf("base").colour === HAND_SET_BASE.colour && lightOf("base").effect === HAND_SET_BASE.effect, 2000);
  await until(() => lightOf("fader:0").colour !== AMBER.colour, 2000);
  await newest("panel", (img) => near(pixel(img, ...centre(3)), BLUE));
  await newest("dial", (img) => near(pixel(img, 120, 120), BLACK));
  expect(linesOf(c, p)).toEqual([]); // nothing to say about a check that runs
});

test("Signal shows nothing, and says so in one line, for a check named ../../bin/sh or nope, or with no configuration folder", async () => {
  const config = await configWith();
  h = await boot({ applets: { builtin: BUILTIN }, configDir: config });
  await h.joined();
  const c = await h.client();
  const outside = await place(c, "signal", ["base"], { settings: { check: "../../bin/sh", every: 1 } });
  const missing = await place(c, "signal", ["fader:0"], { settings: { check: "nope", every: 1 } });
  await Bun.sleep(1600); // past a second run
  expect(linesOf(c, outside)).toEqual([`check "../../bin/sh" refused: a check is named by a file in signals/, in letters, digits, ".", "_" and "-" only`]);
  expect(linesOf(c, missing)).toEqual([`check "nope": there is no executable file ${join(config, "signals", "nope")}`]);
  expect(c.inbox.filter((m: any) => m.type === "shown" && m.place)).toEqual([]);
  expect(lightOf("base")).toEqual(HAND_SET_BASE);
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  h = await boot({ applets: { builtin: BUILTIN } }); // no configDir
  await h.joined();
  const d = await h.client();
  const none = await place(d, "signal", ["base"], { settings: { check: "ok", every: 1 } });
  await Bun.sleep(1600);
  expect(linesOf(d, none)).toEqual([`check "ok" cannot be found: the Service has no configuration folder`]);
  expect(d.inbox.filter((m: any) => m.type === "shown" && m.place)).toEqual([]);
});

test("no Client message makes the Service start a program outside signals/: /bin/true, ../escape, escape's own path, .., a name ending in a newline or holding a NUL, and an empty name are refused; a leading - names a file in signals/, never an option; escape never runs", async () => {
  const config = await configWith();
  const ran = join(config, "ran");
  await executable(join(config, "escape"), `#!/bin/sh\ntouch '${ran}'\n`);
  h = await boot({ applets: { builtin: BUILTIN }, configDir: config });
  await h.joined();
  const c = await h.client();
  const byName = (check: string) => `check ${JSON.stringify(check)} refused: a check is named by a file in signals/, in letters, digits, ".", "_" and "-" only`;
  const tries: [string, string, string][] = [
    ["base", "/bin/true", byName("/bin/true")], ["fader:0", "../escape", byName("../escape")], ["fader:1", join(config, "escape"), byName(join(config, "escape"))],
    ["fader:2", "..", byName("..")], ["fader:3", "escape\n", byName("escape\n")], ["fader:4", "escape\u0000", byName("escape\u0000")],
    ["knob:0", "", `no check is named: name an executable file in ${join(config, "signals")}`],
    // `timeout` is handed the file's whole path, so a name beginning with - is a file looked for in signals/, not an option.
    ["knob:1", "--version", `check "--version": there is no executable file ${join(config, "signals", "--version")}`],
    ["knob:2", "-escape", `check "-escape": there is no executable file ${join(config, "signals", "-escape")}`],
  ];
  const placed = await Promise.all(tries.map(([where, check]) => place(c, "signal", [where], { settings: { check, every: 1 } })));
  await Bun.sleep(1600);
  for (const [i, [, , line]] of tries.entries()) {
    expect(linesOf(c, placed[i])).toEqual([line]);
    expect(placed[i].state).toBe("running");
  }
  expect(c.inbox.filter((m: any) => m.type === "shown" && m.place)).toEqual([]); // /bin/true would have lit the Base
  expect(lightOf("base")).toEqual(HAND_SET_BASE);
  expect(existsSync(ran)).toBe(false);
});

test("an every over a day, or a returnAfter over a minute, is refused with bad-value, placed or changed to, and nothing runs; a day and a minute are taken", async () => {
  // setTimeout takes a delay over 2^31 - 1 ms as 1 ms: an every of 3e6 s would run the check back to back.
  const ran = join(await tempDir(), "ran");
  const config = await configWith({ mark: `#!/bin/sh\ntouch '${ran}'\n`, quiet: "#!/bin/sh\nexit 1\n" });
  h = await boot({ applets: { builtin: BUILTIN }, configDir: config });
  await h.joined();
  const c = await h.client();
  const refused = async (m: object, message: string) => {
    const id = `w${Math.random()}`;
    c.send({ ...m, id });
    expect(await c.next((x) => (x.type === "placement" || x.type === "error") && x.id === id, 3000)).toEqual({ type: "error", code: "bad-value", message, id });
  };
  await refused({ type: "place", applet: "signal", places: ["base"], settings: { check: "mark", every: 3e6 } }, "setting every must be at most 86400");
  await refused({ type: "place", applet: "signal", places: ["base"], settings: { check: "mark", every: 86401 } }, "setting every must be at most 86400");
  await refused({ type: "place", applet: "preset-dial", places: ["dial"], settings: { returnAfter: 61 } }, "setting returnAfter must be at most 60");
  const signal = await place(c, "signal", ["base"], { settings: { check: "quiet", every: 86400 } });
  const dial = await place(c, "preset-dial", ["dial"], { settings: { returnAfter: 60 } });
  await refused({ type: "placement", placement: signal.placement, settings: { check: "mark", every: 3e6 } }, "setting every must be at most 86400");
  await refused({ type: "placement", placement: dial.placement, settings: { returnAfter: 3e6 } }, "setting returnAfter must be at most 60");
  await Bun.sleep(300);
  expect((await h.client()).hello.placements).toMatchObject([
    { placement: signal.placement, settings: { check: "quiet", every: 86400 }, state: "running" },
    { placement: dial.placement, settings: { returnAfter: 60 }, state: "running" },
  ]);
  expect(existsSync(ran)).toBe(false);
  expect(c.inbox.filter((m: any) => m.type === "applet-log")).toEqual([]);
});

test("a stored Signal whose every is out of range (3e6, written by hand) starts with the default every: it runs, and its check runs once in 1.5 s, not back to back", async () => {
  const runs = join(await tempDir(), "runs");
  const config = await configWith({ count: `#!/bin/sh\necho run >> '${runs}'\nexit 1\n` });
  const stateDir = await tempDir();
  const lights = { base: [HAND_SET_BASE], fader: Array(5).fill(HAND_SET_BASE), knob: Array(3).fill({ colour: "#ffffff", brightness: 4, effect: "off" }) };
  const signal = { id: "aaaaaaaa", applet: "signal", places: ["base"], settings: { check: "count", every: 3e6 }, pinned: false };
  await writeFile(join(stateDir, "state.json"), JSON.stringify({ version: 1, lights, brightness: { key: 40, dial: 40 }, keys: Array(15).fill(null), panel: null, dial: null, placements: [signal] }));
  h = await boot({ stateDir, applets: { builtin: BUILTIN }, configDir: config });
  await h.joined();
  const c = await h.client();
  await until(() => existsSync(runs), 2000); // the first run, at its start
  await Bun.sleep(1500);
  expect((await readFile(runs, "utf8")).split("\n").filter(Boolean)).toHaveLength(1); // the next is 30 s after the first ended
  expect((await h.client()).hello.placements).toMatchObject([{ placement: "aaaaaaaa", state: "running", error: null }]);
  expect(linesOf(c, { placement: "aaaaaaaa" })).toEqual([]);
  expect(h.logs.filter((l) => / crashed|failed/.test(l))).toEqual([]);
});

test("a check that never ends is killed with its child at min(every, 10) s and counts as not 0; it runs again, the Placement runs on, and a removal kills the run in progress", async () => {
  const name = `hang-${process.pid}-${Date.now()}`;
  // Never ends, nor does the child of its own it starts, which carries this file's name too; each run adds a line to <name>.runs.
  const config = await configWith({ [name]: `#!/bin/sh\nif [ "$1" = child ]; then while :; do sleep 1; done; fi\necho run >> "$0.runs"\n"$0" child\n` });
  const runs = async () => (await readFile(join(config, "signals", `${name}.runs`), "utf8").catch(() => "")).split("\n").filter(Boolean).length;
  h = await boot({ applets: { builtin: BUILTIN }, configDir: config });
  await h.joined();
  const c = await h.client();
  const placed = performance.now();
  const p = await place(c, "signal", ["base"], { settings: { check: name, every: 1 } });
  await untilAsync(async () => (await processesNamed(name)) >= 2, 2000, "the check and its child running");

  const line = await c.next((m) => m.type === "applet-log" && m.placement === p.placement, 3000);
  expect(line.line).toBe(`check "${name}" did not end within 1 s: killed`);
  const at = performance.now() - placed;
  expect(at).toBeGreaterThan(900);
  expect(at).toBeLessThan(2000);
  await untilAsync(async () => (await processesNamed(name)) === 0, 300, "no process of that name left");

  // A second later it runs again; the Placement runs on throughout.
  await untilAsync(async () => (await runs()) === 2, 3000, "a second run");
  expect((await h.client()).hello.placements).toMatchObject([{ placement: p.placement, state: "running", error: null }]);
  expect(h.logs.filter((l) => / crashed|failed/.test(l))).toEqual([]);
  await untilAsync(async () => (await processesNamed(name)) >= 2, 1000, "the second run and its child running");
  await write(c, { type: "placement", placement: p.placement, remove: true }, "placement");
  await untilAsync(async () => (await processesNamed(name)) === 0, 500, "no process of that name left after the removal");
  expect(c.inbox.filter((m: any) => m.type === "shown" && m.place === "base")).toEqual([]);
  expect(linesOf(c, p)).toEqual([]);
});

// --- Preset dial ---

/** A Dial input report. */
const DIAL = { clockwise: "01 44 03 00 03 01 00", counter: "01 44 03 00 03 01 01", down: "01 44 03 00 04 01 01", up: "01 44 03 00 04 01 00" };
function click(n: number, report = DIAL.clockwise): void { for (let i = 0; i < n; i++) h.fake.input("dial", report); }
function press(): void { h.fake.input("dial", DIAL.down); h.fake.input("dial", DIAL.up); }

const RED = "#ff0000", GREEN = "#00ff00";

/**
 * A Service with a state directory (and a pinned.json, so no first-start Drift takes the Dial) that holds Preset 0 "Work"
 * (the Base red) and Preset 2 "Play" (the Base green), slot 1 empty, and a Pinned Preset dial on the Dial.
 */
async function withPresets(settings?: object): Promise<{ c: TestClient; p: any; loaded: () => { slot: number | null; changed: boolean } | undefined }> {
  const stateDir = await tempDir();
  await writeFile(join(stateDir, "pinned.json"), JSON.stringify({ version: 1, placements: [] }));
  h = await boot({ stateDir, applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  await write(c, { type: "light", module: "base", colour: RED }, "light");
  await write(c, { type: "preset", slot: 0, action: "save", name: "Work" }, "preset");
  await write(c, { type: "light", module: "base", colour: GREEN }, "light");
  await write(c, { type: "preset", slot: 2, action: "save", name: "Play" }, "preset");
  const p = await place(c, "preset-dial", ["dial"], { settings, pinned: true });
  await newest("dial", (img) => [...img.data].some((v) => v > 128)); // it has drawn
  const loaded = () => { try { return JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8")).loaded; } catch { return undefined; } };
  return { c, p, loaded };
}

/** Until the fake has a Dial picture newer than the `count`th that differs from `before`. */
const dialChangedFrom = (count: number, before: Uint8Array | undefined) =>
  until(() => h.fake.images("dial").length > count && Buffer.compare(h.fake.images("dial").at(-1)!, before ?? new Uint8Array()) !== 0, 2000);

test("Preset dial shows the Preset last loaded: its picture changes when a Client loads Preset 0, and again once something changes since", async () => {
  const { c } = await withPresets(); // "Play", saved last
  await h.quiet(100);
  let count = h.fake.images("dial").length, before = h.fake.images("dial").at(-1);
  await write(c, { type: "preset", slot: 0, action: "load" }, "history");
  await dialChangedFrom(count, before); // "Work"
  await until(() => lightOf("base").colour === RED);
  await h.quiet(100);
  count = h.fake.images("dial").length; before = h.fake.images("dial").at(-1);
  await write(c, { type: "light", module: "base", colour: "#0000ff" }, "light");
  await dialChangedFrom(count, before); // "Work" with the dot beneath it
});

test("Preset dial: a Click then a press loads the next filled slot; three Clicks never rest on the empty slot 1; a Click back wraps round", async () => {
  const { c, p, loaded } = await withPresets();
  await write(c, { type: "preset", slot: 0, action: "load" }, "history");
  await until(() => lightOf("base").colour === RED);
  click(1); press(); // 0 -> 2
  await until(() => lightOf("base").colour === GREEN);
  await until(() => loaded()?.slot === 2 && loaded()?.changed === false);
  click(3); press(); // 2 -> 0 -> 2 -> 0
  await until(() => lightOf("base").colour === RED);
  await until(() => loaded()?.slot === 0 && loaded()?.changed === false);
  click(1, DIAL.counter); press(); // 0 -> back round to 2
  await until(() => lightOf("base").colour === GREEN);
  await until(() => loaded()?.slot === 2);
  const rest = await c.collect(100);
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === p.placement)).toEqual([]); // no load was refused
});

test("Preset dial: a press with nothing turned to, at rest or once returnAfter (0.1 here) has taken a Click back, loads nothing and a change since the load stays; a turn that stops on the current Preset, then a press, loads it again", async () => {
  const { c, p, loaded } = await withPresets({ returnAfter: 0.1 });
  await write(c, { type: "preset", slot: 0, action: "load" }, "history");
  await until(() => lightOf("base").colour === RED);
  await write(c, { type: "light", module: "base", colour: "#0000ff" }, "light"); // changed since Preset 0
  await until(() => lightOf("base").colour === "#0000ff" && loaded()?.changed === true);
  await c.collect(50); // the write's own echoes, its history among them
  press(); // at rest
  click(1); // shows Play
  await Bun.sleep(300); // back to Work, the current one
  press();
  await Bun.sleep(300);
  expect(lightOf("base").colour).toBe("#0000ff"); // neither Play's green nor Work's red: the change since the load is still there
  expect(loaded()).toEqual({ slot: 0, changed: true });
  expect(c.inbox.filter((m: any) => m.type === "history")).toEqual([]); // no load
  // On purpose: two Clicks (Play, then Work again) and a press go back to the current Preset.
  click(2); press();
  await until(() => lightOf("base").colour === RED);
  await until(() => loaded()?.slot === 0 && loaded()?.changed === false);
  expect(linesOf(c, p)).toEqual([]);
});

test("Preset dial draws a Preset name holding control characters, leaving them out, and logs nothing", async () => {
  const { c, p } = await withPresets(); // "Play", saved last
  await h.quiet(100);
  const count = h.fake.images("dial").length, before = h.fake.images("dial").at(-1);
  await write(c, { type: "preset", slot: 1, action: "save", name: "Late\u0001\u0008\u000b\u000c\u000e\u001f\u0000 shift" }, "preset");
  await dialChangedFrom(count, before); // the slot just saved is the current one: its name is drawn
  const rest = await c.collect(200);
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === p.placement)).toEqual([]);
});

test("Preset dial with no Preset saved shows No Preset, and a turn or a press does nothing", async () => {
  const stateDir = await tempDir();
  await writeFile(join(stateDir, "pinned.json"), JSON.stringify({ version: 1, placements: [] }));
  h = await boot({ stateDir, applets: { builtin: BUILTIN } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "preset-dial", ["dial"]);
  await newest("dial", (img) => [...img.data].some((v) => v > 128));
  await h.quiet(100);
  c.inbox.splice(0); // the place's own echoes, its history among them
  const count = h.fake.images("dial").length;
  click(2); press(); click(1, DIAL.counter);
  const rest = await c.collect(200);
  expect(h.fake.images("dial").length).toBe(count); // nothing to show
  expect(rest.filter((m) => m.type === "applet-log" || (m.type === "placement" && m.placement === p.placement))).toEqual([]);
  expect(rest.filter((m) => m.type === "history")).toEqual([]); // nothing loaded
});
