// The example Applets of the first set (Clock, Tally, Level, Mixer, Timer, Preset keys), run over the WebSocket and the fake
// MasterHub as the built-ins are. Each test boots a Service whose Applets are a copy of the ones it tries, so another example
// being written beside them cannot change what is tested. What they show is read from the pictures the fake Key and Dial
// modules received and from the Lights the fake holds; the Controls are worked by the harness's hand.
import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEY_SLOT_X, KEY_SLOT_Y } from "../src/constants";
import type { Light } from "../src/messages";
import type { FakeOptions } from "../src/simulated/fake-masterhub";
import { boot, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, pixel } from "./jpeg-shape";

/** The examples, where they lie in the repo. */
const EXAMPLES = join(import.meta.dir, "../examples/applets");
const SET = ["clock", "tally", "level", "mixer", "timer", "preset-keys"];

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

/** A Service whose built-in Applets are copies of these examples, its Modules joined, and a Client of it. */
async function start(ids: string[], o: { configDir?: string; stateDir?: string; fake?: FakeOptions } = {}): Promise<TestClient> {
  const builtin = await tempDir();
  for (const id of ids) await copyFile(join(EXAMPLES, `${id}.ts`), join(builtin, `${id}.ts`));
  h = await boot({ applets: { builtin }, ...o });
  await h.joined();
  return h.client();
}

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

const remove = (c: TestClient, p: { placement: string }) => write(c, { type: "placement", placement: p.placement, remove: true }, "placement");

type Img = Awaited<ReturnType<typeof decodeRgb>>;
type RGB = [number, number, number];

/** Until the newest picture the fake received for that Screen satisfies `ok`; returns it decoded. */
async function newest(target: "panel" | "dial", ok: (img: Img) => boolean, ms = 3000): Promise<Img> {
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

/** The Key Screen pixel under pixel (x, y) of Key `index`'s 72x72 picture. */
const onKey = (index: number, x: number, y: number): [number, number] => [KEY_SLOT_X[index % 5] + x, KEY_SLOT_Y[Math.floor(index / 5)] + y];
/** How many pixels of Key `index`'s picture `ink` holds for, and their x within the picture. */
function inked(img: Img, index: number, ink: (rgb: RGB) => boolean): number[] {
  const xs: number[] = [];
  for (let y = 0; y < 72; y++) for (let x = 0; x < 72; x++) if (ink(pixel(img, ...onKey(index, x, y)))) xs.push(x);
  return xs;
}
/** In the Dial picture, how many pixels within the box `ink` holds for. */
function inkedDial(img: Img, x0: number, y0: number, x1: number, y1: number, ink: (rgb: RGB) => boolean): number {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (ink(pixel(img, x, y))) n++;
  return n;
}
const green = ([r, g, b]: RGB) => g > 120 && r < 90 && b < 90;
const dark = ([r, g, b]: RGB) => Math.max(r, g, b) < 40;

/** The hand-set Lights a Service starts with. */
const HAND_SET: Record<"base" | "fader" | "knob", Light> = {
  base: { colour: "#ffffff", brightness: 10, effect: "static" },
  fader: { colour: "#ffffff", brightness: 10, effect: "static" },
  knob: { colour: "#ffffff", brightness: 4, effect: "off" },
};
const lightOf = (kind: "base" | "fader" | "knob", index = 0) => h.fake.lights(kind)[index];
/** Until that Light shows `colour` with `effect`. */
const lightIs = (kind: "base" | "fader" | "knob", index: number, colour: string, effect = "static") =>
  until(() => lightOf(kind, index).colour === colour && lightOf(kind, index).effect === effect, 2000);
const handSet = (kind: "base" | "fader" | "knob", index = 0) => until(() => JSON.stringify(lightOf(kind, index)) === JSON.stringify(HAND_SET[kind]), 2000);

/** The applet-log lines a Placement has sent that are still in the inbox. */
const linesOf = (c: TestClient, p: { placement: string }) => c.inbox.filter((m: any) => m.type === "applet-log" && m.placement === p.placement).map((m: any) => m.line);

// --- All six ---

test("the six examples are listed, each with its name and Places", async () => {
  const c = await start(SET);
  const listed = Object.fromEntries(c.hello.applets.map((a) => [a.applet, a]));
  expect(Object.keys(listed).sort()).toEqual([...SET].sort());
  expect(listed.clock).toMatchObject({ name: "Clock", places: { keys: { min: 0, max: 5, shape: "row" }, dial: "optional" } });
  expect(listed.tally).toMatchObject({ name: "Tally", places: { keys: { min: 1, max: 1 } } });
  expect(listed.level).toMatchObject({ name: "Level", places: { faders: { min: 1, max: 20 } } });
  expect(listed.mixer).toMatchObject({ name: "Mixer", places: { knobs: { min: 3, max: 3 }, base: true, keys: { min: 0, max: 1 } } });
  expect(listed.timer).toMatchObject({ name: "Timer", places: { dial: true, base: "optional" } });
  expect(listed["preset-keys"]).toMatchObject({ name: "Preset keys", places: { keys: { min: 1, max: 6 } } });
  for (const a of Object.values(listed)) expect(a.description.length).toBeGreaterThan(20);
});

// --- Clock ---

test("Clock on Keys 0 to 4 and the Dial: HH:MM one character a Key in its colour with the colon in the middle, a digital face on the Dial; removed, the hand-set look", async () => {
  const c = await start(["clock"]);
  const p = await place(c, "clock", ["key:0", "key:1", "key:2", "key:3", "key:4", "dial"], { settings: { colour: "#00ff00", face: "digital", hours24: true } });
  const panel = await newest("panel", (img) => [0, 1, 2, 3, 4].every((i) => inked(img, i, green).length > 0));
  for (const i of [0, 1, 3, 4]) expect(inked(panel, i, green).length, `Key ${i}`).toBeGreaterThan(60); // a digit (24-hour: Key 0 is 0, 1 or 2)
  const colon = inked(panel, 2, green);
  expect(colon.length).toBeGreaterThan(20);
  expect(colon.every((x) => Math.abs(x - 36) < 12)).toBe(true); // two dots down the middle
  for (const i of [0, 1, 2, 3, 4]) expect(inked(panel, i, ([r, , b]) => r > 120 || b > 120), `Key ${i}`).toEqual([]); // the colour asked for
  const dial = await newest("dial", (img) => inkedDial(img, 20, 70, 220, 130, green) > 300); // the time across the middle
  expect(green(pixel(dial, 120, 18))).toBe(false); // no analogue marks
  expect(inkedDial(dial, 60, 150, 180, 190, green)).toBeGreaterThan(20); // the seconds beneath it

  await remove(c, p);
  await newest("panel", (img) => [0, 1, 2, 3, 4].every((i) => inked(img, i, (rgb) => !dark(rgb)).length === 0));
  await newest("dial", (img) => inkedDial(img, 0, 0, 240, 240, (rgb) => !dark(rgb)) === 0);
  expect(linesOf(c, p)).toEqual([]);
});

test("Clock with the analogue face draws its marks; in 12-hour time Key 0 is blank before 10 o'clock", async () => {
  const c = await start(["clock"]);
  await place(c, "clock", ["key:5", "key:6", "key:7", "key:8", "key:9"], { settings: { colour: "#00ff00", hours24: false } });
  await place(c, "clock", ["dial"], { settings: { colour: "#00ff00" } }); // analogue is the default
  const dial = await newest("dial", (img) => green(pixel(img, 120, 18)));
  for (const [x, y] of [[221, 120], [120, 221], [19, 120]]) expect(green(pixel(dial, x, y)), `mark at ${x},${y}`).toBe(true); // 3, 6 and 9 o'clock
  const before = new Date().getHours();
  const panel = await newest("panel", (img) => [6, 8, 9].every((i) => inked(img, i, green).length > 60));
  const hour = new Date().getHours() % 12 || 12;
  if (new Date().getHours() === before) expect(inked(panel, 5, green).length > 0).toBe(hour >= 10); // unless the hour turned meanwhile
});

test("Clock draws on a timer, not on frame ticks: in 1.1 s the Dial with seconds gets one or two pictures, the Keys at most one", async () => {
  const c = await start(["clock"]);
  await place(c, "clock", ["key:10", "key:11", "key:12", "key:13", "key:14", "dial"], { settings: { face: "digital" } });
  await newest("dial", (img) => inkedDial(img, 20, 70, 220, 130, (rgb) => !dark(rgb)) > 300);
  await newest("panel", (img) => inked(img, 12, (rgb) => !dark(rgb)).length > 0);
  await h.quiet(50);
  const from = { panel: h.fake.images("panel").length, dial: h.fake.images("dial").length };
  await Bun.sleep(1100);
  const dial = h.fake.images("dial").length - from.dial, panel = h.fake.images("panel").length - from.panel;
  expect(dial).toBeGreaterThanOrEqual(1); // the seconds moved on
  expect(dial).toBeLessThanOrEqual(2);
  expect(panel).toBeLessThanOrEqual(1); // only when the minute changes
});

// --- Tally ---

test("Tally counts presses into a file of its own named by its Key, inverts while held, and a hold sets it back to 0 with nothing counted for it", async () => {
  const config = await tempDir();
  const c = await start(["tally"], { configDir: config });
  const file = join(config, "tally", "key-7.json");
  const count = () => { try { return JSON.parse(readFileSync(file, "utf8")).count; } catch { return undefined; } };
  const p = await place(c, "tally", ["key:7"], { settings: { colour: "#00ff00", hold: 0.3 } });
  const corner = (img: Img) => pixel(img, ...onKey(7, 5, 5));
  await newest("panel", (img) => inked(img, 7, green).length > 0 && dark(corner(img))); // 0
  expect(existsSync(file)).toBe(false); // nothing to keep yet

  h.hand.key(7, true);
  await newest("panel", (img) => green(corner(img))); // held: inverted
  h.hand.key(7, false);
  await until(() => count() === 1);
  await newest("panel", (img) => dark(corner(img)));
  for (let i = 0; i < 2; i++) { h.hand.key(7, true); h.hand.key(7, false); }
  await until(() => count() === 3);

  h.hand.key(7, true); // held past `hold`: back to 0 while still down, shown as it rests
  await until(() => count() === 0);
  await newest("panel", (img) => dark(corner(img)) && inked(img, 7, green).length > 0);
  h.hand.key(7, false);
  await Bun.sleep(100);
  expect(count()).toBe(0); // the up after a hold is no press
  expect(readFileSync(file, "utf8")).toBe('{"count":0}\n');
  expect(existsSync(`${file}.new`)).toBe(false);
  expect(linesOf(c, p)).toEqual([]);

  await remove(c, p);
  await newest("panel", (img) => inked(img, 7, (rgb) => !dark(rgb)).length === 0);
});

test("Tally remembers its count across a restart; a Key already down at the start is no press; two Tallies keep two counts", async () => {
  const config = await tempDir();
  const c = await start(["tally"], { configDir: config });
  const count = (key: number) => { try { return JSON.parse(readFileSync(join(config, "tally", `key-${key}.json`), "utf8")).count; } catch { return undefined; } };
  const first = await place(c, "tally", ["key:7"]);
  await newest("panel", (img) => inked(img, 7, (rgb) => !dark(rgb)).length > 0);
  for (let i = 0; i < 2; i++) { h.hand.key(7, true); h.hand.key(7, false); }
  await until(() => count(7) === 2);
  await remove(c, first);

  h.hand.key(3, true); // down before Tally is placed on it
  await place(c, "tally", ["key:3"]);
  await place(c, "tally", ["key:7"]); // a new run: it reads 2
  await newest("panel", (img) => [3, 7].every((i) => inked(img, i, (rgb) => !dark(rgb)).length > 0));
  h.hand.key(3, false);
  h.hand.key(7, true); h.hand.key(7, false);
  await until(() => count(7) === 3);
  expect(count(3)).toBeUndefined(); // that up was no press: nothing counted, nothing saved
  h.hand.key(3, true); h.hand.key(3, false);
  await until(() => count(3) === 1);
  expect(count(7)).toBe(3);
});

test("Tally with no configuration folder says so once and counts from 0", async () => {
  const c = await start(["tally"]);
  const p = await place(c, "tally", ["key:0"]);
  const before = await newest("panel", (img) => inked(img, 0, (rgb) => !dark(rgb)).length > 0);
  h.hand.key(0, true); h.hand.key(0, false);
  await newest("panel", (img) => inked(img, 0, (rgb) => !dark(rgb)).length !== inked(before, 0, (rgb) => !dark(rgb)).length); // 1, not 0
  expect(linesOf(c, p)).toEqual(["the Service has no configuration folder: the count starts at 0 at every start"]);
});

// --- Level ---

test("Level: each Fader's Light mixes low to high by its position, from the start and as it moves; at the bottom, and once removed, the hand-set Light", async () => {
  const c = await start(["level"], { fake: { faderPositions: [0, 50, 100, 0, 25] } });
  const p = await place(c, "level", ["fader:0", "fader:1", "fader:2", "fader:3", "fader:4"], { settings: { low: "#0000ff", high: "#ff0000" } });
  await lightIs("fader", 1, "#800080"); // half way
  await lightIs("fader", 2, "#ff0000");
  await lightIs("fader", 4, "#4000bf");
  expect(lightOf("fader", 2).brightness).toBe(10); // the hand-set brightness
  expect(lightOf("fader", 0)).toEqual(HAND_SET.fader); // at the bottom
  h.hand.fader(1, 0);
  h.hand.fader(3, 100);
  await handSet("fader", 1);
  await lightIs("fader", 3, "#ff0000");
  for (let at = 1; at <= 100; at++) h.hand.fader(0, at); // a quick slide: far more moves than the Lighting budget
  await lightIs("fader", 0, "#ff0000");
  expect(linesOf(c, p)).toEqual([]);

  await remove(c, p);
  for (let i = 0; i < 5; i++) await handSet("fader", i);
});

test("Level: one Placement on the ten Faders of two Fader modules; each Light follows its own Fader, and the Fader of the same index on the other Module moves nothing", async () => {
  const c = await start(["level"], { fake: { modules: ["base", "key", "fader", "knob", "dial", "fader"], faderPositions: [0, 0, 0, 0, 0] } });
  await h.joined(6); // the second Fader module the Service sees is `fader2`
  const second = (index: number) => h.fake.lights("FAKE-fader-2")[index];
  const places = [0, 1, 2, 3, 4].flatMap((i) => [`fader:${i}`, `fader2:${i}`]); // more Faders than one Module has
  const p = await place(c, "level", places, { settings: { low: "#0000ff", high: "#ff0000" } });
  expect(p).toMatchObject({ places, state: "running" });

  h.hand.fader(3, 100, "fader2");
  await until(() => second(3).colour === "#ff0000" && second(3).effect === "static", 2000);
  h.hand.fader(1, 50); // on the first Fader module
  await lightIs("fader", 1, "#800080");
  expect(lightOf("fader", 3)).toEqual(HAND_SET.fader); // Fader 3 of the first Module never moved
  expect(second(1)).toEqual(HAND_SET.fader); // nor Fader 1 of the second
  expect(linesOf(c, p)).toEqual([]);

  await remove(c, p);
  await until(() => JSON.stringify(second(3)) === JSON.stringify(HAND_SET.fader), 2000);
  await handSet("fader", 1);
});

// --- Mixer ---

test("Mixer: the Knobs turn hue, saturation and brightness of the Base's Light, each ring showing its own part; a press puts a part back; removed, the hand-set Lights", async () => {
  const c = await start(["mixer"]);
  const p = await place(c, "mixer", ["knob:0", "knob:1", "knob:2", "base"], { settings: { colour: "#ff0000" } });
  await lightIs("base", 0, "#ff0000");
  await lightIs("knob", 0, "#ff0000"); // the pure hue
  await lightIs("knob", 1, "#ff0000"); // the hue at full saturation
  await lightIs("knob", 2, "#ffffff"); // white at full brightness
  h.hand.turnKnob(0, 10); // 60 degrees: yellow
  await lightIs("base", 0, "#ffff00");
  await lightIs("knob", 0, "#ffff00");
  h.hand.turnKnob(1, -30); // no saturation left: past 0 it stays there
  await lightIs("base", 0, "#ffffff");
  await lightIs("knob", 1, "#ffffff");
  expect(lightOf("knob", 0).colour).toBe("#ffff00"); // the hue is still yellow
  h.hand.turnKnob(2, -5); // 80 % brightness
  await lightIs("base", 0, "#cccccc");
  await lightIs("knob", 2, "#cccccc");
  h.hand.pressKnob(1, true); h.hand.pressKnob(1, false); // saturation back to the starting colour's
  await lightIs("base", 0, "#cccc00");
  h.hand.pressKnob(0, true); h.hand.pressKnob(0, false); // and the hue
  await lightIs("base", 0, "#cc0000");
  expect(lightOf("base").brightness).toBe(10); // the hand-set brightness
  expect(linesOf(c, p)).toEqual([]);

  await remove(c, p);
  await handSet("base");
  for (let i = 0; i < 3; i++) await handSet("knob", i);
});

test("Mixer with a Key: a swatch of the colour at rest, and while held the colour written on it", async () => {
  const c = await start(["mixer"]);
  const p = await place(c, "mixer", ["knob:0", "knob:1", "knob:2", "base", "key:7"], { settings: { colour: "#00ff00" } });
  const swatch = (img: Img) => inked(img, 7, green).length > 72 * 72 - 20;
  await newest("panel", swatch);
  h.hand.key(7, true);
  const held = await newest("panel", (img) => !swatch(img) && inked(img, 7, green).length > 72 * 40);
  expect(inked(held, 7, dark).length).toBeGreaterThan(30); // dark text on the light green: #00ff00
  h.hand.key(7, false);
  await newest("panel", swatch);
  h.hand.turnKnob(2, -15); // 40 % brightness: #006600
  await newest("panel", (img) => { const [r, g, b] = pixel(img, ...onKey(7, 36, 36)); return r < 30 && b < 30 && Math.abs(g - 102) < 30; });
  await remove(c, p);
  await newest("panel", (img) => inked(img, 7, (rgb) => !dark(rgb)).length === 0);
});

// --- Timer ---

/** The Dial picture's pixel at the top of the Timer's ring, and inside the ring above the time. */
const ringTop = (img: Img) => pixel(img, 120, 14);
const inside = (img: Img) => pixel(img, 120, 60);

test("Timer: a Click sets it, a press runs it, at 0 the Dial pulses and the Base strobes in its colour until a press; then it is set as before", async () => {
  const c = await start(["timer"]);
  const p = await place(c, "timer", ["dial", "base"], { settings: { minutes: 0, click: 1, colour: "#00ff00" } });
  await newest("dial", (img) => !green(ringTop(img)) && !dark(ringTop(img))); // 0:00: the grey track, no ring
  h.hand.pressDial(true); h.hand.pressDial(false); // at 0:00 a press does nothing
  h.hand.turnDial(1); // 0:01
  await newest("dial", (img) => green(ringTop(img)));
  expect(lightOf("base")).toEqual(HAND_SET.base);
  h.hand.pressDial(true); h.hand.pressDial(false);
  await lightIs("base", 0, "#00ff00", "strobe"); // within a second and a bit
  const glows = await newest("dial", (img) => green(inside(img)) || pixel(img, 120, 60)[1] > 40);
  expect(dark(ringTop(glows)) || !green(ringTop(glows))).toBe(true); // the ring has emptied
  h.hand.turnDial(3); // a turn does not stop it
  await Bun.sleep(100);
  expect(lightOf("base").effect).toBe("strobe");
  h.hand.pressDial(true); h.hand.pressDial(false);
  await handSet("base");
  await newest("dial", (img) => dark(inside(img)) && green(ringTop(img))); // set to 0:01 again
  expect(linesOf(c, p)).toEqual([]);

  await remove(c, p);
  await newest("dial", (img) => inkedDial(img, 0, 0, 240, 240, (rgb) => !dark(rgb)) === 0);
});

/**
 * The word beneath the Timer's time, by how wide it is: "press to start" and "turn to set" are wide, "paused" and "press"
 * narrow, and while it runs there is none. It is grey (#a0a0a0) on black.
 */
function beneath(img: Img): "wide" | "narrow" | "none" {
  let left = Infinity;
  for (let y = 160; y < 186; y++) for (let x = 30; x < 210; x++) {
    const [r, g, b] = pixel(img, x, y);
    if (r > 100 && Math.abs(r - g) < 30 && Math.abs(r - b) < 30) left = Math.min(left, x);
  }
  return left === Infinity ? "none" : left < 80 ? "wide" : "narrow";
}

test("Timer asks for frame ticks only while running: set or paused, nothing is drawn; a turn while paused sets it again", async () => {
  const c = await start(["timer"]);
  await place(c, "timer", ["dial"], { settings: { minutes: 1, colour: "#00ff00" } });
  await newest("dial", (img) => green(ringTop(img)) && beneath(img) === "wide");
  /** No Dial picture for 300 ms, once whatever was being drawn has arrived. */
  const still = async () => {
    await h.quiet(50);
    const from = h.fake.images("dial").length;
    await Bun.sleep(300);
    expect(h.fake.images("dial").length).toBe(from);
  };
  await still(); // set
  const from = h.fake.images("dial").length;
  h.hand.pressDial(true); h.hand.pressDial(false); // running: the ring empties a degree every 167 ms
  await newest("dial", (img) => beneath(img) === "none");
  await Bun.sleep(500);
  expect(h.fake.images("dial").length - from).toBeGreaterThanOrEqual(3);
  h.hand.pressDial(true); h.hand.pressDial(false);
  await newest("dial", (img) => beneath(img) === "narrow");
  await still(); // paused
  h.hand.turnDial(1); // set to 1:00 and one Click more: the ring is whole again
  await newest("dial", (img) => beneath(img) === "wide" && green(pixel(img, 14, 120)) && green(ringTop(img)));
  await still();
});

test("Timer: the Dial pulled out while it rings stops the ringing; plugged back in, it shows the time set", async () => {
  const c = await start(["timer"]);
  const p = await place(c, "timer", ["dial", "base"], { settings: { minutes: 0, click: 1, colour: "#00ff00" } });
  await newest("dial", (img) => !dark(ringTop(img)));
  h.hand.turnDial(1);
  h.hand.pressDial(true); h.hand.pressDial(false);
  await lightIs("base", 0, "#00ff00", "strobe");
  h.hand.unplug("dial");
  await handSet("base"); // nothing could stop it now
  h.hand.plug("dial");
  await h.joined(6);
  await newest("dial", (img) => dark(inside(img)) && green(ringTop(img)));
  expect(linesOf(c, p)).toEqual([]);
  expect((await h.client()).hello.placements).toMatchObject([{ placement: p.placement, state: "running", error: null }]);
});

// --- Preset keys ---

test("Preset keys: each Key shows its slot, marks the current Preset (a dot once changed), and a press loads it; an empty slot's load is refused and said once", async () => {
  const c = await start(["preset-keys"]);
  await write(c, { type: "light", module: "base", colour: "#ff0000" }, "light");
  await write(c, { type: "preset", slot: 0, action: "save", name: "Work" }, "preset");
  await write(c, { type: "light", module: "base", colour: "#0000ff" }, "light");
  await write(c, { type: "preset", slot: 2, action: "save", name: "Late night" }, "preset");
  const p = await place(c, "preset-keys", ["key:10", "key:11", "key:12"], { settings: { colour: "#00ff00" }, pinned: true });
  const bar = (img: Img, key: number) => green(pixel(img, ...onKey(key, 36, 65)));
  const dot = (img: Img, key: number) => green(pixel(img, ...onKey(key, 62, 10)));
  const white = ([r, g, b]: RGB) => Math.min(r, g, b) > 150;
  const grey = ([r, g, b]: RGB) => Math.max(r, g, b) < 150 && Math.min(r, g, b) > 70;
  // Slot 3, saved last, is current: its name in the colour and a bar; slot 1 in white; slot 2 "empty", dimmed.
  // The Keys are drawn side by side and each is shown when its own drawing ends, so wait until all three are there.
  const first = await newest("panel", (img) => bar(img, 12) && inked(img, 12, green).length > 100
    && inked(img, 10, white).length > 40 && inked(img, 11, grey).length > 20);
  expect(bar(first, 10) || bar(first, 11)).toBe(false);
  expect(inked(first, 10, white).length).toBeGreaterThan(40);
  expect(inked(first, 11, white)).toEqual([]);
  expect(inked(first, 11, grey).length).toBeGreaterThan(20);

  h.hand.key(10, true); h.hand.key(10, false); // loads Work
  await lightIs("base", 0, "#ff0000");
  await newest("panel", (img) => bar(img, 10) && !bar(img, 12) && !dot(img, 10));
  await write(c, { type: "light", module: "base", colour: "#ffff00" }, "light"); // something changed since
  await newest("panel", (img) => bar(img, 10) && dot(img, 10));

  c.inbox.splice(0);
  h.hand.key(11, true); h.hand.key(11, false); // slot 2 is empty
  const line = await c.next((m) => m.type === "applet-log" && m.placement === p.placement, 2000);
  expect(line.line).toBe("cannot load Preset 2: preset 2 is empty");
  await Bun.sleep(100);
  expect(lightOf("base").colour).toBe("#ffff00");
  expect((await h.client()).hello.placements).toMatchObject([{ placement: p.placement, state: "running", error: null }]);

  await remove(c, p);
  await newest("panel", (img) => [10, 11, 12].every((i) => inked(img, i, (rgb) => !dark(rgb)).length === 0));
});

test("Preset keys unpinned is stopped by the load it asks for, as every unpinned Placement the Preset does not hold is, and its Keys clear", async () => {
  const c = await start(["preset-keys"]);
  await write(c, { type: "preset", slot: 0, action: "save", name: "Empty desk" }, "preset"); // holds no Placement
  const p = await place(c, "preset-keys", ["key:0"]);
  await newest("panel", (img) => inked(img, 0, (rgb) => !dark(rgb)).length > 0);
  h.hand.key(0, true); h.hand.key(0, false);
  await newest("panel", (img) => inked(img, 0, (rgb) => !dark(rgb)).length === 0);
  expect((await h.client()).hello.placements).toEqual([]);
  expect(linesOf(c, p)).toEqual([]);
});
