// The example Applets that light single LEDs (Beacon and Chase), run from the examples folder beside the real built-ins, over
// the WebSocket and the simulated MasterHub. What they show is read from what the simulated Modules hold: on the open
// firmware each LED's Timeline, start and phase, and its colour at any bus time; on the vendor firmware the Lights.
// Beacon's checks are small scripts in a temporary configuration folder's signals/.
import { afterEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { share } from "../src/leds/timeline";
import type { FakeOptions } from "../src/simulated/fake-masterhub";
import { boot, until, type Harness, type TestClient } from "./harness";

/** The built-in Applets, as the Service ships them, and the examples. */
const BUILTIN = join(import.meta.dir, "../applets");
const EXAMPLES = join(import.meta.dir, "../examples/applets");
const MINE = ["beacon", "chase"];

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

/** A Service with the built-ins and the examples on a MasterHub of that firmware, every Module joined, and a Client. */
async function start(firmware: FakeOptions["firmware"] = "open", configDir?: string): Promise<TestClient> {
  h = await boot({ applets: { builtin: BUILTIN, examples: EXAMPLES }, configDir, fake: { firmware } });
  // On a busy machine a definition can take longer to read than the test timings allow; it is read again, and listed then.
  await until(() => MINE.every((id) => h.logs.findLast((l) => l.startsWith("applets listed: "))!.split(/[ ,]+/).includes(id)), 3000);
  await h.joined();
  return h.client();
}

/** A configuration folder whose signals/ holds a check that passes while the file `<check>.on` is beside it. */
async function configWithCheck(): Promise<{ dir: string; pass(on: boolean): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(dir);
  await mkdir(join(dir, "signals"));
  const file = join(dir, "signals", "mail");
  await writeFile(file, "#!/bin/sh\ntest -e \"$0.on\"\n");
  await chmod(file, 0o755);
  return { dir, pass: (on) => (on ? writeFile(`${file}.on`, "") : rm(`${file}.on`, { force: true })) };
}

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], settings?: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...(settings ? { settings } : {}), id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}
const said = (c: TestClient, placement: string) => c.inbox.filter((m) => m.type === "applet-log" && m.placement === placement).map((m: any) => m.line as string);
/** How many reports and feature calls that Module has received, the link's questions of its bus time (`82` ask) left out: those come now and then by themselves. */
const sentTo = (which: string) => h.fake.received(which).filter((r) => !(r.type === "output" && r.bytes[1] === 0x82 && r.bytes[2] === 0)).length;
const helloLeds = async () => (await h.client()).hello.leds;

test("Beacon and Chase are listed, as examples, with their names, descriptions and settings", async () => {
  const c = await start();
  const beacon = c.hello.applets.find((a) => a.applet === "beacon")!, chase = c.hello.applets.find((a) => a.applet === "chase")!;
  expect(beacon).toMatchObject({ name: "Beacon", example: true, builtin: false, places: { leds: { min: 1, max: 22 } } });
  expect(beacon.description.length).toBeGreaterThan(20);
  expect(beacon.settings).toEqual({
    check: { type: "text", label: expect.any(String) },
    every: { type: "number", label: expect.any(String), default: 60, min: 1, max: 86400 },
    colour: { type: "colour", label: expect.any(String), default: "#ff0000" },
    look: { type: "choice", label: expect.any(String), options: ["steady", "blink", "breathe"], default: "breathe" },
  });
  expect(chase).toMatchObject({ name: "Chase", example: true, builtin: false, places: { leds: { min: 2, max: 40 } } });
  expect(chase.description.length).toBeGreaterThan(20);
  expect(chase.settings).toEqual({
    colour: { type: "colour", label: expect.any(String), default: "#00a0ff" },
    lap: { type: "number", label: expect.any(String), default: 2, min: 0.5, max: 60 },
    tail: { type: "toggle", label: expect.any(String), default: true },
  });
});

test("Chase: one Timeline for all its LEDs and a phase each, so the dot reaches each in turn; nothing runs in the Applet after its start", async () => {
  const c = await start();
  const p = await place(c, "chase", ["knob:0.0", "knob:0.1", "knob:0.2"], { lap: 3, tail: false });
  await until(() => h.fake.ledSources("knob").slice(0, 3).every((s) => s !== null), 3000);
  const held = h.fake.ledSources("knob").slice(0, 3).map((s) => s!);
  expect(new Set(held.map((s) => s.slot)).size).toBe(1); // one Timeline on the Module
  expect(new Set(held.map((s) => s.start)).size).toBe(1);
  // At the bus time of each LED's turn exactly that one is the colour (as it is sent: after the share) and the other two are dark.
  const colour = share("#00a0ff"), began = held[0].start;
  for (let lap = 0; lap < 2; lap++) {
    for (let turn = 0; turn < 3; turn++) {
      for (const into of [0, 500, 999]) {
        const T = (began + lap * 3000 + turn * 1000 + into) >>> 0;
        expect([turn, into, h.fake.leds("knob", T).slice(0, 3)]).toEqual([turn, into, [0, 1, 2].map((i) => (i === turn ? colour : "#000000"))]);
      }
    }
  }
  expect(h.fake.ledSources("knob").slice(3)).toEqual(Array(6).fill(null));
  const told = await helloLeds();
  expect(told.map((l) => l.place)).toEqual(["knob:0.0", "knob:0.1", "knob:0.2"]);
  expect(told[0].show).toEqual({ timeline: { period: 3000, keyframes: [{ at: 0, colour, fade: false }, { at: 1000, colour: "#000000", fade: false }] }, phase: 0, start: 0, placement: p.placement });
  expect(told.map((l) => l.show.phase)).toEqual([0, 2000, 1000]);
  // Nothing more comes from the Applet, and nothing more goes to the Module but the question of its bus time now and then:
  // it runs the dot by itself.
  await until(() => c.inbox.filter((m) => m.type === "led").length === 3);
  const [leds, sent] = [c.inbox.filter((m) => m.type === "led").length, sentTo("knob")];
  await Bun.sleep(300);
  expect([c.inbox.filter((m) => m.type === "led").length, sentTo("knob")]).toEqual([leds, sent]);
  expect(said(c, p.placement)).toEqual([]);
});

test("Chase with a tail: the dot fades out over two LEDs' worth of the lap", async () => {
  const c = await start();
  const places = Array.from({ length: 8 }, (_, i) => `fader:1.${i}`);
  await place(c, "chase", places, { lap: 4, colour: "#ff0000" });
  await until(() => h.fake.ledSources("fader").slice(8, 16).every((s) => s !== null), 3000);
  const told = (await helloLeds())[0].show;
  expect(told.timeline).toEqual({ period: 4000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 1000, colour: "#000000", fade: true }] });
  const began = h.fake.ledSources("fader")[8]!.start;
  // as the dot reaches LED 3 (three eighths of a lap in), LED 2 behind it is half faded, and the rest are dark
  const at = h.fake.leds("fader", (began + 1500) >>> 0).slice(8, 16);
  expect(at).toEqual(["#000000", "#000000", "#7f0000", "#ff0000", "#000000", "#000000", "#000000", "#000000"]);
});

test("Chase across two Modules: the two LEDs' turns are half a lap apart on one bus time", async () => {
  const c = await start();
  await place(c, "chase", ["base.0", "knob:1.0"], { lap: 1, tail: false, colour: "#00ff00" });
  await until(() => h.fake.ledSources("base")[0] !== null && h.fake.ledSources("knob")[3] !== null, 3000);
  const [base, knob] = [h.fake.ledSources("base")[0]!, h.fake.ledSources("knob")[3]!];
  expect(knob.start).toBe(base.start); // the Modules of one MasterHub share its bus time
  expect([base.phase % 1000, knob.phase]).toEqual([0, 500]);
  for (const [into, lit] of [[100, "base"], [400, "base"], [600, "knob"], [900, "knob"], [1100, "base"], [1600, "knob"]] as const) {
    const T = (base.start + into) >>> 0;
    expect([into, h.fake.leds("base", T)[0], h.fake.leds("knob", T)[3]]).toEqual([into, lit === "base" ? "#00ff00" : "#000000", lit === "knob" ? "#00ff00" : "#000000"]);
  }
});

test("Chase is refused fewer than two LEDs, and anything that is no LED", async () => {
  const c = await start();
  const refused = async (places: string[]) => {
    c.send({ type: "place", applet: "chase", places, id: "r" });
    return (await c.next((m) => m.type === "error" && m.id === "r", 3000)).message;
  };
  expect(await refused(["base.0"])).toBe("chase cannot go on base.0: it takes 2 to 40 LEDs, got 1");
  expect(await refused(["base.0", "base.1", "knob:0"])).toBe("chase cannot go on base.0, base.1, knob:0: it takes no Knobs, got 1");
});

test("Beacon: its LEDs play the look while the check passes, and are their Lights again within one `every` of its failing", async () => {
  const check = await configWithCheck();
  await check.pass(true);
  const c = await start("open", check.dir);
  const p = await place(c, "beacon", ["base.7", "knob:2.1"], { check: "mail", every: 1, colour: "#00ff00" });
  await until(() => h.fake.ledSources("base")[7] !== null && h.fake.ledSources("knob")[7] !== null, 3000);
  const breathe = { period: 3000, keyframes: [{ at: 0, colour: "#000000", fade: true }, { at: 1500, colour: "#00ff00", fade: true }] };
  expect(await helloLeds()).toEqual([
    { place: "knob:2.1", show: { timeline: breathe, phase: 0, start: 0, placement: p.placement } },
    { place: "base.7", show: { timeline: breathe, phase: 0, start: 0, placement: p.placement } },
  ]);
  const began = h.fake.ledSources("base")[7]!.start;
  expect(h.fake.leds("base", (began + 750) >>> 0)[7]).toBe("#007f00"); // half way up
  expect(h.fake.leds("knob", (began + 1500) >>> 0)[7]).toBe("#00ff00");
  expect(h.fake.leds("knob", (began + 3000) >>> 0)[7]).toBe("#000000");
  // while it goes on passing nothing is sent again
  const sent = sentTo("base");
  await Bun.sleep(1200);
  expect(sentTo("base")).toBe(sent);
  await check.pass(false);
  await until(() => h.fake.ledSources("base")[7] === null && h.fake.ledSources("knob")[7] === null, 3000);
  expect(await helloLeds()).toEqual([]);
  await check.pass(true);
  await until(() => h.fake.ledSources("base")[7] !== null, 3000);
  expect(said(c, p.placement)).toEqual([]);
});

test("Beacon's looks: steady is a Timeline of one keyframe, blink is the colour and dark by turns", async () => {
  const check = await configWithCheck();
  await check.pass(true);
  const c = await start("open", check.dir);
  const one = await place(c, "beacon", ["base.0"], { check: "mail", look: "steady" });
  const two = await place(c, "beacon", ["base.1"], { check: "mail", look: "blink", colour: "#ffffff" });
  await until(() => h.fake.ledSources("base")[0] !== null && h.fake.ledSources("base")[1] !== null, 3000);
  expect(await helloLeds()).toEqual([
    { place: "base.0", show: { timeline: { period: 1, keyframes: [{ at: 0, colour: "#ff0000", fade: false }] }, phase: 0, start: 0, placement: one.placement } },
    { place: "base.1", show: { timeline: { period: 1000, keyframes: [{ at: 0, colour: "#6e6e6e", fade: false }, { at: 500, colour: "#000000", fade: false }] }, phase: 0, start: 0, placement: two.placement } },
  ]);
  expect(h.fake.leds("base")[0]).toBe("#ff0000");
});

test("Beacon with no check named, or one that is no file's name, says so as Signal does and shows nothing", async () => {
  const check = await configWithCheck();
  const c = await start("open", check.dir);
  const none = await place(c, "beacon", ["base.0"]);
  const path = await place(c, "beacon", ["base.1"], { check: "../mail" });
  const gone = await place(c, "beacon", ["base.2"], { check: "nothing", every: 1 });
  await until(() => said(c, none.placement).length === 1 && said(c, path.placement).length === 1 && said(c, gone.placement).length === 1, 3000);
  expect(said(c, none.placement)).toEqual([`no check is named: name an executable file in ${join(check.dir, "signals")}`]);
  expect(said(c, path.placement)).toEqual(['check "../mail" refused: a check is named by a file in signals/, in letters, digits, ".", "_" and "-" only']);
  expect(said(c, gone.placement)).toEqual([`check "nothing": there is no executable file ${join(check.dir, "signals", "nothing")}`]);
  await Bun.sleep(1200); // another run of the check that is not there: said once
  expect(said(c, gone.placement)).toHaveLength(1);
  expect(await helloLeds()).toEqual([]);
  expect((await h.client()).hello.placements.map((p) => p.state)).toEqual(["running", "running", "running"]);
});

test("Beacon on the vendor firmware: the Base's Light is steady in the colour after the share while the check passes, and the hand-set Light when it fails", async () => {
  const check = await configWithCheck();
  await check.pass(true);
  const c = await start("vendor", check.dir);
  const hand = h.fake.lights("base")[0];
  expect(hand).toEqual({ colour: "#ffffff", brightness: 10, effect: "static" });
  await place(c, "beacon", ["base.7"], { check: "mail", every: 1, colour: "#ffff00" });
  await until(() => h.fake.lights("base")[0].colour === "#a5a500", 3000);
  expect(h.fake.lights("base")[0]).toEqual({ colour: "#a5a500", brightness: 10, effect: "static" });
  expect((await h.client()).hello.shown.lights).toEqual([{ place: "base", light: { colour: "#a5a500", brightness: 10, effect: "static" } }]);
  await check.pass(false);
  await until(() => h.fake.lights("base")[0].colour === "#ffffff", 3000);
  expect(h.fake.lights("base")[0]).toEqual(hand);
  expect((await h.client()).hello.shown.lights).toEqual([]);
});
