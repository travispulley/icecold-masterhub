// The Applet host on its own: real Workers running fixture Applets, a real Shown layer, and a recording stand-in for the
// Output queue beneath it. No Service and no fake MasterHub: what an Applet shows is read from the Shown layer and from what
// reached the stand-in. Applets beyond the three fixtures are written into temporary folders outside the repo.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppletHost, type AppletHost, type HostDeps } from "../src/applets/host";
import type { Placement, SettingValue } from "../src/arrangement";
import { monotonicMs } from "../src/clock";
import { DEFAULTS, PRESET_SLOTS } from "../src/constants";
import { MasterHub } from "../src/masterhub";
import type { Kind } from "../src/messages";
import { keyWindow, type PlaceName } from "../src/places";
import { createShown, type Shown } from "../src/shown";
import { FAST, recordingOutput, until, type RecordingOutput } from "./harness";
import { decodeRgb, near, pixel } from "./jpeg-shape";

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0], GREEN: RGB = [0, 255, 0], BLUE: RGB = [0, 0, 255], BLACK: RGB = [0, 0, 0];
const FIXTURES = join(import.meta.dir, "fixtures/applets");
type Told = Parameters<HostDeps["tell"]>[0];

// Applets of Travis's own, in folders outside the repo: `own` for the cases below, `other` for how a folder is read.
let own: string, other: string;
const write = (dir: string, file: string, text: string) => { mkdirSync(join(dir, file, ".."), { recursive: true }); writeFileSync(join(dir, file), text); };
beforeAll(() => {
  own = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  write(own, "hello.ts", `import { defineApplet, draw } from "masterhub";
export default defineApplet({
  name: "Hello", places: { keys: { min: 1, max: 1 } },
  start(ctx) { ctx.keys[0].show(draw.solid("#0000ff", 72, 72)); ctx.log("hello"); },
});
`);
  write(own, "throws.ts", `import { defineApplet, draw } from "masterhub";
export default defineApplet({
  name: "Throws", places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    ctx.keys[0].show(draw.solid("#0000ff", 72, 72));
    ctx.keys[0].on("down", () => { throw new Error("it broke"); });
  },
});
`);
  write(own, "badlight.ts", `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Bad Light", places: { base: true },
  start(ctx) {
    const timer = setInterval(() => {
      postMessage({ type: "light", place: "base", light: { colour: "red" } });
      postMessage({ type: "light", place: "fader:0", light: { colour: "#00ff00" } });
    }, 1);
    ctx.onStop(() => clearInterval(timer));
  },
});
`);
  write(own, "exits.ts", `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Exits", places: { keys: { min: 1, max: 1 } },
  start(ctx) { ctx.keys[0].on("down", () => process.exit(3)); ctx.log("started"); },
});
`);
  write(own, "rejects.ts", `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Rejects", places: { keys: { min: 1, max: 1 } },
  start(ctx) { ctx.keys[0].on("down", () => { void Promise.reject(new Error("nobody caught this")); }); ctx.log("started"); },
});
`);
  // A press logs the ticks so far: how many, whether their clock never went back, the most it differed from ctx.clock, the last.
  write(own, "ticker.ts", `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Ticker", places: { keys: { min: 1, max: 15 } },
  settings: { busyMs: { type: "number", label: "Busy for (ms)", min: 0, default: 0 } },
  start(ctx) {
    const seen: number[] = [];
    let skew = 0;
    ctx.frames(async (now) => {
      seen.push(now);
      skew = Math.max(skew, Math.abs(ctx.clock.now() - now));
      if (ctx.settings.busyMs > 0) await Bun.sleep(ctx.settings.busyMs);
    });
    ctx.keys[0].on("down", () => ctx.log(\`\${seen.length} \${seen.every((t, i) => i === 0 || t >= seen[i - 1])} \${skew} \${seen.at(-1) ?? -1}\`));
  },
});
`);

  // When it is told to stop: a message that is not { type, ... }, and a Light, both past the API.
  write(own, "junk.ts", `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Junk", places: { keys: { min: 1, max: 1 } },
  start(ctx) { ctx.onStop(() => { postMessage(5); postMessage({ type: "light", place: "base", light: null }); }); ctx.log("started"); },
});
`);
  write(own, "chatty.ts", `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Chatty", places: { keys: { min: 1, max: 1 } },
  start(ctx) { for (let i = 1; i <= 25; i++) ctx.log(\`line \${i}\`); },
});
`);

  other = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  const applet = (name: string, line: string) => `import { defineApplet } from "masterhub";
export default defineApplet({ name: "${name}", places: { keys: { min: 1, max: 1 } }, start(ctx) { ctx.log("${line}"); } });
`;
  write(other, "solid.ts", applet("My solid", "own solid"));
  write(other, "in-a-folder/index.ts", applet("In a folder", "folder"));
  write(other, "in-a-folder.ts", applet("Same name", "same"));
  write(other, "_helper.ts", `throw new Error("a helper is never read as an Applet");\n`);
  write(other, "Bad_Name.ts", applet("Bad name", "bad"));
  write(other, "broken.ts", `throw new Error("broken at the top");\n`);
  write(other, "nodefault.ts", `export const x = 1;\n`);
  write(other, "masterhub.d.ts", `declare module "masterhub" {}\n`);
  write(other, "README.md", "Not an Applet.\n");
});
afterAll(() => { for (const d of [own, other]) rmSync(d, { recursive: true, force: true }); });

let hub: MasterHub, out: RecordingOutput, shown: Shown, host: AppletHost | undefined;
let logs: { line: string; at: number }[], told: { m: Told; at: number }[];

beforeEach(() => {
  hub = new MasterHub();
  for (const k of hub.names()) hub.setPresent(k, true); // every Module attached
  out = recordingOutput();
  logs = []; told = [];
  shown = createShown({ hub, output: out, timings: FAST, log: (line) => logs.push({ line, at: performance.now() }), tell: () => {} });
});
afterEach(async () => {
  await host?.stop();
  host = undefined;
  await shown.stop();
});

const deps = (o: Partial<HostDeps> = {}): HostDeps => ({
  builtin: FIXTURES, shown, hub, timings: FAST, startedAt: monotonicMs(), filePath: () => undefined,
  log: (line) => logs.push({ line, at: performance.now() }),
  tell: (m) => told.push({ m, at: performance.now() }),
  presets: () => ({ slots: Array(PRESET_SLOTS).fill(null), slot: null, changed: false }),
  loadPreset: async (slot) => `preset ${slot + 1} is empty`,
  ...o,
});

async function start(o: Partial<HostDeps> = {}): Promise<AppletHost> {
  const h = createAppletHost(deps(o));
  host = h;
  await h.ready();
  return h;
}

let ids = 0;
const placed = (applet: string, places: PlaceName[], settings: Record<string, SettingValue> = {}): Placement => ({ id: `p${++ids}`, applet, places, settings, pinned: false });
/** The applet-log lines told for that Placement, oldest first. */
const lines = (p: Placement) => told.flatMap((t) => (t.m.type === "applet-log" && t.m.placement === p.id ? [t.m.line] : []));
const toldAt = (p: Placement, line: string) => told.find((t) => t.m.type === "applet-log" && t.m.placement === p.id && t.m.line === line)?.at;
const keyPictures = () => out.pictures.filter((p) => p.kind === "key");
const centre = (index: number): [number, number] => { const w = keyWindow(index); return [w.x + Math.floor(w.width / 2), w.y + Math.floor(w.height / 2)]; };

/** Until the newest Key Screen picture shows `rgb` at the centre of Key `index`'s window. */
async function keyShows(index: number, rgb: RGB, ms = 1000): Promise<void> {
  const end = performance.now() + ms;
  let seen: Uint8Array | undefined;
  for (;;) {
    const last = keyPictures().at(-1)?.jpeg;
    if (last && last !== seen) {
      seen = last;
      if (near(pixel(await decodeRgb(last), ...centre(index)), rgb)) return;
    }
    if (performance.now() > end) throw new Error(`Key ${index} does not show ${rgb} within ${ms} ms`);
    await Bun.sleep(5);
  }
}

test("the host lists the Applets in its folder, each with what it says of itself", async () => {
  const h = await start();
  expect(h.applets().map((a) => a.applet)).toEqual(["count", "crash", "echo", "flood", "solid", "stuck"]);
  expect(h.applets().find((a) => a.applet === "solid")).toEqual({
    applet: "solid", name: "Solid", description: expect.any(String), builtin: true, example: false,
    places: { keys: { min: 0, max: 15, shape: "any" }, faders: { min: 0, max: 5 }, knobs: { min: 0, max: 3 }, dial: "optional", base: "optional" },
    settings: {
      colour: { type: "colour", label: "Colour", default: "#ff0000" },
      pressed: { type: "colour", label: "While pressed" },
      mode: { type: "choice", label: "Keys", options: ["key", "surface"], default: "key" },
      right: { type: "colour", label: "Right half of the Surface" },
    },
  });
  expect(told.map((t) => t.m)).toContainEqual({ type: "applets", applets: h.applets() });
});

test("solid on key:7 and base shows red on the Base Light and the Key 7 window", async () => {
  const h = await start();
  const p = placed("solid", ["key:7", "base"]);
  h.sync([p]);
  await until(() => shown.lightAt("base", 0).colour === "#ff0000");
  expect(shown.lightAt("base", 0)).toEqual({ ...DEFAULTS.base, colour: "#ff0000", effect: "static" });
  await keyShows(7, RED);
  expect(h.state(p.id)).toEqual({ state: "running", error: null });
  expect(lines(p)).toEqual(["started"]);
  expect(logs.map((l) => l.line)).toContain(`applet ${p.id} (solid): started`);
});

test("a press reaches the holder: its pressed colour shows while the Key is down", async () => {
  const h = await start();
  h.sync([placed("solid", ["key:7"], { pressed: "#00ff00" })]);
  await keyShows(7, RED);
  h.control({ type: "key", module: "key", index: 7, down: true });
  await keyShows(7, GREEN);
  h.control({ type: "key", module: "key", index: 7, down: false });
  await keyShows(7, RED);
});

test("a Key already down when a Placement starts is told to it, and is not a press", async () => {
  hub.controls("key").keys[7] = true;
  hub.controls("key").keys[2] = true;
  const h = await start();
  const s = placed("solid", ["key:7"], { pressed: "#00ff00" }), c = placed("count", ["key:2"]);
  h.sync([s, c]);
  await keyShows(7, GREEN);
  h.control({ type: "key", module: "key", index: 2, down: false });
  h.control({ type: "key", module: "key", index: 2, down: true });
  await until(() => lines(c).length > 0);
  await Bun.sleep(20);
  expect(lines(c)).toEqual(["count 1"]);
});

test("a Control event reaches only the Placement that holds its Place", async () => {
  const h = await start();
  const c = placed("count", ["key:7"]);
  h.sync([c]);
  h.control({ type: "key", module: "key", index: 8, down: true });
  h.control({ type: "key", module: "key", index: 8, down: false });
  h.control({ type: "fader", module: "fader", index: 0, at: 50 });
  h.control({ type: "key", module: "key", index: 7, down: true });
  await until(() => lines(c).length > 0);
  await Bun.sleep(20);
  expect(lines(c)).toEqual(["count 1"]);
});

test("Fader moves, and Modules of its Places coming and going, reach the holder", async () => {
  const h = await start();
  const c = placed("count", ["key:1", "fader:2"]);
  h.sync([c]);
  h.control({ type: "fader", module: "fader", index: 2, at: 40 });
  h.present("knob", false); // it holds no Knob
  h.present("key", false);
  h.present("key", true);
  h.present("fader", false);
  await until(() => lines(c).length >= 4);
  await Bun.sleep(20);
  expect(lines(c)).toEqual(["at 40", "present key false", "present key true", "present fader false"]);
});

test("sync([]) clears what both showed at once, and count beside it has logged stopped within appletStopMs + 50 ms", async () => {
  const h = await start();
  const s = placed("solid", ["key:7", "base"]), c = placed("count", ["key:1"]);
  h.sync([s, c]);
  await until(() => shown.lightAt("base", 0).colour === "#ff0000");
  await keyShows(7, RED);
  h.control({ type: "key", module: "key", index: 1, down: true });
  await until(() => lines(c).includes("count 1")); // count has started, so its onStop function is set
  const before = keyPictures().length, t0 = performance.now();
  h.sync([]);
  expect(shown.lightAt("base", 0)).toEqual(DEFAULTS.base);
  expect(shown.lights()).toEqual([]);
  await until(() => keyPictures().length > before);
  expect(near(pixel(await decodeRgb(keyPictures()[before].jpeg), ...centre(7)), BLACK)).toBe(true);
  await until(() => lines(c).includes("stopped"));
  expect(toldAt(c, "stopped")! - t0).toBeLessThanOrEqual(FAST.appletStopMs + 50);
});

test("a sync with the same Placement leaves it running: count keeps counting", async () => {
  const h = await start();
  const c = placed("count", ["key:1"]);
  h.sync([c]);
  h.control({ type: "key", module: "key", index: 1, down: true });
  h.control({ type: "key", module: "key", index: 1, down: false });
  await until(() => lines(c).includes("count 1"));
  h.sync([structuredClone(c)]);
  h.control({ type: "key", module: "key", index: 1, down: true });
  await until(() => lines(c).includes("count 2"));
  expect(lines(c)).toEqual(["count 1", "count 2"]);
});

test("changed settings or Places restart a Placement", async () => {
  const h = await start();
  const s = placed("solid", ["key:7"]);
  h.sync([s]);
  await keyShows(7, RED);
  h.sync([{ ...s, settings: { colour: "#0000ff" } }]);
  await keyShows(7, BLUE);
  expect(lines(s)).toEqual(["started", "started"]);
  h.sync([{ ...s, places: ["key:8"], settings: { colour: "#0000ff" } }]);
  await keyShows(8, BLUE);
  await keyShows(7, BLACK);
  expect(lines(s)).toEqual(["started", "started", "started"]);
});

test("a Placement whose Applet is not listed, or whose Places do not fit it, is missing and starts no Worker", async () => {
  const h = await start();
  const gone = placed("gone", ["key:2"]), wrong = placed("crash", ["base"]); // crash takes 1 to 15 Keys and no Base
  h.sync([gone, wrong]);
  expect(h.state(gone.id)).toEqual({ state: "missing", error: "there is no Applet gone" });
  expect(h.state(wrong.id)).toEqual({ state: "missing", error: expect.stringMatching(/^its Places do not fit crash: ./) });
  await Bun.sleep(100);
  expect(lines(wrong)).toEqual([]); // crash logs "started" in any Worker it runs in
});

test("flood with bad: one applet-log line per kind of fault, and nothing it sent reaches the Key Screen", async () => {
  const h = await start();
  const f = placed("flood", ["key:7"], { bad: true });
  h.sync([f]);
  await until(() => lines(f).length >= 2);
  await Bun.sleep(100);
  expect(lines(f)).toHaveLength(2);
  expect(lines(f).filter((l) => l.includes("key:0"))).toHaveLength(1); // the Key it does not hold
  expect(lines(f).filter((l) => l.includes("72x72"))).toHaveLength(1); // the picture of the wrong length
  expect(keyPictures()).toEqual([]); // the Key 7 window stays black and Key 0 is untouched
  expect(h.state(f.id)).toEqual({ state: "running", error: null });
});

test("a Light value the MasterHub would not take, or a Light it does not hold, is dropped with one line each", async () => {
  const h = await start({ own });
  const b = placed("badlight", ["base"]);
  h.sync([b]);
  await until(() => lines(b).length >= 2);
  await Bun.sleep(50);
  expect(lines(b)).toHaveLength(2);
  expect(lines(b).filter((l) => l.includes("colour"))).toHaveLength(1);
  expect(lines(b).filter((l) => l.includes("fader:0"))).toHaveLength(1);
  expect(shown.lightAt("base", 0)).toEqual(DEFAULTS.base);
  expect(shown.lightAt("fader", 0)).toEqual(DEFAULTS.fader);
  expect(out.lights).toEqual([]);
});

test("while flood runs beside it, a Key press reaches count within 20 ms", async () => {
  const h = await start();
  const f = placed("flood", ["key:0", "base", "fader:0", "fader:1"]), c = placed("count", ["key:7"]);
  h.sync([f, c]);
  h.control({ type: "key", module: "key", index: 7, down: true });
  h.control({ type: "key", module: "key", index: 7, down: false });
  await until(() => lines(c).includes("count 1"));
  await until(() => keyPictures().length >= 5); // flood is flooding
  const t0 = performance.now();
  h.control({ type: "key", module: "key", index: 7, down: true });
  await until(() => lines(c).includes("count 2"));
  expect(toldAt(c, "count 2")! - t0).toBeLessThan(20);
});

test("an Applet that throws has crashed: logged, cleared at once, kept running with the error, and started again after appletBackoffMs", async () => {
  const h = await start({ own, timings: { ...FAST, appletBackoffMs: 300, appletBackoffMaxMs: 300 } });
  const t = placed("throws", ["key:3"]);
  h.sync([t]);
  await keyShows(3, BLUE);
  h.control({ type: "key", module: "key", index: 3, down: true });
  await until(() => h.state(t.id).error !== null);
  const crashedAt = performance.now();
  expect(h.state(t.id)).toEqual({ state: "running", error: "it broke" });
  expect(told.map((x) => x.m)).toContainEqual({ type: "state", placement: t.id });
  expect(logs.map((l) => l.line)).toContain(`applet ${t.id} (throws) crashed: it broke`);
  expect(lines(t)).toEqual(["crashed: it broke", "restarts in 300 ms"]);
  await keyShows(3, BLACK);
  await keyShows(3, BLUE); // the new Worker
  expect(performance.now() - crashedAt).toBeGreaterThanOrEqual(300 - 10);
  expect(h.state(t.id)).toEqual({ state: "running", error: "it broke" }); // the last error is kept
  h.restart(t.id); // a person's restart starts it afresh
  expect(h.state(t.id)).toEqual({ state: "running", error: null });
});

test("a Worker that ends by itself, or an unhandled rejection, is a crash", async () => {
  const h = await start({ own });
  const e = placed("exits", ["key:1"]), r = placed("rejects", ["key:2"]);
  h.sync([e, r]);
  await until(() => lines(e).includes("started") && lines(r).includes("started"));
  h.control({ type: "key", module: "key", index: 1, down: true });
  h.control({ type: "key", module: "key", index: 2, down: true });
  await until(() => lines(e).length >= 3 && lines(r).length >= 3);
  expect(lines(e).slice(0, 3)).toEqual(["started", "crashed: it ended by itself (exit code 3)", "restarts in 10 ms"]);
  expect(lines(r).slice(0, 3)).toEqual(["started", "crashed: nobody caught this", "restarts in 10 ms"]);
  await until(() => lines(e).filter((l) => l === "started").length === 2 && lines(r).filter((l) => l === "started").length === 2);
});

test("a Worker is not taken for stuck while the Service's own thread was held up", async () => {
  const h = await start();
  const c = placed("count", ["key:1"]);
  h.sync([c]);
  h.control({ type: "key", module: "key", index: 1, down: true });
  await until(() => lines(c).includes("count 1")); // running, and answering its pings
  await Bun.sleep(FAST.appletPingMs * 2);
  const end = performance.now() + FAST.appletStuckMs + 100;
  while (performance.now() < end) { /* the Service's thread, held up */ }
  await Bun.sleep(FAST.appletPingMs * 3);
  expect(lines(c)).toEqual(["count 1"]);
  expect(h.state(c.id)).toEqual({ state: "running", error: null });
});

test("a definition that never answers is left out after appletStuckMs, with a line, and the rest are listed", async () => {
  const loops = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  try {
    write(loops, "loops.ts", `for (;;) { /* never done */ }\nexport default {};\n`);
    const t0 = performance.now();
    const h = await start({ own: loops });
    expect(performance.now() - t0).toBeLessThan(FAST.appletStuckMs + 200);
    expect(h.applets().map((a) => a.applet)).toEqual(["count", "crash", "echo", "flood", "solid", "stuck"]);
    expect(logs.map((l) => l.line)).toEqual([`applets: ${join(loops, "loops.ts")} left out: it did not answer within ${FAST.appletStuckMs} ms`]);
  } finally {
    rmSync(loops, { recursive: true, force: true });
  }
});

/**
 * A folder holding `late.ts`, whose import hangs (so its read times out) while the number in a counter file, in a folder of
 * its own, is above 0, taking one off each time; once it is 0 it reads, and runs logging `started`. Removed by `done`.
 */
function lateApplet(hangs: number): { dir: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "masterhub-applets-")), counts = mkdtempSync(join(tmpdir(), "masterhub-counter-"));
  const counter = join(counts, "hangs");
  writeFileSync(counter, String(hangs));
  write(dir, "late.ts", `import { readFileSync, writeFileSync } from "node:fs";
import { defineApplet } from "masterhub";
const left = Number(readFileSync(${JSON.stringify(counter)}, "utf8"));
if (left > 0) {
  writeFileSync(${JSON.stringify(counter)}, String(left - 1));
  for (;;) { /* this read never answers */ }
}
export default defineApplet({ name: "Late", places: { keys: { min: 1, max: 1 } }, start(ctx) { ctx.log("started"); } });
`);
  return { dir, done: () => { for (const d of [dir, counts]) rmSync(d, { recursive: true, force: true }); } };
}

const toldApplets = () => told.flatMap((t) => (t.m.type === "applets" ? [t.m.applets.map((a) => a.applet)] : []));

test("a definition whose read timed out is read again once, appletStuckMs later: once it reads, the list is told and its Placement runs", async () => {
  const late = lateApplet(1);
  try {
    const h = await start({ own: late.dir });
    expect(h.applets().map((a) => a.applet)).not.toContain("late");
    const p = placed("late", ["key:3"]);
    h.sync([p]);
    expect(h.state(p.id)).toEqual({ state: "missing", error: `${join(late.dir, "late.ts")} is left out: it did not answer within ${FAST.appletStuckMs} ms` });
    await until(() => lines(p).includes("started"), FAST.appletStuckMs * 3);
    expect(h.state(p.id)).toEqual({ state: "running", error: null });
    expect(h.applets().map((a) => a.applet)).toContain("late");
    expect(toldApplets().at(-1)).toContain("late");
    expect(told.map((t) => t.m)).toContainEqual({ type: "state", placement: p.id });
    expect(lines(p)).toEqual(["started: its Applet was read again", "started"]);
    expect(logs.map((l) => l.line).filter((l) => l.includes("late.ts"))).toEqual([`applets: ${join(late.dir, "late.ts")} left out: it did not answer within ${FAST.appletStuckMs} ms`]);
  } finally {
    late.done();
  }
});

test("a definition whose read times out twice is not read a third time by itself, but is when its Placement is restarted", async () => {
  const late = lateApplet(2);
  try {
    const h = await start({ own: late.dir });
    const p = placed("late", ["key:3"]);
    h.sync([p]);
    const leftOut = `applets: ${join(late.dir, "late.ts")} left out: it did not answer within ${FAST.appletStuckMs} ms`;
    await until(() => logs.filter((l) => l.line === leftOut).length === 2, FAST.appletStuckMs * 4); // the read again, which hung too
    await Bun.sleep(FAST.appletStuckMs * 2); // a third read would list it now: the counter is at 0
    expect(h.applets().map((a) => a.applet)).not.toContain("late");
    expect(h.state(p.id).state).toBe("missing");
    expect(lines(p)).toEqual([`missing: ${join(late.dir, "late.ts")} is left out: it did not answer within ${FAST.appletStuckMs} ms`]);
    h.restart(p.id); // a person's Restart reads it again
    await until(() => lines(p).includes("started"), FAST.appletStuckMs * 2);
    expect(h.state(p.id)).toEqual({ state: "running", error: null });
    expect(toldApplets().at(-1)).toContain("late");
  } finally {
    late.done();
  }
});

test("frame ticks carry the shared clock, and a Worker still busy with the last tick skips one", async () => {
  const startedAt = monotonicMs() - 1_000_000;
  const h = await start({ own, startedAt });
  const quick = placed("ticker", ["key:0"]), busy = placed("ticker", ["key:1"], { busyMs: 40 });
  h.sync([quick, busy]);
  /** Each ticker's report: [ticks, clock never went back, most it differed from ctx.clock, last tick]. */
  const report = async (): Promise<[number, string, number, number][]> => {
    const n = lines(quick).length;
    h.control({ type: "key", module: "key", index: 0, down: true });
    h.control({ type: "key", module: "key", index: 1, down: true });
    await until(() => lines(quick).length > n && lines(busy).length > n);
    h.control({ type: "key", module: "key", index: 0, down: false });
    h.control({ type: "key", module: "key", index: 1, down: false });
    return [quick, busy].map((p) => { const [t, onward, skew, last] = lines(p).at(-1)!.split(" "); return [Number(t), onward, Number(skew), Number(last)]; });
  };
  await Bun.sleep(30); // both ticking
  const [q0, b0] = await report();
  await Bun.sleep(200);
  const [q1, b1] = await report();
  expect(q1[0] - q0[0]).toBeGreaterThan(10); // a tick every frameMs (5): about 40
  expect(b1[0] - b0[0]).toBeLessThanOrEqual(6); // one per 40 ms at most: 200 / 40, and one in flight
  expect(q1[1]).toBe("true"); // the clock never went back
  expect(q1[2]).toBeLessThan(50); // each tick's clock is ctx.clock's
  expect(Math.abs(q1[3] - (monotonicMs() - startedAt))).toBeLessThan(100);
});

test("stop ends every Placement, giving its onStop functions appletStopMs, and is safe to call twice", async () => {
  const h = await start();
  const c = placed("count", ["key:1"]);
  h.sync([c]);
  h.control({ type: "key", module: "key", index: 1, down: true });
  await until(() => lines(c).includes("count 1"));
  const t0 = performance.now();
  await h.stop();
  expect(performance.now() - t0).toBeLessThan(FAST.appletStopMs + 50);
  expect(lines(c)).toContain("stopped");
  await h.stop();
});

test("what a stopping Placement sends past the API, but for its log lines and its stop, is dropped without a word, even after stop()", async () => {
  const h = await start({ own });
  const j = placed("junk", ["key:1"]);
  h.sync([j]);
  await until(() => lines(j).includes("started"));
  await h.stop(); // its onStop function posts both before its stop is done
  expect(lines(j)).toEqual(["started"]);
  expect(logs.map((l) => l.line).filter((l) => l.includes("dropped"))).toEqual([]);
});

test("a removed Placement's log lines end with it: no `lines dropped` line follows its removal", async () => {
  const h = await start({ own });
  const p = placed("chatty", ["key:1"]);
  h.sync([p]);
  await until(() => lines(p).length >= 20);
  h.sync([]);
  await Bun.sleep(1100); // past the second its lines were counted in
  expect(lines(p)).toEqual(Array.from({ length: 20 }, (_, i) => `line ${i + 1}`));
});

test("a host stopped while it reads its folders reads no more, logs nothing, lists nothing, and is ready", async () => {
  const h = createAppletHost(deps({ own: other })); // a bad name, a name twice and a replaced built-in: each would be logged
  host = h;
  await h.stop();
  await h.ready();
  expect(h.applets()).toEqual([]);
  expect(logs).toEqual([]);
  h.sync([placed("solid", ["key:1"])]); // a stopped host starts nothing
  await Bun.sleep(50);
  expect(told).toEqual([]);
});

test("a folder is read by its rules: helpers, bad names and broken files are left out, and an own Applet replaces a built-in", async () => {
  const h = await start({ own: other });
  expect(h.applets().map((a) => [a.applet, a.builtin])).toEqual([["count", true], ["crash", true], ["echo", true], ["flood", true], ["in-a-folder", false], ["solid", false], ["stuck", true]]);
  const said = logs.map((l) => l.line);
  expect(said.filter((l) => l.includes("replaces the built-in"))).toEqual([`applets: ${join(other, "solid.ts")} replaces the built-in solid`]);
  expect(said.filter((l) => l.includes(join(other, "in-a-folder.ts")) && l.includes("same name"))).toHaveLength(1);
  expect(h.applets().find((a) => a.applet === "in-a-folder")?.name).toBe("In a folder");
  expect(said.filter((l) => l.includes(join(other, "broken.ts")) && l.includes("broken at the top"))).toHaveLength(1);
  expect(said.filter((l) => l.includes(join(other, "nodefault.ts")))).toHaveLength(1);
  expect(said.filter((l) => l.includes(join(other, "Bad_Name.ts")))).toHaveLength(1);
  expect(said.filter((l) => l.includes("_helper") || l.includes("masterhub.d") || l.includes("README"))).toEqual([]);
  const s = placed("solid", ["key:1"]);
  h.sync([s]);
  await until(() => lines(s).length > 0);
  expect(lines(s)).toEqual(["own solid"]);
});

test("an Applet in a folder outside the service imports masterhub, is listed and runs", async () => {
  const h = await start({ own });
  expect(h.applets().find((a) => a.applet === "hello")).toMatchObject({ name: "Hello", builtin: false });
  const p = placed("hello", ["key:3"]);
  h.sync([p]);
  await keyShows(3, BLUE);
  expect(lines(p)).toEqual(["hello"]);
});
