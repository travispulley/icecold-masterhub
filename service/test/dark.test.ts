// Dark: every Screen black at brightness 1 and every Light off, laid over everything and changing nothing. What a Module is
// sent on going dark and on waking, the `dark` message both ways, what happens meanwhile, a Module that joins while dark, and
// a stop while dark. (When it goes dark by itself, and what wakes it: idle.test.ts.)
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";
import type { Kind } from "../src/messages";
import { black } from "../src/pictures";
import { brightnessReport, hex, imageReports, lightReport, modeReport } from "../src/protocol/reports";

let h: Harness;
const dirs: string[] = [];
afterEach(async () => {
  if (h) { try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; } }
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
const tempDir = async () => { const d = await mkdtemp(join(tmpdir(), "masterhub-dark-")); dirs.push(d); return d; };

const SIX: Kind[] = ["base", "key", "fader", "knob", "dial", "roller"];
const isDark = (m: any) => m.type === "dark";
const hexes = (reports: Uint8Array[]) => reports.map((r) => hex(r));
/** What a Module has received from `from` on, by type, as hex. */
const since = (which: string, from: number, type: "output" | "set" | "get") => h.fake.received(which).slice(from).filter((r) => r.type === type).map((r) => hex(r.bytes));
/** How many reports and feature calls a Module has received; 0 for one the MasterHub does not hold. */
const count = (which: string) => (h.fake.plugged(which) ? h.fake.received(which).length : 0);
const counts = () => Object.fromEntries(SIX.map((k) => [k, count(k)]));
const blackKey = async () => (await black(480, 272)).jpeg, blackDial = async () => (await black(240, 240)).jpeg;

/** Makes it dark, or wakes it, from that Client, and waits until everything it causes has gone out. */
async function setDark(c: TestClient, dark: boolean): Promise<void> {
  c.send({ type: "dark", dark });
  await c.next(isDark);
  await h.quiet();
}

test("going dark sends each Screen brightness 1 and a black picture and each Light the off effect; waking sends the picture, the brightness and the Lights in force; brightness 0 goes nowhere, and a Roller module is sent nothing", async () => {
  h = await boot({ fake: { modules: SIX } }); await h.joined(6);
  const a = await h.client(), b = await h.client();
  // A look worth putting back: the Knob Lights on, one Fader Light of its own colour, a red Key image, the Dial Screen at 70.
  a.send({ type: "light", module: "knob", effect: "static" });
  a.send({ type: "light", module: "fader", index: 2, colour: "#00ff00" });
  a.send({ type: "screen", module: "dial", brightness: 70 });
  a.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, [255, 0, 0]));
  await a.next((m) => m.type === "image");
  await h.quiet();
  const keyPicture = h.fake.images("panel").at(-1)!, dialPicture = h.fake.images("dial").at(-1)!;
  const from = counts();

  a.send({ type: "dark", dark: true, id: "d1" });
  expect(await a.next(isDark)).toEqual({ type: "dark", dark: true, id: "d1" });
  expect(await b.next(isDark)).toEqual({ type: "dark", dark: true });
  await h.quiet();
  expect(since("key", from.key, "set")).toEqual(hexes([brightnessReport("key", 1)]));
  expect(since("key", from.key, "output")).toEqual(hexes(imageReports("key", await blackKey())));
  expect(since("dial", from.dial, "set")).toEqual(hexes([brightnessReport("dial", 1)]));
  expect(since("dial", from.dial, "output")).toEqual(hexes(imageReports("dial", await blackDial())));
  expect(since("base", from.base, "output")).toEqual(hexes([lightReport("base", 0, "effect", "off")]));
  expect(since("fader", from.fader, "output")).toEqual(hexes([lightReport("fader", "all", "effect", "off")]));
  expect(since("knob", from.knob, "output")).toEqual(hexes([lightReport("knob", "all", "effect", "off")]));
  expect(count("roller")).toBe(from.roller);
  expect(h.fake.brightness("key")).toBe(1);
  expect(h.fake.brightness("dial")).toBe(1);
  for (const k of ["base", "fader", "knob"] as const) expect(h.fake.lights(k).map((l) => l.effect)).toEqual(h.fake.lights(k).map(() => "off"));
  expect(((await h.client()).hello as any).dark).toBe(true);

  const dark = counts();
  b.send({ type: "dark", dark: false, id: "d2" });
  expect(await b.next(isDark)).toEqual({ type: "dark", dark: false, id: "d2" });
  expect(await a.next(isDark)).toEqual({ type: "dark", dark: false });
  await h.quiet();
  expect(since("key", dark.key, "set")).toEqual(hexes([brightnessReport("key", 40)]));
  expect(since("key", dark.key, "output")).toEqual(hexes(imageReports("key", keyPicture)));
  expect(since("dial", dark.dial, "set")).toEqual(hexes([brightnessReport("dial", 70)]));
  expect(since("dial", dark.dial, "output")).toEqual(hexes(imageReports("dial", dialPicture)));
  expect(since("base", dark.base, "output")).toEqual(hexes([lightReport("base", 0, "effect", "static")]));
  expect(since("fader", dark.fader, "output")).toEqual(hexes([lightReport("fader", "all", "effect", "static")]));
  expect(since("knob", dark.knob, "output")).toEqual(hexes([lightReport("knob", "all", "effect", "static")]));
  expect(count("roller")).toBe(from.roller);
  expect(h.fake.lights("fader")[2]).toEqual({ colour: "#00ff00", brightness: 10, effect: "static" });
  expect(((await h.client()).hello as any).dark).toBe(false);
  // No brightness of 0 anywhere, on any Module, in all of it.
  for (const k of ["key", "dial"] as const) for (const r of h.fake.received(k)) if (r.type === "set" && (r.bytes[1] === 0x34 || r.bytes[1] === 0x44)) expect(r.bytes[2]).toBeGreaterThanOrEqual(1);
  for (const k of ["base", "fader", "knob"] as const) for (const r of h.fake.received(k)) if (r.type === "output" && r.bytes[1] === 0x2e) expect(r.bytes[4]).toBeGreaterThanOrEqual(1);
});

test("a Light that is off by hand is sent nothing on going dark and nothing on waking", async () => {
  h = await boot(); await h.joined();
  const a = await h.client();
  await h.quiet();
  const from = count("knob"); // the Knob Lights are off until a person turns them on
  await setDark(a, true);
  await setDark(a, false);
  expect(count("knob")).toBe(from);
});

test("a dark write that changes nothing is echoed all the same; one that is not true or false is refused", async () => {
  h = await boot(); await h.joined();
  const a = await h.client();
  await h.quiet();
  const from = counts();
  a.send({ type: "dark", dark: false, id: "n" });
  expect(await a.next(isDark)).toEqual({ type: "dark", dark: false, id: "n" });
  a.send({ type: "dark", dark: "yes", id: "bad" });
  expect(await a.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message: "dark must be true or false", id: "bad" });
  await setDark(a, true);
  const dark = counts();
  await setDark(a, true);
  expect(counts()).toEqual(dark);
  expect(dark.key).toBeGreaterThan(from.key);
});

test("while dark every write is held, echoed and composed as ever and nothing of it is sent; waking shows it all: a Light, a Screen's brightness, a picture, an undo, a Preset load, an Applet's frames", async () => {
  h = await boot(); await h.joined();
  const a = await h.client();
  a.send({ type: "light", module: "base", colour: "#0000ff" });
  a.send({ type: "preset", slot: 0, action: "save", name: "Blue" });
  await a.next((m) => m.type === "preset");
  await setDark(a, true);
  const from = counts();

  a.send({ type: "light", module: "base", colour: "#ff0000", effect: "breathing", id: "l" });
  expect(await a.next((m) => m.type === "light" && m.id === "l")).toEqual({ type: "light", module: "base", colour: "#ff0000", brightness: 10, effect: "breathing", id: "l" });
  a.send({ type: "light", module: "fader", brightness: 55 });
  a.send({ type: "screen", module: "key", brightness: 80 });
  expect((await a.next((m) => m.type === "screen")).brightness).toBe(80);
  a.image({ type: "image", module: "dial" }, await solidPng(240, 240, [0, 255, 0]));
  await a.next((m) => m.type === "image");
  a.send({ type: "place", applet: "solid", places: ["key:0", "knob:1"], settings: { colour: "#ffff00" } });
  await a.next((m) => m.type === "placement");
  // What would show is composed and told all the same: the Mirror goes on drawing it.
  await until(() => a.inbox.some((m: any) => m.type === "shown" && m.place === "knob:1"));
  const shownKey = async () => pixel(await decodeRgb(new Uint8Array(await (await h.http("/shown/key")).arrayBuffer())), 40, 37);
  await Bun.sleep(60);
  expect(near(await shownKey(), [255, 255, 0])).toBe(true);
  await h.quiet();
  expect(counts()).toEqual(from);
  expect(h.fake.brightness("key")).toBe(1);

  // An undo (of the place) and a Preset load while dark: still nothing sent.
  a.send({ type: "undo", id: "u" });
  await a.next((m) => m.type === "history" && m.id === "u");
  a.send({ type: "redo", id: "r" });
  await a.next((m) => m.type === "history" && m.id === "r");
  await h.quiet();
  expect(counts()).toEqual(from);

  await setDark(a, false);
  expect(h.fake.lights("base")[0]).toEqual({ colour: "#ff0000", brightness: 10, effect: "breathing" });
  expect(h.fake.lights("fader").map((l) => l.brightness)).toEqual([55, 55, 55, 55, 55]);
  expect(h.fake.lights("knob")[1]).toEqual({ colour: "#ffff00", brightness: 4, effect: "static" });
  expect(h.fake.lights("knob")[0].effect).toBe("off");
  expect(h.fake.brightness("key")).toBe(80);
  expect(near(pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 40, 37), [255, 255, 0])).toBe(true);
  expect(near(pixel(await decodeRgb(h.fake.images("dial").at(-1)!), 120, 120), [0, 255, 0])).toBe(true);

  // A Preset load while dark changes nothing that is sent, and shows on waking.
  await setDark(a, true);
  const again = counts();
  a.send({ type: "preset", slot: 0, action: "load", id: "p" });
  await a.next((m) => m.type === "history" && m.id === "p");
  await h.quiet();
  expect(counts()).toEqual(again);
  expect(h.fake.lights("base")[0].effect).toBe("off");
  await setDark(a, false);
  expect(h.fake.lights("base")[0]).toEqual({ colour: "#0000ff", brightness: 10, effect: "static" });
  expect(h.fake.brightness("key")).toBe(40);
});

test("the Probe and a windows write while dark are echoed and composed, sent to no Module, and show on waking", async () => {
  h = await boot(); await h.joined();
  const a = await h.client();
  await setDark(a, true);
  const from = counts();
  a.send({ type: "probe", module: "key", show: "column", at: 212 });
  expect(await a.next((m) => m.type === "probe")).toEqual({ type: "probe", module: "key", show: "column", at: 212 });
  await Bun.sleep(60); await h.quiet();
  expect(counts()).toEqual(from);
  const shown = await decodeRgb(new Uint8Array(await (await h.http("/shown/key")).arrayBuffer()));
  expect(near(pixel(shown, 212, 100), [255, 255, 255], 80)).toBe(true);
  await setDark(a, false);
  expect(near(pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 212, 100), [255, 255, 255], 80)).toBe(true);
  a.send({ type: "probe", module: "key", show: null });
  await a.next((m) => m.type === "probe");

  // A table of Key windows set while dark: a whole-panel image shows through the new windows once awake.
  a.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, [255, 0, 0]));
  await a.next((m) => m.type === "image");
  await setDark(a, true);
  const again = counts();
  a.send({ type: "windows", module: "key", columns: [[20, 60], [101, 180], [200, 279], [300, 379], [399, 479]], rows: [[0, 74], [97, 174], [196, 271]] });
  expect((await a.next((m) => m.type === "windows")).custom).toBe(true);
  await Bun.sleep(60); await h.quiet();
  expect(counts()).toEqual(again);
  await setDark(a, false);
  const sent = await decodeRgb(h.fake.images("panel").at(-1)!);
  expect(near(pixel(sent, 8, 37), [0, 0, 0])).toBe(true); // void now, by the new table
  expect(near(pixel(sent, 40, 37), [255, 0, 0])).toBe(true);
});

test("dark is never saved, is no undo step and no history message: state.json and a Preset saved while dark hold the look in force", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const a = await h.client();
  a.send({ type: "light", module: "base", colour: "#123456" });
  await a.next((m) => m.type === "history");
  const before = (await h.client()).hello.history;
  await setDark(a, true);
  a.send({ type: "preset", slot: 2, action: "save", name: "In the dark" });
  await a.next((m) => m.type === "preset");
  a.send({ type: "screen", module: "key", brightness: 33 }); // a change while dark is saved as itself
  await a.next((m) => m.type === "history");
  await setDark(a, false);
  await setDark(a, true);
  expect((await a.collect(60)).filter((m) => m.type === "history")).toEqual([]);
  const hello = (await h.client()).hello;
  expect(hello.history.steps.map((s) => s.text)).toEqual([...before.steps.map((s) => s.text), "Key module Screen: brightness 33"]);
  expect(hello.modules.key.screen.brightness).toBe(33);
  expect(hello.modules.base.light).toEqual({ colour: "#123456", brightness: 10, effect: "static" });
  await h.stop(); // while dark
  const state = JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"));
  expect(state.brightness).toEqual({ key: 33, dial: 40 });
  expect(state.lights.base).toEqual([{ colour: "#123456", brightness: 10, effect: "static" }]);
  expect(state.lights.fader.map((l: any) => l.effect)).toEqual(["static", "static", "static", "static", "static"]);
  expect(JSON.stringify(state)).not.toContain("dark");
  const preset = JSON.parse(readFileSync(join(stateDir, "presets", "2.json"), "utf8"));
  expect(preset.snapshot.brightness).toEqual({ key: 40, dial: 40 });
  expect(preset.snapshot.lights.base).toEqual([{ colour: "#123456", brightness: 10, effect: "static" }]);
  // Dark is not kept over a restart.
  h = await boot({ stateDir }); await h.joined();
  expect(((await h.client()).hello as any).dark).toBe(false);
  expect(h.fake.brightness("key")).toBe(33);
});

test("a Module plugged in while dark comes up dark, and is given everything in force on waking", async () => {
  h = await boot({ simulated: true }); await h.joined();
  const a = await h.client();
  a.send({ type: "light", module: "fader", index: 1, colour: "#ff00ff" });
  a.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, [255, 0, 0]));
  await a.next((m) => m.type === "image");
  await h.quiet();
  for (const module of ["key", "fader", "dial"]) { h.hand.unplug(module); await a.next((m) => m.type === "module" && m.module === module && !m.present); }
  await setDark(a, true);
  for (const module of ["key", "fader", "dial"]) { h.hand.plug(module); await a.next((m) => m.type === "module" && m.module === module && m.present); }
  await h.quiet();
  // Each is sent only what makes it dark (and what every join sends first: the mode SET, its GETs).
  expect(since("key", 0, "set")).toEqual(hexes([modeReport("key", true), brightnessReport("key", 1)]));
  expect(since("key", 0, "output")).toEqual(hexes(imageReports("key", await blackKey())));
  expect(since("dial", 0, "output")).toEqual(hexes(imageReports("dial", await blackDial())));
  expect(h.fake.brightness("dial")).toBe(1);
  expect(since("fader", 0, "output")).toEqual(hexes([lightReport("fader", "all", "effect", "off")]));
  expect(h.fake.lights("fader").map((l) => l.effect)).toEqual(["off", "off", "off", "off", "off"]);
  await setDark(a, false);
  expect(h.fake.lights("fader")).toEqual([0, 1, 2, 3, 4].map((i) => ({ colour: i === 1 ? "#ff00ff" : "#ffffff", brightness: 10, effect: "static" })));
  expect(h.fake.brightness("key")).toBe(40);
  expect(h.fake.brightness("dial")).toBe(40);
  expect(near(pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 40, 37), [255, 0, 0])).toBe(true);
  expect(h.fake.images("dial").length).toBe(2); // the black one, then the one in force
});

test("a Service stop while dark hands back as it does when awake: every Light and Screen brightness in force first, then the same hand-back", async () => {
  const run = async (dark: boolean) => {
    h = await boot(); await h.joined();
    const a = await h.client();
    a.send({ type: "light", module: "base", colour: "#00ffff", effect: "breathing" });
    a.send({ type: "light", module: "fader", index: 3, colour: "#ff8800" });
    a.send({ type: "screen", module: "key", brightness: 66 });
    await a.next((m) => m.type === "screen");
    await h.quiet();
    if (dark) await setDark(a, true);
    await h.stop();
    const left = {
      base: h.fake.lights("base"), fader: h.fake.lights("fader"), knob: h.fake.lights("knob"),
      key: h.fake.brightness("key"), dial: h.fake.brightness("dial"), modes: [h.fake.mode("key"), h.fake.mode("dial")],
      lastSets: (["key", "dial"] as const).map((k) => hex(h.fake.received(k).filter((r) => r.type === "set").at(-1)!.bytes, 3)),
      logged: h.logs.includes("handed back"),
    };
    expect(h.fake.violations).toEqual([]);
    h = undefined as unknown as Harness;
    return left;
  };
  const awake = await run(false), dark = await run(true);
  expect(dark).toEqual(awake);
  expect(dark.base[0]).toEqual({ colour: "#00ffff", brightness: 10, effect: "breathing" });
  expect(dark.key).toBe(66);
  expect(dark.modes).toEqual(["hardware", "hardware"]);
  expect(dark.lastSets).toEqual(["03 3a 00", "03 49 00"]);
});

// The Lights go one report per lightIntervalMs to a Module, and a Module that joined in the dark holds nothing that can be
// counted on, so waking it takes a report for every property of every Light that differs: fifteen for a Fader module here.
const COLOURS = ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff"], EFFECTS = ["static", "breathing", "static", "breathing", "static"] as const;
const DIFFERING = [0, 1, 2, 3, 4].map((i) => ({ colour: COLOURS[i]!, brightness: 20 + i * 10, effect: EFFECTS[i]! }));
const SLOW = { lightIntervalMs: 30, handBackWaitMs: 100 };

test("a Service stop while dark waits for every Light it must send again, however many differ: five Fader Lights that all differ are left as a stop while awake leaves them, after a join in the dark too", async () => {
  const run = async (mode: "awake" | "dark" | "joined in the dark") => {
    h = await boot({ simulated: true, timings: SLOW }); await h.joined();
    const a = await h.client();
    DIFFERING.forEach((l, index) => a.send({ type: "light", module: "fader", index, ...l }));
    a.send({ type: "light", module: "knob", index: 1, colour: "#123456", effect: "breathing" });
    a.send({ type: "screen", module: "dial", brightness: 77 });
    await a.next((m) => m.type === "screen");
    await until(() => JSON.stringify(h.fake.lights("fader")) === JSON.stringify(DIFFERING), 3000);
    await h.quiet(100);
    if (mode !== "awake") await setDark(a, true);
    if (mode === "joined in the dark") {
      h.hand.unplug("fader"); await a.next((m) => m.type === "module" && m.module === "fader" && !m.present);
      h.hand.plug("fader"); await a.next((m) => m.type === "module" && m.module === "fader" && m.present);
      await h.quiet(100);
      expect(h.fake.lights("fader").map((l) => l.effect)).toEqual(["off", "off", "off", "off", "off"]);
    }
    await h.stop();
    const left = { fader: h.fake.lights("fader"), knob: h.fake.lights("knob"), base: h.fake.lights("base"), key: h.fake.brightness("key"), dial: h.fake.brightness("dial"), modes: [h.fake.mode("key"), h.fake.mode("dial")] };
    expect(h.fake.violations).toEqual([]);
    h = undefined as unknown as Harness;
    return left;
  };
  const awake = await run("awake");
  expect(awake.fader).toEqual(DIFFERING);
  expect(awake.dial).toBe(77);
  expect(await run("dark")).toEqual(awake);
  expect(await run("joined in the dark")).toEqual(awake);
}, 20_000);

test("a Service stop while awake waits no longer than it did: Lights still going out get handBackWaitMs and no more", async () => {
  h = await boot({ simulated: true, timings: SLOW }); await h.joined();
  const a = await h.client();
  DIFFERING.forEach((l, index) => a.send({ type: "light", module: "fader", index, ...l }));
  await a.next((m) => m.type === "light" && m.index === 4);
  const t0 = performance.now();
  await h.stop();
  const took = performance.now() - t0;
  expect(h.fake.violations).toEqual([]);
  h = undefined as unknown as Harness;
  expect(took).toBeGreaterThanOrEqual(SLOW.handBackWaitMs - 5); // fifteen reports, 30 ms apart, do not all go in 100 ms
  expect(took).toBeLessThan(SLOW.handBackWaitMs + 150); // nowhere near what a stop while dark may wait
});
