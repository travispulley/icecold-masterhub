// Applets and LEDs, through the whole Service on a simulated MasterHub: `leds` in places, ctx.leds and each Light's leds, play
// and clear, own and each, the 17th Timeline, and what a Worker may not ask for.
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { checkDefinition } from "../src/applets/definitions";
import { ledSeats } from "../src/leds/layout";
import type { FakeOptions } from "../src/simulated/fake-masterhub";
import { boot, until, type Harness, type TestClient } from "./harness";

let h: Harness;
afterEach(async () => {
  if (!h) return;
  const done = h;
  h = undefined as unknown as Harness;
  await done.stop();
  expect(done.fake.violations).toEqual([]);
});

const APPLETS = { builtin: join(import.meta.dir, "fixtures/applets-leds") };
const BLINK = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
const steady = (colour: string) => ({ period: 1, keyframes: [{ at: 0, colour, fade: false }] });

async function start(fake: FakeOptions = { firmware: "open" }): Promise<TestClient> {
  h = await boot({ applets: APPLETS, fake });
  await h.joined((fake.modules ?? fake.hubs?.flat() ?? [1, 2, 3, 4, 5]).length);
  return h.client();
}

/** Sends a write and resolves to the answer to it: the message that carries its id. */
async function ask(c: TestClient, write: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ ...write, id });
  return c.next((m) => "id" in m && (m as { id?: string }).id === id, 5000);
}
const place = (c: TestClient, applet: string, places: string[], more: object = {}) => ask(c, { type: "place", applet, places, settings: {}, ...more });
/** Until an Applet has said `text` (of one Placement, if named). The lines stay in the inbox, for `said`. */
const heard = (c: TestClient, text: string, placement?: string) =>
  until(() => c.inbox.some((m) => m.type === "applet-log" && m.line === text && (placement === undefined || m.placement === placement)), 5000);
const said = (c: TestClient, placement: string) => c.inbox.filter((m) => m.type === "applet-log" && m.placement === placement).map((m: any) => m.line as string);
/** What the fake's LEDs hold as phases, `null` for an LED on its Light. */
const phases = (module: string) => h.fake.ledSources(module).map((s) => s?.phase ?? null);
const helloLeds = async () => (await h.client()).hello.leds;

test("an Applet that asks for LEDs is placed on them, each plays its Timeline on the Module, Clients are told, and removing it gives them back", async () => {
  const c = await start();
  expect(c.hello.applets.find((a) => a.applet === "leds-blink")!.places).toEqual({ leds: { min: 1, max: 22 } });
  const p = await place(c, "leds-blink", ["base.0", "base.5", "knob:1.2"]);
  expect(p).toMatchObject({ type: "placement", places: ["base.0", "base.5", "knob:1.2"], state: "running" });
  await heard(c, "started");
  await until(() => phases("base")[5] === 100 && phases("knob")[5] === 200);
  expect(phases("base")).toEqual([0, null, null, null, null, 100, ...Array(16).fill(null)]);
  expect(phases("knob")).toEqual([null, null, null, null, null, 200, null, null, null]);
  expect(h.fake.ledSources("base")[0]!.start).toBe(h.fake.ledSources("base")[5]!.start); // from the epoch: in step
  expect(await helloLeds()).toEqual([
    { place: "knob:1.2", show: { timeline: BLINK, phase: 200, start: 0, placement: p.placement } },
    { place: "base.0", show: { timeline: BLINK, phase: 0, start: 0, placement: p.placement } },
    { place: "base.5", show: { timeline: BLINK, phase: 100, start: 0, placement: p.placement } },
  ]);
  // what it was told of each LED
  const seat = (kind: "base" | "knob", i: number) => { const s = ledSeats(kind)[i]; return { light: s.light, index: s.led, x: s.x, y: s.y }; };
  expect(said(c, p.placement).slice(0, 3).map((l) => JSON.parse(l))).toEqual([
    { place: "base.0", module: "base", ...seat("base", 0), present: true, each: true, own: true },
    { place: "base.5", module: "base", ...seat("base", 5), present: true, each: true, own: true },
    { place: "knob:1.2", module: "knob", ...seat("knob", 5), present: true, each: true, own: true },
  ]);
  // it is refused what it did not ask for, and what is no Place
  expect(await place(c, "leds-blink", ["knob:0"])).toMatchObject({ type: "error", code: "bad-value", message: "leds-blink cannot go on knob:0: it takes no Knobs, got 1" });
  expect(await place(c, "leds-blink", ["knob:0.3"])).toMatchObject({ type: "error", code: "bad-value" });
  expect(await place(c, "leds-blink", ["base.5"])).toMatchObject({ type: "error", message: `base.5 is held by leds-blink (${p.placement})` });
  // removed: the LEDs are their Lights again
  await ask(c, { type: "placement", placement: p.placement, remove: true });
  await until(() => phases("base").every((x) => x === null) && phases("knob").every((x) => x === null));
  expect(await helloLeds()).toEqual([]);
});

test("the smaller claim wins: a ring's holder keeps the Knob and the other LEDs, is told the LED is taken and given back, and what it set underneath shows again", async () => {
  const c = await start();
  const ring = await place(c, "ring-holder", ["knob:0"]);
  await heard(c, "started", ring.placement);
  expect(said(c, ring.placement)[0]).toBe("leds knob:0.0, knob:0.1, knob:0.2; of its own 0");
  await until(() => h.fake.leds("knob").slice(0, 3).every((x) => x === "#00ff00"));
  const one = await place(c, "leds-blink", ["knob:0.1"]);
  expect(one).toMatchObject({ type: "placement", state: "running" });
  await heard(c, "knob:0.1 own false (false)", ring.placement);
  await until(() => phases("knob")[1] === 0 && h.fake.ledSources("knob")[1]!.slot !== h.fake.ledSources("knob")[0]!.slot);
  expect([h.fake.leds("knob")[0], h.fake.leds("knob")[2]]).toEqual(["#00ff00", "#00ff00"]);
  expect(["#ff0000", "#000000"]).toContain(h.fake.leds("knob")[1]!);
  expect((await helloLeds()).map((l) => [l.place, l.show.placement])).toEqual([["knob:0.0", ring.placement], ["knob:0.1", one.placement], ["knob:0.2", ring.placement]]);
  expect((await h.client()).hello.placements.map((p) => p.state)).toEqual(["running", "running"]); // the ring's holder goes on running
  // a Placement started while an LED of its Light is taken is told so from the start
  await ask(c, { type: "placement", placement: ring.placement, restart: true });
  await until(() => said(c, ring.placement).includes("leds knob:0.0, knob:0.1 (taken), knob:0.2; of its own 0"));
  // given back: what the ring's holder set underneath shows again, and it is told
  const before = said(c, ring.placement).length;
  await ask(c, { type: "placement", placement: one.placement, remove: true });
  await until(() => said(c, ring.placement).slice(before).includes("knob:0.1 own true (true)"));
  await until(() => h.fake.leds("knob").slice(0, 3).every((x) => x === "#00ff00"));
  expect((await helloLeds()).map((l) => [l.place, l.show.placement, l.show.timeline])).toEqual([0, 1, 2].map((i) => [`knob:0.${i}`, ring.placement, steady("#00ff00")]));
  // its Knob is still its own: a press reaches it, and it clears its LEDs
  h.hand.pressKnob(0, true);
  await heard(c, "cleared", ring.placement);
  await until(() => phases("knob").every((x) => x === null));
});

test("a plain colour is a steady Timeline; a loop from now begins at the call; a Timeline that breaks a rule throws a TypeError in the Applet", async () => {
  const c = await start();
  const p = await place(c, "leds-try", ["base.0", "base.1"]);
  await heard(c, "started", p.placement);
  const lines = said(c, p.placement);
  const leds = await helloLeds();
  expect(leds[0]).toEqual({ place: "base.0", show: { timeline: steady("#ff0000"), phase: 0, start: 0, placement: p.placement } });
  const called = Number(/^now (\d+)$/.exec(lines[0])![1]);
  expect(leds[1].show).toMatchObject({ timeline: BLINK, phase: 65535 });
  expect(leds[1].show.start).toBeGreaterThanOrEqual(called);
  expect(leds[1].show.start).toBeLessThanOrEqual((await h.client()).hello.clock); // the shared clock at the call, as the Service read it
  await until(() => h.fake.leds("base")[0] === "#ff0000" && phases("base")[1] === 65535);
  expect(lines.slice(1, -1)).toEqual([
    "period 0: TypeError: base.0: a Timeline's period is a whole number of ms from 1 to 65535",
    "no keyframes: TypeError: base.0: a Timeline's period is a whole number of ms from 1 to 65535",
    "a colour name: TypeError: base.0: \"red\" is not a colour: a colour is #rrggbb",
    "a phase too far: TypeError: base.0: phase is a whole number of ms from 0 to 65535",
    "a phase that is no whole number: TypeError: base.0: phase is a whole number of ms from 0 to 65535",
    "a from that is neither: TypeError: base.0: from is \"epoch\" or \"now\"",
    "an event it has not: TypeError: LED base.0 has no event \"down\"; it has own, present",
  ]);
  expect((await h.client()).hello.placements[0].state).toBe("running");
});

test("the shared clock does not follow the time of day: set an hour back, hello's clock, a loop begun now and an Applet's clock go on as they were", async () => {
  const c = await start();
  const real = Date.now;
  Date.now = () => real() - 3_600_000;
  try {
    const after = (await h.client()).hello.clock;
    expect(after).toBeGreaterThanOrEqual(c.hello.clock);
    expect(after).toBeLessThan(c.hello.clock + 60_000);
    const p = await place(c, "leds-try", ["base.0", "base.1"]);
    await heard(c, "started", p.placement);
    const called = Number(/^now (\d+)$/.exec(said(c, p.placement)[0])![1]); // ctx.clock.now() in the Applet's Worker
    const began = (await helloLeds())[1].show.start; // the loop from "now", as the Service read its clock
    const now = (await h.client()).hello.clock;
    expect(called).toBeGreaterThanOrEqual(after);
    expect(began).toBeGreaterThanOrEqual(called);
    expect(now).toBeGreaterThanOrEqual(began);
    expect(now).toBeLessThan(after + 60_000);
  } finally { Date.now = real; }
});

for (const firmware of ["open", "vendor"] as const) {
  test(`Review Focus 3: the 17th distinct Timeline on one Module is a line in the Applet's log, the first 16 show, and the Placement goes on running (${firmware} firmware)`, async () => {
    const c = await start({ firmware });
    const places = Array.from({ length: 18 }, (_, i) => `base.${i}`);
    const p = await place(c, "leds-many", [...places, "knob:0.0"]);
    await heard(c, "started", p.placement);
    const refusal = "base can hold 16 Timelines, and this would be the 17th: the LED keeps what it showed";
    await until(() => said(c, p.placement).filter((l) => l === refusal).length === 2);
    await Bun.sleep(30);
    expect(said(c, p.placement).filter((l) => l !== "started")).toEqual([refusal, refusal]); // base.16 and base.17: each time, and no fault
    const hello = (await h.client()).hello;
    expect(hello.leds.map((l) => l.place)).toEqual(["knob:0.0", ...places.slice(0, 16)]); // the Knob module has 16 of its own
    expect(hello.placements).toMatchObject([{ placement: p.placement, state: "running", error: null }]);
    if (firmware === "open") {
      await until(() => phases("base").filter((x) => x !== null).length === 16 && phases("knob")[0] !== null);
      expect(new Set(h.fake.ledSources("base").slice(0, 16).map((s) => s!.slot)).size).toBe(16);
      expect(phases("base").slice(16)).toEqual(Array(6).fill(null));
    } else {
      await until(() => h.fake.lights("base")[0].colour === "#00ff00" && h.fake.lights("base")[0].effect === "static");
    }
    expect(h.logs.filter((l) => l.includes("asked for"))).toEqual([]); // none reached the link
  });
}

test("a Worker that asks for an LED it does not hold is told the place fault once, and nothing shows; what no LED plays is dropped with one line too", async () => {
  const c = await start();
  const p = await place(c, "leds-stray", ["base.0"]);
  await heard(c, "asked", p.placement);
  await until(() => said(c, p.placement).length >= 3);
  await Bun.sleep(30);
  expect(said(c, p.placement).sort()).toEqual([
    "asked",
    "dropped a Timeline for base.0: a Timeline's period is a whole number of ms from 1 to 65535 (further messages with this fault are dropped without a word)",
    "dropped a Timeline for knob:2.2, which this Placement does not hold (further messages with this fault are dropped without a word)",
  ]);
  expect(await helloLeds()).toEqual([]);
  expect(phases("base").every((x) => x === null) && phases("knob").every((x) => x === null)).toBe(true);
  expect((await h.client()).hello.placements[0].state).toBe("running");
});

test("on the vendor firmware an Applet's LED says each false and its Light goes steady; it is told each when its Module comes back on the open firmware", async () => {
  const c = await start({ firmware: "vendor" });
  const p = await place(c, "leds-blink", ["knob:1.2"]);
  await heard(c, "started", p.placement);
  expect(JSON.parse(said(c, p.placement)[0])).toMatchObject({ place: "knob:1.2", present: true, each: false, own: true });
  await until(() => h.fake.lights("knob")[1].effect === "static" && h.fake.lights("knob")[1].colour === "#ff0000");
  expect(h.fake.lights("knob")[0].effect).toBe("off"); // the other Lights are as they were set by hand
  expect((await h.client()).hello.shown.lights).toEqual([{ place: "knob:1", light: { colour: "#ff0000", brightness: 4, effect: "static" } }]);
  h.fake.unplug("knob");
  await heard(c, "knob:1.2 present false each false", p.placement);
  h.fake.setFirmware("open");
  h.fake.plug("knob");
  await heard(c, "knob:1.2 present true each true", p.placement);
  await until(() => phases("knob")[5] === 0);
  expect(h.fake.lights("knob")[1].effect).toBe("off"); // the Light is the hand-set one again; the LED plays by itself
  expect((await h.client()).hello.shown.lights).toEqual([]);
});

test("a Placement that holds a Light and LEDs of it: the Light is set as ever, and each LED plays by whichever way it was reached", async () => {
  const c = await start();
  const p = await place(c, "light-and-leds", ["base", "base.4"]);
  await heard(c, "started", p.placement);
  expect(said(c, p.placement)[0]).toBe("base leds 22, taken , own base.4");
  await until(() => h.fake.leds("base")[1] === "#00ff00" && h.fake.leds("base")[4] === "#ff0000");
  await until(() => h.fake.lights("base")[0].colour === "#0000ff");
  expect((await h.client()).hello.shown.lights).toEqual([{ place: "base", light: { colour: "#0000ff", brightness: 10, effect: "static" } }]);
  expect(phases("base").filter((x) => x !== null)).toHaveLength(2);
});

test("own says who holds the LED, not what shows: an LED of a Light is not its holder's own while another Placement holds it, and still shows what the Light's holder plays while the other plays nothing", async () => {
  const c = await start();
  const ring = await place(c, "ring-holder", ["knob:0"]);
  await heard(c, "started", ring.placement);
  await until(() => h.fake.leds("knob").slice(0, 3).every((x) => x === "#00ff00"), 3000);
  const idle = await place(c, "leds-idle", ["knob:0.1"]);
  await heard(c, "started on knob:0.1, own true", idle.placement);
  await heard(c, "knob:0.1 own false (false)", ring.placement);
  // the LED's holder plays nothing: what the ring's holder plays there is not covered, and goes on showing
  await Bun.sleep(60);
  expect(h.fake.leds("knob").slice(0, 3)).toEqual(["#00ff00", "#00ff00", "#00ff00"]);
  expect((await helloLeds()).find((l) => l.place === "knob:0.1")!.show.placement).toBe(ring.placement);
  await ask(c, { type: "placement", placement: idle.placement, remove: true });
  await heard(c, "knob:0.1 own true (true)", ring.placement);
});

test("on the vendor firmware, removing a Placement that both set a Light and played an LED of it tells Clients the end state once", async () => {
  const c = await start({ firmware: "vendor" });
  const hand = h.fake.lights("base")[0];
  const p = await place(c, "light-dim-and-led", ["base"]);
  await heard(c, "started", p.placement);
  const shown = () => c.inbox.filter((m) => m.type === "shown" && (m as { place?: string }).place === "base") as any[];
  // steady in the colour of its LED set alone, in place of the Applet's Effect, at the Applet's brightness
  await until(() => shown().at(-1)?.light?.colour === "#00ff00" && h.fake.lights("base")[0].colour === "#00ff00" && h.fake.lights("base")[0].brightness === 6, 3000);
  expect(shown().at(-1).light).toEqual({ colour: "#00ff00", effect: "static", brightness: 6 });
  const before = shown().length;
  await ask(c, { type: "placement", placement: p.placement, remove: true });
  await until(() => shown().length > before, 3000);
  await Bun.sleep(60);
  expect(shown().slice(before).map((m) => m.light)).toEqual([null]); // not first the steady colour at the hand-set brightness, then null
  await until(() => JSON.stringify(h.fake.lights("base")[0]) === JSON.stringify(hand), 3000); // the hand-set Light is back
});

test("Review Focus 4: an LED put under a Pinned Light by a Preset is blocked, and runs once the Pin goes", async () => {
  const c = await start();
  const one = await place(c, "leds-blink", ["knob:0.1"]);
  await heard(c, "started", one.placement);
  await ask(c, { type: "preset", slot: 0, action: "save", name: "One LED" });
  await ask(c, { type: "placement", placement: one.placement, remove: true });
  const ring = await place(c, "ring-holder", ["knob:0"], { pinned: true });
  await heard(c, "started", ring.placement);
  // while the ring's holder is Pinned, no unpinned Placement is put on an LED of the ring
  expect(await place(c, "leds-blink", ["knob:0.2"])).toMatchObject({ type: "error", message: `knob:0.2 is held by ring-holder (${ring.placement})` });
  await ask(c, { type: "preset", slot: 0, action: "load" });
  await Bun.sleep(30);
  expect((await h.client()).hello.placements.map((p) => [p.placement, p.state, p.error])).toEqual([[ring.placement, "running", null], [one.placement, "blocked", `knob:0.1 is held by the pinned ring-holder (${ring.placement})`]]);
  await until(() => h.fake.leds("knob").slice(0, 3).every((x) => x === "#00ff00"), 3000); // the Light's holder still owns the LED
  await Bun.sleep(30);
  expect(h.fake.leds("knob").slice(0, 3)).toEqual(["#00ff00", "#00ff00", "#00ff00"]);
  expect(said(c, ring.placement).filter((l) => / own (true|false)/.test(l))).toEqual([]);
  c.send({ type: "placement", placement: ring.placement, pinned: false, id: "unpin" });
  const unpinned = await c.next((m) => m.type === "placement" && m.id === "unpin" && !m.removed, 5000); // it has a new id
  expect(unpinned).toMatchObject({ type: "placement", pinned: false, state: "running" });
  // while the ring's holder starts again under its new id an LED may play nothing for a moment: both are waited for
  await until(() => { const [ring0, one1] = h.fake.ledSources("knob"); return phases("knob")[1] === 0 && !!ring0 && !!one1 && one1.slot !== ring0.slot; }, 5000);
  expect((await h.client()).hello.placements.map((p) => p.state)).toEqual(["running", "running"]);
});

test("LED Places are saved with the state and come back at the next start", async () => {
  const { mkdtemp, rm, readFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const stateDir = await mkdtemp(join(tmpdir(), "mh-leds-"));
  try {
    h = await boot({ applets: APPLETS, fake: { firmware: "open" }, stateDir });
    await h.joined();
    let c = await h.client();
    const p = await place(c, "leds-blink", ["base.2", "knob:2.0"]);
    await heard(c, "started", p.placement);
    await h.stop();
    expect(h.fake.violations).toEqual([]);
    const saved = JSON.parse(await readFile(join(stateDir, "state.json"), "utf8"));
    expect(saved.ledPlacements).toEqual([{ id: p.placement, applet: "leds-blink", places: ["base.2", "knob:2.0"], settings: {}, pinned: false, at: saved.placements.length }]);
    expect(saved.placements.every((x: { places: string[] }) => x.places.every((name) => !name.includes(".")))).toBe(true);
    h = await boot({ applets: APPLETS, fake: { firmware: "open" }, stateDir });
    await h.joined();
    c = await h.client();
    await until(() => phases("base")[2] === 0 && phases("knob")[6] === 100, 5000);
    expect((await h.client()).hello.placements.find((x) => x.placement === p.placement)).toMatchObject({ places: ["base.2", "knob:2.0"], state: "running" });
  } finally {
    await h.stop();
    expect(h.fake.violations).toEqual([]);
    h = undefined as unknown as Harness;
    await rm(stateDir, { recursive: true, force: true });
  }
});

test("a definition's leds must be a count, and places that allow no Place are left out", () => {
  expect(checkDefinition({ name: "L", places: { leds: { min: 1, max: 22 } } })).toMatchObject({ places: { leds: { min: 1, max: 22 } } });
  expect(checkDefinition({ name: "L", places: { leds: { min: 2, max: 40 }, knobs: { min: 0, max: 3 } } })).toMatchObject({ places: { leds: { min: 2, max: 40 }, knobs: { min: 0, max: 3 } } });
  expect(checkDefinition({ name: "L", places: { leds: { min: 0, max: 0 } } })).toBe("places allows no Place: give at least one of keys, faders, knobs, rollers, dial, base or leds");
  expect(checkDefinition({ name: "L", places: { leds: true } })).toBe("places.leds must be { min, max }, whole numbers with min no more than max");
  expect(checkDefinition({ name: "L", places: { leds: { min: 3, max: 2 } } })).toBe("places.leds must be { min, max }, whole numbers with min no more than max");
  expect(checkDefinition({ name: "L", places: { leds: { min: 1.5, max: 2 } } })).toBe("places.leds must be { min, max }, whole numbers with min no more than max");
  expect(checkDefinition({ name: "L", places: { leds: { min: 72, max: 80 } } })).toBe("places.leds asks for at least 72, and there are 71");
  expect(checkDefinition({ name: "L", places: { lamps: { min: 1, max: 1 } } })).toBe("places.lamps is not a kind of Place: they are keys, faders, knobs, rollers, dial, base and leds");
});

test("the fixture definitions that are wrong are left out of the list, each with a sentence", async () => {
  const c = await start();
  expect(c.hello.applets.map((a) => a.applet)).toEqual(["leds-blink", "leds-idle", "leds-many", "leds-stray", "leds-try", "light-and-leds", "light-dim-and-led", "ring-holder"]);
  expect(h.logs.filter((l) => l.includes("leds-zero") || l.includes("leds-odd")).sort()).toEqual([
    expect.stringContaining("leds-odd.ts left out: places.leds must be { min, max }, whole numbers with min no more than max"),
    expect.stringContaining("leds-zero.ts left out: places allows no Place: give at least one of keys, faders, knobs, rollers, dial, base or leds"),
  ]);
});
