// Places and Applets across Modules: a Place is named by its Module (`key2:3`, `fader2:0`, `dial2`), a Placement may hold
// Places on any Modules but its Keys are all on one Key module, each Place in ctx says its Module, and a stored Placement on a
// Module the Service does not know is kept, `missing`, until that Module is seen.
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, FIXTURE_APPLETS, until, type Harness, type TestClient } from "./harness";
import type { Kind } from "../src/messages";
import { byPlace, fits, parsePlace, placesOf } from "../src/places";
import { decodeRgb, near, pixel } from "./jpeg-shape";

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

const applets = { builtin: FIXTURE_APPLETS, examples: join(import.meta.dir, "fixtures/applets-many") };
const ALL: Kind[] = ["base", "key", "fader", "knob", "dial"];
const TWO: Kind[] = [...ALL, "key", "fader", "knob", "dial"];
const RED: [number, number, number] = [255, 0, 0], BLACK: [number, number, number] = [0, 0, 0];

/** Places an Applet and resolves to its `placement` message. */
async function place(c: TestClient, applet: string, places: string[], settings: object = {}): Promise<any> {
  c.send({ type: "place", applet, places, settings, id: "p" });
  return c.next((m) => (m.type === "placement" || m.type === "error") && m.id === "p", 5000);
}
const line = (c: TestClient, text: string | RegExp) => c.next((m) => m.type === "applet-log" && (typeof text === "string" ? m.line === text : text.test(m.line)), 5000);
const refusal = async (c: TestClient, applet: string, places: string[]) => (await place(c, applet, places)).message;
/** The colour at the centre of Key 0's window in what a Key module's Screen shows. */
const key0 = async (module: string) => pixel(await decodeRgb(new Uint8Array(await (await h.http(`/shown/${module}`)).arrayBuffer())), 41, 37);
/** Until Key 0 of that Key module shows that colour, in what the Service says its Screen shows and in the last picture the Module was sent. */
async function key0Shows(module: string, serial: string, rgb: [number, number, number], ms = 3000): Promise<void> {
  const end = performance.now() + ms;
  for (;;) {
    const sent = h.fake.images(serial).at(-1);
    if (sent && near(pixel(await decodeRgb(sent), 41, 37), rgb) && near(await key0(module), rgb)) return;
    if (performance.now() > end) throw new Error(`Key 0 of ${module} does not show ${rgb} within ${ms} ms`);
    await Bun.sleep(5);
  }
}

test("a Place name is a Module's name, with an index for a Key, Fader or Knob; Place order is by kind, then Module, then index", () => {
  expect(parsePlace("key2:14")).toEqual({ name: "key2:14", module: "key2", kind: "key", index: 14 });
  expect(parsePlace("fader3:0")).toEqual({ name: "fader3:0", module: "fader3", kind: "fader", index: 0 });
  expect(parsePlace("dial2")).toEqual({ name: "dial2", module: "dial2", kind: "dial", index: 0 });
  expect(parsePlace("base")).toEqual({ name: "base", module: "base", kind: "base", index: 0 });
  for (const no of ["key2", "key2:15", "key1:0", "key:01", "fader2:5", "knob2:3", "dial2:0", "base:0", "key2:", ":3", "key2:-1", "roller", "roller:2", "roller2:2", "key 2:0", 7]) expect(parsePlace(no)).toBeUndefined();
  expect(parsePlace("roller2:1")).toEqual({ name: "roller2:1", module: "roller2", kind: "roller", index: 1 }); // two rollers on each Roller module
  expect(placesOf("knob2")).toEqual(["knob2:0", "knob2:1", "knob2:2"]);
  expect(placesOf("roller")).toEqual(["roller:0", "roller:1"]);
  expect(placesOf("dial3")).toEqual(["dial3"]);
  expect(["base2", "dial", "fader2:0", "key2:1", "knob:2", "key:10", "key:2", "fader:4", "base", "key2:0"].sort(byPlace))
    .toEqual(["key:2", "key:10", "key2:0", "key2:1", "fader:4", "fader2:0", "knob:2", "dial", "base", "base2"]);
});

test("fits: Keys on one Key module only, Faders and Knobs from any, at most one Dial and one Base", () => {
  const spec = { keys: { min: 0, max: 15, shape: "block" as const }, faders: { min: 0, max: 10 }, knobs: { min: 0, max: 6 }, dial: "optional" as const, base: true };
  expect(fits(spec, ["key2:0", "key2:1", "fader:0", "fader2:0", "fader3:4", "knob2:1", "dial2", "base3"])).toBeUndefined();
  expect(fits(spec, ["key:0", "key2:1", "base"])).toBe("its Keys must all be on one Key module, not on key and key2");
  expect(fits(spec, ["key2:0", "key2:6", "base"])).toBe("its Keys must make a filled rectangle"); // the shape is asked of the one Key module
  expect(fits(spec, ["dial", "dial2", "base"])).toBe("it takes one Dial at most, got 2");
  expect(fits(spec, ["base", "base2"])).toBe("it takes one Base at most, got 2");
  expect(fits(spec, ["key2:0"])).toBe("it needs the Base");
});

test("a Placement across two Fader modules and two Knob modules: ctx names each Place's Module, in the order given, and each Control and Light is its own Module's", async () => {
  h = await boot({ applets, fake: { modules: TWO } });
  await h.joined(9);
  const c = await h.client();
  const p = await place(c, "where", ["fader2:1", "fader:0", "knob2:0", "knob:2", "dial2", "base"]);
  expect(p).toMatchObject({ type: "placement", places: ["fader2:1", "fader:0", "knob2:0", "knob:2", "dial2", "base"], state: "running" });
  await line(c, 'places {"keys":[],"faders":["fader2:1","fader:0"],"knobs":["knob2:0","knob:2"],"dial":"dial2","base":"base"}');

  h.hand.fader(1, 63, "fader2");
  await line(c, "fader2:1 at 63");
  expect(await c.next((m) => m.type === "shown" && m.place === "fader2:1")).toMatchObject({ light: { colour: "#00ff00", effect: "static" } });
  await until(() => h.fake.lights("FAKE-fader-2")[1].colour === "#00ff00");
  expect(h.fake.lights("FAKE-fader")[1].colour).toBe("#ffffff"); // the first Fader module's Fader 1 is not this Placement's
  h.hand.fader(1, 20, "fader"); // nor are its moves
  h.hand.fader(0, 7, "fader");
  await line(c, "fader:0 at 7");
  h.hand.turnKnob(0, 1, "knob2");
  await line(c, "knob2:0 turn 1");
  h.hand.pressDial(true, "dial2");
  await line(c, "dial2 down");
  h.hand.pressDial(true, "dial"); // the first Dial is not held
  h.hand.turnKnob(2, -1, "knob");
  await line(c, "knob:2 turn -1");
  const heard = c.inbox.filter((m) => m.type === "applet-log").map((m: any) => m.line);
  expect(heard.filter((l: string) => l.includes("fader:1") || l === "dial down")).toEqual([]);

  // A Module going tells only the Places on it.
  h.fake.unplug("FAKE-fader-2");
  await line(c, "present fader2 false");
  h.fake.plug("fader", "FAKE-fader-2");
  await line(c, "present fader2 true");
  expect(c.inbox.filter((m) => m.type === "applet-log" && /^present (fader|knob|dial2|base) /.test((m as any).line))).toEqual([]);
  // What the Placement showed is put back on the Module as it joins.
  await until(() => h.fake.lights("FAKE-fader-2")[1].colour === "#00ff00");
});

test("Keys on two Key modules are refused; a Placement on the second Key module draws on that Screen alone and hears its Keys alone", async () => {
  h = await boot({ applets, fake: { modules: TWO } });
  await h.joined(9);
  const c = await h.client();
  expect(await refusal(c, "solid", ["key:0", "key2:1"])).toBe("solid cannot go on key:0, key2:1: its Keys must all be on one Key module, not on key and key2");
  expect(await refusal(c, "solid", ["dial", "dial2"])).toBe("solid cannot go on dial, dial2: it takes one Dial at most, got 2");
  expect(await refusal(c, "solid", ["key3:0"])).toBe("there is no Module key3");
  expect(await refusal(c, "solid", ["key2:15"])).toBe("key2:15 is not a Place");

  const second = await place(c, "solid", ["key2:1", "key2:0"], { colour: "#ff0000" });
  expect(second).toMatchObject({ places: ["key2:0", "key2:1"], state: "running" }); // its Keys in index order
  const first = await place(c, "where", ["key:0", "key:1"]);
  await line(c, 'places {"keys":["key:0","key:1"],"faders":[],"knobs":[],"dial":null,"base":null}');
  await key0Shows("key2", "FAKE-key-2", RED);
  expect(near(await key0("key"), BLACK)).toBe(true);
  expect(near(pixel(await decodeRgb(h.fake.images("FAKE-key").at(-1)!), 41, 37), BLACK)).toBe(true);

  // The same Key index on each Module is another Place, with another holder.
  h.hand.key(0, true, "key");
  await line(c, "key:0 down");
  expect(await c.next((m) => m.type === "key")).toEqual({ type: "key", module: "key", index: 0, down: true });
  h.hand.key(0, true, "key2");
  expect(await c.next((m) => m.type === "key")).toEqual({ type: "key", module: "key2", index: 0, down: true });
  h.hand.key(0, false, "key");
  await line(c, "key:0 up");
  expect(c.inbox.filter((m) => m.type === "applet-log" && (m as any).placement === first.placement).map((m: any) => m.line)).toEqual([]); // key2's press never reached it

  // A Place is held once, whichever Module it is on.
  expect(await refusal(c, "solid", ["key2:1"])).toBe(`key2:1 is held by solid (${second.placement})`);
  expect((await place(c, "solid", ["key:2", "dial2"])).state).toBe("running");
});

test("neighbours look only within the Key module: the same Key on another Key module is nobody's neighbour", async () => {
  h = await boot({ applets, fake: { modules: TWO } });
  await h.joined(9);
  const c = await h.client();
  const a = await place(c, "echo", ["key:0"]);
  await line(c, 'neighbours {"0":{}}');
  await place(c, "solid", ["key2:1", "key2:5"]); // beside Key 0, but on the other Key module
  const b = await place(c, "echo", ["key2:0"]);
  await c.next((m) => m.type === "applet-log" && m.placement === b.placement && /^neighbours \{"0":\{"right":\{.*"applet":"solid"\},"down":\{.*"applet":"solid"\}\}\}$/.test(m.line), 5000);
  const s = await place(c, "solid", ["key:1"]);
  expect((await c.next((m) => m.type === "applet-log" && m.placement === a.placement && m.line.startsWith("neighbours "), 5000)).line)
    .toBe(`neighbours {"0":{"right":{"placement":"${s.placement}","applet":"solid"}}}`);
  expect(c.inbox.filter((m) => m.type === "applet-log" && (m as any).placement === a.placement && (m as any).line.startsWith("neighbours"))).toEqual([]); // told once, of its own Key module's change only
});

test("a stored Placement on a Module the Service does not know is kept and missing, holds its Places, and runs once that Module is seen", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "mh-places-"));
  dirs.push(stateDir);
  h = await boot({ applets, stateDir, fake: { modules: ALL } });
  await h.joined();
  let c = await h.client();
  c.send({ type: "light", module: "base", brightness: 11 });
  await c.next((m) => m.type === "light");
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  // The state as a Service that had a second Key module left it, on a machine whose names file is gone.
  const state = JSON.parse(await Bun.file(join(stateDir, "state.json")).text());
  state.placements = [{ id: "aa11bb22", applet: "solid", places: ["key2:0", "key2:1"], settings: { colour: "#ff0000" }, pinned: false }];
  await writeFile(join(stateDir, "state.json"), JSON.stringify(state));

  h = await boot({ applets, stateDir, fake: { modules: ALL } });
  await h.joined();
  c = await h.client();
  expect(Object.keys(c.hello.modules)).toEqual(["base", "key", "fader", "knob", "dial", "roller"]);
  await until(() => h.logs.some((l) => l.startsWith("applets listed")));
  const told = (await h.client()).hello.placements;
  expect(told).toEqual([{ placement: "aa11bb22", applet: "solid", places: ["key2:0", "key2:1"], settings: { colour: "#ff0000" }, pinned: false, state: "missing", error: "there is no Module key2" }]);
  expect(await refusal(c, "solid", ["key2:1"])).toBe("there is no Module key2");
  // It is kept through a save.
  c.send({ type: "light", module: "base", brightness: 12 });
  await until(() => JSON.parse(require("node:fs").readFileSync(join(stateDir, "state.json"), "utf8")).lights.base[0].brightness === 12, 3000);
  expect(JSON.parse(await Bun.file(join(stateDir, "state.json")).text()).placements).toEqual(state.placements);

  // A second Key module is plugged in: it is named key2, and the Placement runs on it.
  h.fake.add("key");
  expect(await c.next((m) => m.type === "module", 3000)).toMatchObject({ module: "key2", present: true });
  expect(await c.next((m) => m.type === "placement", 3000)).toMatchObject({ placement: "aa11bb22", state: "running", error: null });
  await line(c, "started: key2 is known now");
  await key0Shows("key2", "FAKE-key-2", RED);
});
