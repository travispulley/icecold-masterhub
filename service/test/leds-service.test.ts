// Every LED its own, through the whole Service on a simulated MasterHub: what Clients are told, what reaches a Module on
// either firmware, dark, a Module that leaves and joins, and the stop.
import { afterEach, expect, test } from "bun:test";
import { DEFAULTS } from "../src/constants";
import { ledSeats } from "../src/leds/layout";
import type { Timeline } from "../src/leds/timeline";
import { boot, until, type Harness } from "./harness";

let h: Harness;
let stopped = false;
afterEach(async () => {
  if (!stopped) await h.stop();
  stopped = false;
  expect(h.fake.violations).toEqual([]);
});
const stop = async () => { await h.stop(); stopped = true; };

const BLINK: Timeline = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
const GREEN: Timeline = { period: 1, keyframes: [{ at: 0, colour: "#00ff00", fade: false }] };
const WHITE_AND_DARK: Timeline = { period: 800, keyframes: [{ at: 0, colour: "#000000", fade: false }, { at: 400, colour: "#ffffff", fade: true }] };
const show = (timeline: Timeline, phase = 0, start = 0) => ({ timeline, phase, start });
const VENDOR = "01.00.05.00", OPEN = "90.00.01.00";

test("hello on a MasterHub with the vendor firmware: each lit Module says its firmware and its LEDs, which it lights as whole Lights", async () => {
  h = await boot();
  await h.joined();
  const { hello } = await h.client();
  expect(hello.protocol).toBe(1);
  expect(hello.modules.knob.firmware).toBe(VENDOR);
  expect(hello.modules.knob.leds).toEqual({ count: 9, each: false, seats: ledSeats("knob").map((s) => ({ ...s })) });
  expect(hello.modules.fader.leds).toMatchObject({ count: 40, each: false });
  expect(hello.modules.fader.leds.seats).toHaveLength(40);
  expect(hello.modules.base).toMatchObject({ firmware: VENDOR, leds: { count: 22, each: false } });
  expect("firmware" in hello.modules.key).toBe(false);
  expect("leds" in hello.modules.key).toBe(false);
  expect("leds" in hello.modules.dial).toBe(false);
  expect(hello.leds).toEqual([]);
  expect(typeof hello.clock).toBe("number");
  expect(hello.clock).toBeGreaterThanOrEqual(0);
  expect(hello.clock).toBeLessThan(60_000);
});

test("before a Module has ever joined its firmware is not known, and it is told when it joins", async () => {
  h = await boot({ fake: { modules: ["base"], firmware: "open" } });
  await h.joined(1);
  const c = await h.client();
  expect(c.hello.modules.knob).toMatchObject({ present: false, firmware: null, leds: { count: 9, each: false } });
  expect(c.hello.modules.base).toMatchObject({ present: true, firmware: OPEN, leds: { count: 22, each: true } });
  h.fake.add("knob");
  const joined = await c.next((m) => m.type === "module" && m.module === "knob" && m.present);
  expect(joined).toMatchObject({ firmware: OPEN, leds: { count: 9, each: true } });
  expect(joined.leds.seats).toHaveLength(9);
});

test("on the open firmware a play reaches the Module, every Client is told the LED's Timeline, phase and start, and a later hello lists it", async () => {
  h = await boot({ fake: { firmware: "open" } });
  await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  expect(a.hello.modules.base.leds.each).toBe(true);
  expect(h.service.leds.play("p1", "base.3", "led", show(BLINK, 250, 1234))).toBeUndefined();
  const told = { type: "led", place: "base.3", show: { timeline: BLINK, phase: 250, start: 1234, placement: "p1" } };
  expect(await a.next((m) => m.type === "led")).toEqual(told);
  expect(await b.next((m) => m.type === "led")).toEqual(told);
  await until(() => h.fake.ledSources("base")[3] !== null);
  expect(h.fake.ledSources("base").filter((s) => s !== null)).toHaveLength(1);
  expect(h.fake.ledSources("base")[3]!.phase).toBe(250);
  expect(["#ff0000", "#000000"]).toContain(h.fake.leds("base")[3]!);
  // the start on the wire is the bus time at which the shared clock read 1234: the LED is where a Client works it out to be
  // (read the Module's bus time just before and just after the hello is made: where the hello's clock puts the LED in its
  // loop lies between where the Module had it at those two moments, to the few ms the two clocks are known apart)
  const src = h.fake.ledSources("base")[3]!, mod = (v: number) => ((v % 1000) + 1000) % 1000;
  const before = h.fake.busTimeOf("base").time;
  const c = await h.client();
  const after = h.fake.busTimeOf("base").time;
  expect(c.hello.leds).toEqual([{ place: "base.3", show: told.show }]);
  const byClock = mod(c.hello.clock - 1234 + 250), onBusBefore = mod(before - src.start + src.phase);
  expect(mod(byClock - onBusBefore + 5)).toBeLessThanOrEqual(after - before + 10);
  // a colour over the share is told, and sent, as the colour after it
  h.service.leds.play("p1", "knob:0.0", "led", show({ period: 1, keyframes: [{ at: 0, colour: "#ffffff", fade: false }] }));
  expect((await a.next((m) => m.type === "led")).show.timeline.keyframes[0].colour).toBe("#6e6e6e");
  await until(() => h.fake.leds("knob")[0] === "#6e6e6e");
  // cleared: the LED is its Light again, on the Module and for Clients
  h.service.leds.clear("p1");
  expect((await a.collect(30)).filter((m) => m.type === "led").sort((x, y) => (x.place < y.place ? -1 : 1))).toEqual([{ type: "led", place: "base.3", show: null }, { type: "led", place: "knob:0.0", show: null }]);
  await until(() => h.fake.ledSources("base")[3] === null && h.fake.ledSources("knob")[0] === null);
  expect((await h.client()).hello.leds).toEqual([]);
});

test("Review Focus 5: on the vendor firmware a Light with an LED set alone is steady in the brightest keyframe after the share, and the hand-set Light is back when it is cleared", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "fader", index: 2, colour: "#3366ff", brightness: 35, effect: "breathing" });
  await c.next((m) => m.type === "light");
  const hand = { colour: "#3366ff", brightness: 35, effect: "breathing" as const };
  await until(() => JSON.stringify(h.fake.lights("fader")[2]) === JSON.stringify(hand));
  const others = [0, 1, 3, 4].map((i) => h.fake.lights("fader")[i]);
  const before = h.fake.received("fader").length;

  expect(h.service.leds.play("p1", "fader:2.4", "led", show(WHITE_AND_DARK))).toBeUndefined();
  expect(await c.next((m) => m.type === "shown" && m.place === "fader:2")).toEqual({ type: "shown", place: "fader:2", light: { colour: "#6e6e6e", brightness: 35, effect: "static" } });
  expect(await c.next((m) => m.type === "led")).toMatchObject({ place: "fader:2.4", show: { placement: "p1" } }); // the LED is told all the same
  await until(() => JSON.stringify(h.fake.lights("fader")[2]) === JSON.stringify({ colour: "#6e6e6e", brightness: 35, effect: "static" }));
  expect([0, 1, 3, 4].map((i) => h.fake.lights("fader")[i])).toEqual(others);
  const hello = (await h.client()).hello;
  expect(hello.shown.lights).toEqual([{ place: "fader:2", light: { colour: "#6e6e6e", brightness: 35, effect: "static" } }]);
  expect(hello.modules.fader.faders[2].light).toEqual(hand); // the hand-set Light is held as it was
  expect(hello.leds).toHaveLength(1);
  // nothing but Lighting reports went to the Module
  expect(h.fake.received("fader").slice(before).every((r) => r.type === "output" && [0x2c, 0x2d, 0x2e].includes(r.bytes[1]))).toBe(true);

  // a lower LED of the Light takes over; the Light's own brightness still holds
  h.service.leds.play("p2", "fader:2.0", "led", show(GREEN));
  await until(() => h.fake.lights("fader")[2].colour === "#00ff00");
  c.send({ type: "light", module: "fader", index: 2, brightness: 60 });
  await until(() => h.fake.lights("fader")[2].brightness === 60);
  expect(h.fake.lights("fader")[2]).toEqual({ colour: "#00ff00", brightness: 60, effect: "static" });
  c.inbox.length = 0;

  h.service.leds.clear("p2");
  await until(() => h.fake.lights("fader")[2].colour === "#6e6e6e");
  h.service.leds.clear("p1");
  expect(await c.next((m) => m.type === "shown" && m.place === "fader:2" && m.light === null)).toEqual({ type: "shown", place: "fader:2", light: null });
  await until(() => JSON.stringify(h.fake.lights("fader")[2]) === JSON.stringify({ ...hand, brightness: 60 }));
  expect([0, 1, 3, 4].map((i) => h.fake.lights("fader")[i])).toEqual(others);
  expect((await h.client()).hello.shown.lights).toEqual([]);
});

test("dark: every LED of a Module that lights each LED is back on its Light, and its Lights are off; waking brings both back, in step", async () => {
  h = await boot({ fake: { firmware: "open" } });
  await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", colour: "#ff8800", brightness: 20, effect: "static" });
  await until(() => h.fake.lights("knob").every((l) => l.effect === "static" && l.colour === "#ff8800"));
  h.service.leds.play("p1", "knob:1.1", "led", show(BLINK, 100));
  h.service.leds.play("p1", "base.0", "led", show(GREEN));
  await until(() => h.fake.ledSources("knob")[4] !== null && h.fake.ledSources("base")[0] !== null);
  const awake = { knob: h.fake.ledSources("knob"), base: h.fake.ledSources("base") };
  c.inbox.length = 0;

  c.send({ type: "dark", dark: true });
  await until(() => h.fake.ledSources("knob").every((s) => s === null) && h.fake.ledSources("base").every((s) => s === null));
  await until(() => h.fake.lights("knob").every((l) => l.effect === "off") && h.fake.lights("base")[0].effect === "off");
  expect((await c.collect(30)).filter((m) => m.type === "led")).toEqual([]); // nothing held changed: Clients are told nothing of the LEDs
  expect((await h.client()).hello.leds).toHaveLength(2);

  c.send({ type: "dark", dark: false });
  await until(() => h.fake.ledSources("knob")[4] !== null && h.fake.ledSources("base")[0] !== null);
  await until(() => h.fake.lights("knob").every((l) => l.effect === "static"));
  expect(h.fake.ledSources("knob").map((s) => s && { start: s.start, phase: s.phase })).toEqual(awake.knob.map((s) => s && { start: s.start, phase: s.phase }));
  expect(h.fake.ledSources("base").map((s) => s && { start: s.start, phase: s.phase })).toEqual(awake.base.map((s) => s && { start: s.start, phase: s.phase }));
});

test("a Module that leaves and joins again holds the same sources again, in step", async () => {
  h = await boot({ fake: { firmware: "open" } });
  await h.joined();
  h.service.leds.play("p1", "knob:0.2", "led", show(BLINK, 100));
  h.service.leds.play("p1", "knob:2.0", "led", show(GREEN));
  h.service.leds.play("p1", "fader:0.0", "led", show(BLINK, 100));
  await until(() => h.fake.ledSources("knob")[2] !== null && h.fake.ledSources("knob")[6] !== null && h.fake.ledSources("fader")[0] !== null);
  const before = h.fake.ledSources("knob");
  h.fake.unplug("knob");
  await until(() => h.logs.includes("left knob serial=FAKE-knob"));
  h.fake.plug("knob");
  expect(h.fake.ledSources("knob").every((s) => s === null)).toBe(true); // it lost power: it has forgotten it all
  await until(() => h.fake.ledSources("knob")[2] !== null && h.fake.ledSources("knob")[6] !== null);
  expect(h.fake.busTimeOf("knob").set).toBe(true);
  const after = h.fake.ledSources("knob");
  expect(after.map((s) => s?.phase ?? null)).toEqual(before.map((s) => s?.phase ?? null));
  expect(Math.abs(after[2]!.start - before[2]!.start)).toBeLessThanOrEqual(3);
  expect(after[2]!.start).toBe(h.fake.ledSources("fader")[0]!.start); // the same start as on the Module that never left
});

test("a Module on a second MasterHub is set its own bus time, and one with the vendor firmware beside one with the open is sent no report of every LED its own", async () => {
  h = await boot({ fake: { hubs: [["base", "knob"], ["base", "knob"]], firmware: "open" } });
  await h.joined(4);
  h.service.leds.play("p1", "knob:0.0", "led", show(BLINK));
  h.service.leds.play("p1", "knob2:0.0", "led", show(BLINK));
  await until(() => h.fake.ledSources("FAKE-knob")[0] !== null && h.fake.ledSources("FAKE-knob-2")[0] !== null);
  expect(h.fake.busTimeOf("FAKE-knob-2").set).toBe(true);
  expect(h.logs.filter((l) => l.includes("bus time"))).toEqual([]);
  // the Knob module of the second comes back on the vendor firmware: its Light goes steady, and it is sent nothing new
  h.fake.unplug("FAKE-knob-2");
  await until(() => h.logs.includes("left knob2 serial=FAKE-knob-2"));
  h.fake.setFirmware("vendor");
  h.fake.plug("knob", "FAKE-knob-2");
  await until(() => h.fake.lights("FAKE-knob-2")[0].colour === "#ff0000" && h.fake.lights("FAKE-knob-2")[0].effect === "static");
  expect(h.fake.received("FAKE-knob-2").every((r) => r.type !== "output" || [0x2c, 0x2d, 0x2e].includes(r.bytes[1]))).toBe(true);
  const c = await h.client();
  expect(c.hello.modules.knob2).toMatchObject({ firmware: VENDOR, leds: { each: false } });
  expect(c.hello.modules.knob).toMatchObject({ firmware: OPEN, leds: { each: true } });
  expect(c.hello.shown.lights.map((l) => l.place)).toEqual(["knob2:0"]);
});

test("at the stop every LED of every Module that lights each LED is back on its Light, and each Light is its hand-set look", async () => {
  h = await boot({ fake: { firmware: "open" } });
  await h.joined();
  for (let i = 0; i < 22; i++) h.service.leds.play("p1", `base.${i}`, "led", show(BLINK, i * 40));
  h.service.leds.play("p2", "knob:1.1", "led", show(GREEN));
  h.service.leds.play("p2", "fader:4.7", "led", show(GREEN));
  await until(() => h.fake.ledSources("base").every((s) => s !== null) && h.fake.ledSources("knob")[4] !== null && h.fake.ledSources("fader")[39] !== null);
  h.service.leds.play("p2", "fader:0.0", "led", show(BLINK)); // a change on its way as the stop comes
  await stop();
  for (const module of ["base", "knob", "fader"] as const) {
    expect(h.fake.ledSources(module).every((s) => s === null)).toBe(true);
    expect(h.fake.lights(module)).toEqual(h.fake.lights(module).map(() => ({ ...DEFAULTS[module] })));
  }
});

test("at the stop on the vendor firmware a steady Light is its hand-set look again", async () => {
  h = await boot();
  await h.joined();
  h.service.leds.play("p1", "base.7", "led", show(GREEN));
  await until(() => h.fake.lights("base")[0].colour === "#00ff00");
  h.service.leds.clear("p1"); // as the host does for each Placement when the Service stops
  await stop();
  expect(h.fake.lights("base")).toEqual([{ ...DEFAULTS.base }]);
});

test("a Module on the open firmware gets one output report every ledReportMs, Lighting and LEDs together: at its join, and when a Light and its LEDs change in one turn", async () => {
  const pace = 10;
  h = await boot({ fake: { firmware: "open", modules: ["base", "knob"] }, timings: { ledReportMs: pace, lightIntervalMs: 25 } });
  await h.joined(2);
  const c = await h.client();
  for (let round = 0; round < 3; round++) {
    c.send({ type: "light", module: "knob", index: round, colour: "#0000ff" });
    c.send({ type: "light", module: "knob", index: round, brightness: 40 + round });
    h.service.leds.play("p", `knob:${round}.1`, "led", show(round === 1 ? GREEN : BLINK, 10 * round));
    await Bun.sleep(pace);
  }
  await until(() => h.fake.ledSources("knob").filter((s) => s !== null).length === 3 && h.fake.lights("knob")[2].brightness === 42, 3000);
  const out = h.fake.received("knob").filter((r) => r.type === "output");
  expect(out.some((r) => r.bytes[1] === 0x2d) && out.some((r) => r.bytes[1] === 0x84)).toBe(true);
  for (let i = 1; i < out.length; i++) expect(out[i].at - out[i - 1].at).toBeGreaterThanOrEqual(pace - 1);
  // (the simulated Module referees the same, a little more loosely: afterEach looks at its violations)
});

test("a Module that joined before its Base was known shares the Base's bus time once the Base is there: it is set its bus time again and sent everything", async () => {
  h = await boot({ fake: { firmware: "open", modules: ["knob"] } });
  await h.joined(1);
  h.service.leds.play("p", "knob:0.1", "led", show(BLINK, 100));
  await until(() => h.fake.ledSources("knob")[1] !== null);
  const led = (which: string) => h.fake.received(which).filter((r) => r.type === "output" && r.bytes[1] >= 0x82 && r.bytes[1] <= 0x85 && !(r.bytes[1] === 0x82 && r.bytes[2] === 0));
  await Bun.sleep(60);
  const before = led("knob").length;
  h.fake.add("base");
  await h.joined(2);
  // the Knob module is on that Base: it joins the Base's group, compared with a bus time asked afresh, and is sent everything
  await until(() => led("knob").length >= before + 5 && led("knob").at(-1)!.bytes[1] === 0x85, 3000);
  expect(led("knob").slice(before).map((r) => r.bytes[1].toString(16))).toEqual(["82", "85", "83", "84", "84", "84", "85"]);
  expect(led("knob")[before].bytes[2]).toBe(1); // set
  expect(led("knob")[before + 1].bytes[2]).toBe(2); // forget
  expect(h.fake.ledSources("knob")[1]).toMatchObject({ phase: 100 });
  // and from now on one change over the two lands at one instant, with starts that are one number
  h.service.leds.play("p", "knob:1.1", "led", show(GREEN));
  h.service.leds.play("p", "base.3", "led", show(BLINK, 100));
  await until(() => h.fake.ledSources("knob")[4] !== null && h.fake.ledSources("base")[3] !== null, 3000);
  const C = (which: string) => { const r = led(which).findLast((x) => x.bytes[1] === 0x85 && x.bytes[2] === 0)!.bytes; return (r[3] | (r[4] << 8) | (r[5] << 16) | (r[6] << 24)) >>> 0; };
  expect(C("knob")).toBe(C("base"));
  expect(h.fake.ledSources("base")[3]!.start).toBe(h.fake.ledSources("knob")[1]!.start);
  expect(h.logs.filter((l) => l.includes("bus time"))).toEqual([]);
});
