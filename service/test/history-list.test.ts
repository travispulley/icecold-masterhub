// The history list over the WebSocket: every undo step has words, written by the Service when the step is made, and the colour
// before and after where it changed one; `history`, alone and in `hello`, lists the steps and says how many are in force.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, FIXTURE_APPLETS, type Harness, type TestClient } from "./harness";
import { solidPng } from "./jpeg-shape";

let h: Harness;
afterEach(async () => {
  if (!h) return;
  try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; }
});

// An Applet of a person's own, outside the repo: it loads Preset 1 (slot 0) when its Key goes down.
let own: string;
beforeAll(() => {
  own = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  writeFileSync(join(own, "loader.ts"), `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Loader", places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    ctx.keys[0].on("down", () => { void ctx.presets.load(0).catch(() => {}); });
    ctx.log("started");
  },
});
`);
});
afterAll(() => rmSync(own, { recursive: true, force: true }));

const RED: [number, number, number] = [220, 0, 0];
const when = expect.any(Number);
const isHistory = (m: any) => m.type === "history";
const nextHistory = (c: TestClient) => c.next(isHistory, 3000);
/** The newest step of the next `history`. */
const newest = async (c: TestClient) => (await nextHistory(c)).steps.at(-1);
/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;
const knob1 = (patch: object, gesture?: string) => ({ type: "light", module: "knob", index: 1, ...patch, ...(gesture === undefined ? {} : { gesture }) });

async function save(c: TestClient, slot: number, name?: string): Promise<any> {
  c.send({ type: "preset", slot, action: "save", ...(name === undefined ? {} : { name }) });
  return c.next((m) => m.type === "preset" && m.slot === slot);
}

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], more: object = {}): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...more, id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

/** The design's three steps: Fader 2's colour, a Key 7 image, and the Preset `Night` (saved first, as things were) loaded. */
async function threeSteps(c: TestClient): Promise<any> {
  await save(c, 0, "Night");
  c.send({ type: "light", module: "fader", index: 2, colour: "#ff8800" });
  await nextHistory(c);
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  await nextHistory(c);
  c.send({ type: "preset", slot: 0, action: "load" });
  return nextHistory(c);
}
const THREE = [
  { text: "Fader 2 Light: colour", from: "#ffffff", to: "#ff8800", when },
  { text: "Key 7: image set", when },
  { text: "Loaded Preset Night", when },
];

test("history lists every step in words, with its colours and when it was made, and hello says the same", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  expect(c.hello.history).toEqual({ undo: 0, redo: 0, at: 0, steps: [] });
  await save(c, 0, "Night");
  const t0 = Date.now();
  c.send({ type: "light", module: "fader", index: 2, colour: "#ff8800" });
  const first = await nextHistory(c);
  const t1 = Date.now();
  expect(first).toEqual({ type: "history", undo: 1, redo: 0, at: 1, steps: [THREE[0]] });
  expect(first.steps[0].when).toBeGreaterThanOrEqual(t0);
  expect(first.steps[0].when).toBeLessThanOrEqual(t1);
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  expect(await nextHistory(c)).toEqual({ type: "history", undo: 2, redo: 0, at: 2, steps: THREE.slice(0, 2) });
  c.send({ type: "preset", slot: 0, action: "load" });
  const last = await nextHistory(c);
  expect(last).toEqual({ type: "history", undo: 3, redo: 0, at: 3, steps: THREE });
  expect(last.steps[0].when).toBe(first.steps[0].when); // a step's time is written once
  expect(last.steps.map((s: any) => s.when)).toEqual([...last.steps.map((s: any) => s.when)].sort((x, y) => x - y));
  const { type: _type, ...told } = last;
  expect((await h.client()).hello.history).toEqual(told);
});

test("each kind of step has its words", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "screen", module: "key", brightness: 60 });
  expect(await newest(c)).toEqual({ text: "Key module Screen: brightness 60", when });
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  expect(await newest(c)).toEqual({ text: "Key 7: image set", when });
  c.send({ type: "nudge", module: "key", index: 7, x: 2, y: -1 });
  expect(await newest(c)).toEqual({ text: "Key 7: nudged to 2, -1", when });
  c.image({ type: "image", module: "key", index: 7 }, new Uint8Array());
  expect(await newest(c)).toEqual({ text: "Key 7: image cleared", when });
  c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, RED));
  expect(await newest(c)).toEqual({ text: "Whole-panel image set", when });
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, RED));
  expect(await newest(c)).toEqual({ text: "Dial image set", when });
  c.send({ type: "light", module: "knob", index: 0, effect: "breathing" });
  expect(await newest(c)).toEqual({ text: "Knob 0 Light: effect breathing", when });
  c.send({ type: "light", module: "fader", colour: "#00ff00", brightness: 20 });
  expect(await newest(c)).toEqual({ text: "Fader module Lights: colour, brightness", from: "#ffffff", to: "#00ff00", when });

  const p = await place(c, "solid", ["key:3"], { settings: { colour: "#ff0000" } });
  expect(await newest(c)).toEqual({ text: "Placed Solid on Key 3", when });
  c.send({ type: "placement", placement: p.placement, settings: { colour: "#0000ff" } });
  expect(await newest(c)).toEqual({ text: "Solid on Key 3: settings", from: "#ff0000", to: "#0000ff", when });
  c.send({ type: "placement", placement: p.placement, places: ["key:4"] });
  expect(await newest(c)).toEqual({ text: "Solid on Key 4: moved", when });
  c.send({ type: "placement", placement: p.placement, remove: true });
  expect(await newest(c)).toEqual({ text: "Removed Solid from Key 4", when });
  await place(c, "solid", ["fader:0", "key:8", "key:3"]);
  expect(await newest(c)).toEqual({ text: "Placed Solid on Key 3 +2", when });

  expect(await save(c, 2)).toMatchObject({ name: "Preset 3" }); // saved with no name
  c.send({ type: "screen", module: "dial", brightness: 70 });
  expect(await newest(c)).toEqual({ text: "Dial module Screen: brightness 70", when });
  c.send({ type: "preset", slot: 2, action: "load" });
  const last = await nextHistory(c);
  expect(last.steps.at(-1)).toEqual({ text: "Loaded Preset 3", when });
  expect(last).toMatchObject({ undo: 15, redo: 0, at: 15 });
  expect(last.steps.length).toBe(15);
});

test("a step on a second Module of its kind begins with that Module's name", async () => {
  h = await boot({ fake: { modules: ["base", "key", "fader", "knob", "dial", "key"] } });
  await h.joined(6);
  const c = await h.client();
  c.image({ type: "image", module: "key2", index: 7 }, await solidPng(72, 72, RED));
  expect(await newest(c)).toEqual({ text: "key2 Key 7: image set", when });
  c.send({ type: "screen", module: "key2", brightness: 60 });
  expect(await newest(c)).toEqual({ text: "key2 Key module Screen: brightness 60", when });
  await place(c, "solid", ["key2:3"]);
  expect(await newest(c)).toEqual({ text: "Placed Solid on key2 Key 3", when });
});

test("what is no step gets no row: a probe, a write that changes nothing, a Preset save and clear, a Pinned Placement", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  const { type: _type, ...before } = await nextHistory(c);
  const unchanged = async () => {
    expect((await c.collect(40)).filter(isHistory)).toEqual([]);
    expect((await h.client()).hello.history).toEqual(before);
  };
  c.send({ type: "probe", module: "key", show: "column", at: 5 });
  await c.next((m) => m.type === "probe");
  await unchanged();
  c.send({ type: "probe", module: "key", show: null });
  await c.next((m) => m.type === "probe");
  await unchanged();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000", id: "again" }); // the same colour again
  await c.next((m) => m.id === "again");
  await unchanged();
  await save(c, 1, "Kept");
  await unchanged();
  c.send({ type: "preset", slot: 1, action: "clear" });
  await c.next((m) => m.type === "preset" && m.name === null);
  await unchanged();
  const p = await place(c, "solid", ["key:3"], { pinned: true });
  await unchanged();
  c.send({ type: "placement", placement: p.placement, settings: { colour: "#0000ff" }, id: "s" });
  await c.next((m) => m.type === "placement" && m.id === "s");
  await unchanged();
  c.send({ type: "placement", placement: p.placement, remove: true, id: "r" });
  await c.next((m) => m.type === "placement" && m.id === "r");
  await unchanged();
});

test("undo and redo keep the words: the steps stay in their order, and a new write drops the undone ones", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const three = await threeSteps(c);
  expect(three).toEqual({ type: "history", undo: 3, redo: 0, at: 3, steps: THREE });
  c.send({ type: "undo", id: "u" });
  expect(await nextHistory(c)).toEqual({ ...three, undo: 2, redo: 1, at: 2, id: "u" }); // the same three, the times too
  c.send({ type: "undo" });
  expect(await nextHistory(c)).toEqual({ ...three, undo: 1, redo: 2, at: 1 });
  c.send({ type: "redo" });
  expect(await nextHistory(c)).toEqual({ ...three, undo: 2, redo: 1, at: 2 });
  c.send({ type: "screen", module: "dial", brightness: 70 });
  expect(await nextHistory(c)).toEqual({ type: "history", undo: 3, redo: 0, at: 3, steps: [three.steps[0], three.steps[1], { text: "Dial module Screen: brightness 70", when }] });
});

test("a gesture is one row, told again with each write that changes it: the first write's before and time, the last write's words and after", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const rows = [
    [{ colour: "#ff0000" }, { text: "Knob 1 Light: colour", from: "#ffffff", to: "#ff0000" }],
    [{ colour: "#00ff00" }, { text: "Knob 1 Light: colour", from: "#ffffff", to: "#00ff00" }],
    [{ brightness: 50 }, { text: "Knob 1 Light: colour, brightness", from: "#ffffff", to: "#00ff00" }],
    [{ colour: "#ffffff" }, { text: "Knob 1 Light: brightness 50" }], // the colour is back where it began: no colours
  ] as const;
  let made: number | undefined;
  for (const [patch, row] of rows) {
    a.send(knob1(patch, "g"));
    for (const c of [a, b]) {
      await c.next((m) => m.type === "light");
      const got = (await c.collect(30)).filter(isHistory); // exactly one for this write
      expect(got).toEqual([{ type: "history", undo: 1, redo: 0, at: 1, steps: [{ ...row, when }] }]);
      made ??= got[0].steps[0].when;
      expect(got[0].steps[0].when).toBe(made); // the time is the first write's
    }
  }
  a.send({ ...knob1({ colour: "#ffffff" }, "g"), id: "again" }); // the last write again: an echo, and nothing new to tell
  expect(await a.next((m) => m.id === "again")).toMatchObject({ type: "light", colour: "#ffffff", brightness: 50 });
  expect((await a.collect(30)).filter(isHistory)).toEqual([]);
  expect((await b.collect(10)).filter(isHistory)).toEqual([]);

  // A second gesture that ends where it began keeps its row, with the words of its last write and no colours.
  a.send(knob1({ colour: "#ff0000" }, "g2"));
  expect(await nextHistory(a)).toMatchObject({ undo: 2, steps: [{ text: "Knob 1 Light: brightness 50" }, { text: "Knob 1 Light: colour", from: "#ffffff", to: "#ff0000" }] });
  a.send(knob1({ colour: "#ffffff" }, "g2"));
  const last = await nextHistory(a);
  expect(last).toEqual({ type: "history", undo: 2, redo: 0, at: 2, steps: [{ text: "Knob 1 Light: brightness 50", when }, { text: "Knob 1 Light: colour", when }] });
  const { type: _type, ...told } = last;
  expect((await h.client()).hello.history).toEqual(told);
});

test("a step made by another Client, or by an Applet, is told to every Client in the same words, and to one that connects later", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } }); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  await save(a, 0, "Night");
  a.send({ type: "light", module: "base", colour: "#ff0000" });
  for (const c of [a, b]) await nextHistory(c);
  for (const c of [a, b]) c.inbox.splice(0);

  b.send({ type: "preset", slot: 0, action: "load", id: "l" }); // another Client's load
  const [toA, toB] = [await nextHistory(a), await nextHistory(b)];
  expect(toA).toEqual({ type: "history", undo: 2, redo: 0, at: 2, steps: [{ text: "Base Light: colour", from: "#ffffff", to: "#ff0000", when }, { text: "Loaded Preset Night", when }] });
  expect(toB).toEqual({ ...toA, id: "l" }); // the same steps, the times too; the id on its sender's copy only

  b.send({ type: "undo", id: "u" }); // another Client's undo
  expect(await nextHistory(a)).toEqual({ ...toA, undo: 1, redo: 1, at: 1 });
  expect(await nextHistory(b)).toEqual({ ...toA, undo: 1, redo: 1, at: 1, id: "u" });

  // An Applet's load has no writer at all. Its Placement is Pinned, so placing it is no step.
  const p = await place(a, "loader", ["key:3"], { pinned: true });
  await a.next((m) => m.type === "applet-log" && m.placement === p.placement && m.line === "started", 3000);
  a.send({ type: "light", module: "knob", index: 0, brightness: 30 }); // something changed, so the load is a step
  for (const c of [a, b]) await nextHistory(c);
  for (const c of [a, b]) c.inbox.splice(0);
  h.fake.input("key", keysDown(3));
  const want = {
    type: "history", undo: 3, redo: 0, at: 3,
    steps: [{ text: "Base Light: colour", from: "#ffffff", to: "#ff0000", when }, { text: "Knob 0 Light: brightness 30", when }, { text: "Loaded Preset Night", when }],
  };
  const fromApplet = await nextHistory(a);
  expect(fromApplet).toEqual(want); // no id
  expect(await nextHistory(b)).toEqual(fromApplet);
  for (const c of [a, b]) expect((await c.collect(30)).filter(isHistory)).toEqual([]); // one to each
  const { type: _type, ...told } = fromApplet;
  expect((await h.client()).hello.history).toEqual(told);
});

test("a gesture id that goes on to another Control begins a new step there: each row names its own Control, and an undo takes back that one alone", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 0, colour: "#aa0000", gesture: "g2" });
  expect(await nextHistory(c)).toMatchObject({ undo: 1, steps: [{ text: "Knob 0 Light: colour", from: "#ffffff", to: "#aa0000" }] });
  c.send({ type: "light", module: "knob", index: 2, colour: "#00aa00", gesture: "g2" });
  expect((await nextHistory(c)).steps).toMatchObject([{ text: "Knob 0 Light: colour", to: "#aa0000" }, { text: "Knob 2 Light: colour", from: "#ffffff", to: "#00aa00" }]);
  c.send({ type: "light", module: "knob", index: 2, colour: "#00bb00", gesture: "g2" }); // the same Control: its step goes on
  expect((await nextHistory(c)).steps).toMatchObject([{ text: "Knob 0 Light: colour" }, { text: "Knob 2 Light: colour", from: "#ffffff", to: "#00bb00" }]);
  c.send({ type: "light", module: "knob", colour: "#0000cc", gesture: "g2" }); // every Light of the Module is another thing than one of them
  expect((await nextHistory(c)).steps.map((s: any) => s.text)).toEqual(["Knob 0 Light: colour", "Knob 2 Light: colour", "Knob module Lights: colour"]);
  c.send({ type: "screen", module: "key", brightness: 33, gesture: "g2" }); // and a Screen another than a Light
  expect(await nextHistory(c)).toMatchObject({ undo: 4, steps: [{}, {}, {}, { text: "Key module Screen: brightness 33" }] });
  c.send({ type: "undo", steps: 2 });
  await nextHistory(c);
  expect((await h.client()).hello.modules.knob.knobs.map((k: any) => k.light.colour)).toEqual(["#aa0000", "#ffffff", "#00bb00"]);
});

test("forgetting a Module takes its steps out of the list: a step that changed nothing but what was kept under that name is gone, the others stay and still work", async () => {
  h = await boot({ simulated: true, fake: { modules: ["base", "key", "fader", "knob", "dial", "key"] } });
  await h.joined(6);
  const c = await h.client(), other = await h.client();
  c.image({ type: "image", module: "key2", index: 7 }, await solidPng(72, 72, RED));
  await nextHistory(c);
  c.send({ type: "light", module: "knob", index: 1, colour: "#445566" });
  await nextHistory(c);
  c.send({ type: "screen", module: "key2", brightness: 77 });
  await nextHistory(c);
  c.send({ type: "screen", module: "key", brightness: 55 });
  await nextHistory(c);
  c.send({ type: "undo", steps: 2 }); // the two Screen steps are undone: one of them is key2's
  expect((await nextHistory(c)).steps.map((s: any) => s.text)).toEqual(["key2 Key 7: image set", "Knob 1 Light: colour", "key2 Key module Screen: brightness 77", "Key module Screen: brightness 55"]);
  for (let m = await other.next(isHistory, 3000); m.steps.length < 4 || m.at !== 2; m = await other.next(isHistory, 3000));

  c.send({ type: "simulate", module: "key2", present: false });
  await c.next((m) => m.type === "module" && m.module === "key2" && !m.present, 3000);
  c.send({ type: "module", module: "key2", forget: true, id: "f" });
  expect(await c.next((m) => m.id === "f", 3000)).toMatchObject({ type: "module", module: "key2", forgotten: true });
  const told = await nextHistory(c);
  expect(told).toEqual({ type: "history", undo: 1, redo: 1, at: 1, steps: [{ text: "Knob 1 Light: colour", from: "#ffffff", to: "#445566", when }, { text: "Key module Screen: brightness 55", when }] });
  expect(await other.next(isHistory, 3000)).toEqual(told); // one `history`, to every Client, with no id
  expect((await h.client()).hello.history).toEqual({ undo: 1, redo: 1, at: 1, steps: told.steps });
  // The steps left go where they went: redo the first Key module's Screen, then undo both.
  c.send({ type: "redo", id: "r" });
  expect(await c.next((m) => m.type === "screen" && m.id === "r", 3000)).toMatchObject({ module: "key", brightness: 55 });
  await nextHistory(c);
  c.send({ type: "undo", steps: 2 });
  await nextHistory(c);
  const now = (await h.client()).hello;
  expect([now.modules.key.screen.brightness, now.modules.knob.knobs[1].light.colour, now.history.at]).toEqual([40, "#ffffff", 0]);
});

test("forgetting a Module that no step touched tells no history", async () => {
  h = await boot({ simulated: true, fake: { modules: ["base", "key", "fader", "knob", "dial", "key"] } });
  await h.joined(6);
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#445566" });
  await nextHistory(c);
  c.send({ type: "simulate", module: "key2", present: false });
  await c.next((m) => m.type === "module" && m.module === "key2" && !m.present, 3000);
  c.send({ type: "module", module: "key2", forget: true, id: "f" });
  await c.next((m) => m.id === "f", 3000);
  c.send({ type: "screen", module: "key", brightness: 40, id: "after" }); // changes nothing: echoed, and no step
  await c.next((m) => m.id === "after", 3000);
  expect(c.inbox.filter(isHistory)).toEqual([]);
});

test("a place or a placement with history false is made, echoed and saved as ever and is no step: the list stays as it is, the undone steps too, and no history follows", async () => {
  h = await boot(); await h.joined();
  const c = await h.client(), other = await h.client();
  c.send(knob1({ colour: "#111111" }));
  await nextHistory(c);
  c.send(knob1({ colour: "#222222" }));
  await nextHistory(c);
  c.send({ type: "undo", id: "u" });
  const was = await c.next((m) => isHistory(m) && m.id === "u", 3000);
  expect(was).toMatchObject({ undo: 1, redo: 1, at: 1 });
  const { id: _, type: __, ...list } = was;
  await other.collect(60);

  // placed, its settings and Places changed, removed, and placed again: each echoed to every Client, none a step
  const p = await place(c, "solid", ["key:3"], { settings: { colour: "#ff0000" }, history: false });
  expect(p).toMatchObject({ type: "placement", applet: "solid", places: ["key:3"], state: expect.any(String) });
  for (const change of [{ settings: { colour: "#0000ff" } }, { places: ["key:4"] }, { remove: true }]) {
    c.send({ type: "placement", placement: p.placement, ...change, history: false, id: "x" });
    expect(await c.next((m) => m.type === "placement" && m.id === "x", 3000)).toMatchObject({ placement: p.placement });
  }
  const kept = await place(c, "solid", ["key:5"], { history: false });
  c.send({ type: "screen", module: "key", brightness: 40, id: "quiet" }); // changes nothing: a marker that everything before it has been told
  await c.next((m) => m.id === "quiet", 3000);
  expect(c.inbox.filter(isHistory)).toEqual([]);
  expect((await other.collect(60)).filter((m) => m.type === "placement").length).toBe(5);
  expect(other.inbox.filter(isHistory)).toEqual([]);
  const hello = (await h.client()).hello;
  expect(hello.history).toEqual(list); // the undone step is still there to redo
  expect(hello.placements.map((x: any) => x.placement)).toContain(kept.placement);

  // It is part of the state in force: the next real step holds it, and an undo of that step leaves it.
  c.send({ type: "screen", module: "key", brightness: 61 });
  expect(await nextHistory(c)).toMatchObject({ undo: 2, redo: 0, steps: [{ text: "Knob 1 Light: colour" }, { text: "Key module Screen: brightness 61" }] });
  c.send({ type: "undo", id: "u2" });
  await c.next((m) => isHistory(m) && m.id === "u2", 3000);
  expect((await h.client()).hello.placements.map((x: any) => x.placement)).toContain(kept.placement);
  // An undo of a look step from before it leaves it too: a look step never changes a Placement (see jump.test.ts).
  c.send({ type: "undo", id: "u3" });
  await c.next((m) => isHistory(m) && m.id === "u3", 3000);
  expect(c.inbox.filter((m: any) => m.type === "placement")).toEqual([]);
  const end = (await h.client()).hello;
  expect([end.placements.map((x: any) => x.placement).includes(kept.placement), end.modules.knob.knobs[1].light.colour, end.history.at]).toEqual([true, "#ffffff", 0]);
});

test("history false changes nothing for a Pinned Placement, a pin or a restart, which are no steps anyway", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:3"], { pinned: true, history: false });
  expect(p).toMatchObject({ pinned: true });
  c.send({ type: "placement", placement: p.placement, restart: true, history: false, id: "r" });
  expect(await c.next((m) => m.id === "r", 3000)).toMatchObject({ type: "placement", placement: p.placement });
  c.send({ type: "placement", placement: p.placement, pinned: false, history: false, id: "un" });
  await c.next((m) => m.type === "placement" && m.id === "un" && !m.removed, 3000);
  expect((await h.client()).hello.history).toEqual({ undo: 0, redo: 0, at: 0, steps: [] });
});
