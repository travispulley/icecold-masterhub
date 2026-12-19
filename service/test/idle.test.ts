// When the MasterHubs go dark by themselves and what wakes them: `idle` (so many minutes with no Control touched), what counts
// as a touch, each kind of Control waking, the first touch swallowed (`wake`) or told (`act`), and a Client's write. The
// minute is shortened through the timings, so no test waits one. (The displays: displays.test.ts.)
import { afterEach, expect, test } from "bun:test";
import { boot, FAST, until, type Harness, type TestClient } from "./harness";
import { createDark, type Dark } from "../src/dark";
import type { Kind } from "../src/messages";

let h: Harness;
afterEach(async () => {
  if (h) { try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; } }
});

const SIX: Kind[] = ["base", "key", "fader", "knob", "dial", "roller"];
const MINUTE = 150, QUIET = 40;
const isDark = (m: any) => m.type === "dark";
const CONTROLS = ["key", "fader", "knob", "dial", "roller"];
const isControl = (m: any) => CONTROLS.includes(m.type);

/** A Service whose minute is 150 ms, with all six kinds of Module, and a Client on it. */
async function start(o: { timings?: object } = {}): Promise<TestClient> {
  h = await boot({ fake: { modules: SIX }, timings: { minuteMs: MINUTE, touchQuietMs: QUIET, ...o.timings } }); await h.joined(6);
  return h.client();
}
/** Sets the settings and waits for the echo. */
async function set(c: TestClient, dark: object): Promise<void> {
  c.send({ type: "settings", dark });
  await c.next((m) => m.type === "settings");
}
/** Waits until it has gone dark by itself. */
const darkened = (c: TestClient) => c.next((m) => isDark(m) && m.dark === true, 3000);
const woken = (c: TestClient) => c.next((m) => isDark(m) && m.dark === false, 1000);

test("idle: dark once no Control has been touched for the minutes set, not before; never: not at all", async () => {
  const c = await start();
  await Bun.sleep(MINUTE * 2);
  expect(c.inbox.filter(isDark)).toEqual([]); // never, the default
  const t0 = performance.now();
  await set(c, { when: "idle", minutes: 2 });
  const m = await darkened(c);
  expect(m).toEqual({ type: "dark", dark: true });
  const took = c.when(m) - t0;
  expect(took).toBeGreaterThanOrEqual(MINUTE * 2 - 10);
  expect(took).toBeLessThan(MINUTE * 2 + 250);
  expect(h.fake.brightness("key")).toBe(1);
  expect(h.logs).toContain("dark: the MasterHubs go dark (no Control touched for 2 minutes)");
  expect(((await h.client()).hello as any).dark).toBe(true);
});

test("a touch of any Control starts the minutes again, so a MasterHub in use stays awake", async () => {
  const c = await start();
  await set(c, { when: "idle", minutes: 1 });
  const t0 = performance.now();
  for (let i = 0; performance.now() - t0 < MINUTE * 3; i++) { h.hand.turnKnob(0, 1); await Bun.sleep(MINUTE / 3); }
  expect(c.inbox.filter(isDark)).toEqual([]);
  const last = performance.now();
  const m = await darkened(c);
  expect(c.when(m) - last).toBeGreaterThanOrEqual(MINUTE / 2);
});

// Each kind of Control, as a first touch and then a second one: [what it is, the touch, the events that touch makes, the next touch, its events].
const TOUCHES: [string, () => void, object[], () => void, object[]][] = [
  ["a Key", () => { h.hand.key(7, true); h.hand.key(7, false); }, [{ type: "key", module: "key", index: 7, down: true }, { type: "key", module: "key", index: 7, down: false }],
    () => { h.hand.key(7, true); h.hand.key(7, false); }, [{ type: "key", module: "key", index: 7, down: true }, { type: "key", module: "key", index: 7, down: false }]],
  ["a Fader", () => { h.hand.fader(2, 40); h.hand.fader(2, 63); }, [{ type: "fader", module: "fader", index: 2, at: 40 }, { type: "fader", module: "fader", index: 2, at: 63 }],
    () => h.hand.fader(2, 70), [{ type: "fader", module: "fader", index: 2, at: 70 }]],
  ["a Knob's turn", () => h.hand.turnKnob(1, 3), [1, 2, 3].map(() => ({ type: "knob", module: "knob", index: 1, clicks: 1 })),
    () => h.hand.turnKnob(1, -1), [{ type: "knob", module: "knob", index: 1, clicks: -1 }]],
  ["a Knob's press", () => { h.hand.pressKnob(2, true); h.hand.pressKnob(2, false); }, [{ type: "knob", module: "knob", index: 2, down: true }, { type: "knob", module: "knob", index: 2, down: false }],
    () => h.hand.pressKnob(2, true), [{ type: "knob", module: "knob", index: 2, down: true }]],
  ["the Dial's turn", () => h.hand.turnDial(-2), [1, 2].map(() => ({ type: "dial", module: "dial", clicks: -1 })),
    () => h.hand.turnDial(1), [{ type: "dial", module: "dial", clicks: 1 }]],
  ["the Dial's press", () => { h.hand.pressDial(true); h.hand.pressDial(false); }, [{ type: "dial", module: "dial", down: true }, { type: "dial", module: "dial", down: false }],
    () => h.hand.pressDial(true), [{ type: "dial", module: "dial", down: true }]],
  ["a roller", () => h.hand.turnRoller(1, 4), [1, 2, 3, 4].map(() => ({ type: "roller", module: "roller", index: 1, clicks: 1 })),
    () => h.hand.turnRoller(1, -1), [{ type: "roller", module: "roller", index: 1, clicks: -1 }]],
];

for (const [what, touch, , next, nextEvents] of TOUCHES) {
  test(`${what} wakes at once; with firstTouch wake the whole first touch is told to no Client, and the next one is`, async () => {
    const c = await start();
    await set(c, { when: "idle", minutes: 1 });
    await darkened(c);
    touch();
    expect(await woken(c)).toEqual({ type: "dark", dark: false });
    await until(() => h.fake.brightness("key") === 40);
    await Bun.sleep(QUIET * 2);
    expect(c.inbox.filter(isControl)).toEqual([]);
    next();
    for (const e of nextEvents) expect(await c.next(isControl)).toEqual(e);
  });
}

for (const [what, touch, events] of TOUCHES) {
  test(`${what} wakes at once; with firstTouch act all of the touch is told`, async () => {
    const c = await start();
    await set(c, { when: "idle", minutes: 1, firstTouch: "act" });
    await darkened(c);
    touch();
    await woken(c);
    for (const e of events) expect(await c.next(isControl)).toEqual(e);
  });
}

test("the first touch is told to no Applet either with wake, and the next one is; with act the Applet hears it", async () => {
  const c = await start();
  c.send({ type: "place", applet: "count", places: ["key:0", "fader:0"] });
  await c.next((m) => m.type === "placement");
  const lines = () => c.inbox.filter((m: any) => m.type === "applet-log").map((m: any) => m.line);
  await set(c, { when: "idle", minutes: 1 });
  await darkened(c);
  h.hand.key(0, true); h.hand.key(0, false);
  await woken(c);
  await Bun.sleep(QUIET * 2);
  expect(lines()).toEqual([]);
  h.hand.key(0, true); h.hand.key(0, false);
  await until(() => lines().includes("count 1"));
  await darkened(c);
  h.hand.fader(0, 50);
  await woken(c);
  await Bun.sleep(QUIET * 2);
  expect(lines()).toEqual(["count 1"]);
  h.hand.fader(0, 60);
  await until(() => lines().includes("at 60"));
  await set(c, { firstTouch: "act" });
  await darkened(c);
  h.hand.key(0, true);
  await until(() => lines().includes("count 2"));
});

test("a Fader moved in the dark is right once awake: its position is held, hello says it, and its next move is told from there", async () => {
  const c = await start();
  await set(c, { when: "idle", minutes: 1 });
  await darkened(c);
  h.hand.fader(4, 30); h.hand.fader(4, 88);
  await woken(c);
  await Bun.sleep(QUIET * 2);
  expect(c.inbox.filter(isControl)).toEqual([]);
  expect((await h.client()).hello.modules.fader.faders[4].at).toBe(88);
  h.hand.fader(4, 89);
  expect(await c.next(isControl)).toEqual({ type: "fader", module: "fader", index: 4, at: 89 });
});

test("a turn that woke it is swallowed until 300 ms pass without a Click: Clicks that keep coming are still that touch", async () => {
  const c = await start();
  await set(c, { when: "idle", minutes: 1 });
  await darkened(c);
  for (let i = 0; i < 6; i++) { h.hand.turnDial(1); await Bun.sleep(QUIET / 2); } // three times the quiet, with no gap as long as it
  await Bun.sleep(QUIET / 4);
  expect(c.inbox.filter(isControl)).toEqual([]);
  await Bun.sleep(QUIET * 2);
  h.hand.turnDial(1);
  expect(await c.next(isControl)).toEqual({ type: "dial", module: "dial", clicks: 1 });
});

test("a Key held as it went dark: its release wakes and is told, so no Client is left with a Key down", async () => {
  const c = await start();
  h.hand.key(5, true);
  expect(await c.next(isControl)).toEqual({ type: "key", module: "key", index: 5, down: true });
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  h.hand.key(5, false);
  await woken(c);
  expect(await c.next(isControl)).toEqual({ type: "key", module: "key", index: 5, down: false });
});

test("a resting Fader's wobble of 1 is no touch: it neither keeps the MasterHubs awake nor wakes them, and is told as ever", async () => {
  const c = await start();
  h.hand.fader(1, 50);
  await set(c, { when: "idle", minutes: 1 });
  const t0 = performance.now();
  let n = 0;
  const wobble = setInterval(() => { h.hand.fader(1, 50 + (n++ % 2)); }, 20);
  try {
    const m = await darkened(c);
    expect(c.when(m) - t0).toBeLessThan(MINUTE + 250);
    await Bun.sleep(100);
    expect(c.inbox.filter(isDark)).toEqual([]); // still dark
    expect(c.inbox.filter((m: any) => m.type === "fader").length).toBeGreaterThan(3); // and every wobble told
  } finally { clearInterval(wobble); }
  h.hand.fader(1, 53); // a move of 2 or more is a touch
  await woken(c);
});

test("a Module that leaves or joins is no touch: it does not wake", async () => {
  h = await boot({ simulated: true, timings: { minuteMs: MINUTE } }); await h.joined();
  const c = await h.client();
  h.hand.key(2, true); // held: its Module leaving lets it go
  await set(c, { when: "idle", minutes: 1 });
  await darkened(c);
  h.hand.unplug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && !m.present);
  h.hand.plug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  await h.quiet();
  expect(c.inbox.filter(isDark)).toEqual([]);
  expect(h.fake.brightness("key")).toBe(1);
});

test("a Client's write wakes MasterHubs that went dark by themselves, and counts as a touch: working in a Client keeps them awake", async () => {
  const c = await start();
  await set(c, { when: "idle", minutes: 1 });
  const t0 = performance.now();
  for (let i = 0; performance.now() - t0 < MINUTE * 3; i++) { c.send({ type: "light", module: "base", brightness: 10 + (i % 5) }); await Bun.sleep(MINUTE / 3); }
  expect(c.inbox.filter(isDark)).toEqual([]);
  await darkened(c);
  // Each kind of write wakes: a Light, a picture (a binary frame), an undo, a probe, a Preset save, a place, the settings.
  const writes: (() => void)[] = [
    () => c.send({ type: "light", module: "base", colour: "#00ff00" }),
    () => c.image({ type: "image", module: "dial" }, new Uint8Array()),
    () => c.send({ type: "undo" }),
    () => c.send({ type: "probe", module: "key", show: "ruler" }),
    () => c.send({ type: "preset", slot: 0, action: "save" }),
    () => c.send({ type: "place", applet: "solid", places: ["key:1"] }),
    () => c.send({ type: "settings", dark: { minutes: 1 } }),
  ];
  for (const write of writes) {
    write();
    expect(await woken(c)).toEqual({ type: "dark", dark: false });
    await darkened(c);
  }
  expect(h.logs).toContain("dark: awake again (a Client's write)");
  // A message the Service refuses is no touch, and a Client that only connects is none either.
  c.send({ type: "light", module: "base", brightness: 0 });
  await c.next((m) => m.type === "error");
  await h.client();
  await Bun.sleep(60);
  expect(c.inbox.filter(isDark)).toEqual([]);
});

test("dark that a Client asked for is held: no Client's write wakes it, a Control does, and a Client's dark false does", async () => {
  const c = await start();
  await set(c, { when: "idle", minutes: 1 });
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  c.send({ type: "light", module: "base", colour: "#00ff00" });
  await c.next((m) => m.type === "light");
  c.send({ type: "settings", dark: { when: "never" } });
  await c.next((m) => m.type === "settings");
  await Bun.sleep(60);
  expect(c.inbox.filter(isDark)).toEqual([]);
  h.hand.turnKnob(0, 1);
  await woken(c);
  expect(h.logs).toContain("dark: awake again (a Control was touched)");
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  c.send({ type: "dark", dark: false });
  await woken(c);
  // MasterHubs that went dark by themselves and are then asked to be dark are held too.
  await set(c, { when: "idle", minutes: 1 });
  await darkened(c);
  c.send({ type: "dark", dark: true, id: "hold" });
  expect(await c.next(isDark)).toEqual({ type: "dark", dark: true, id: "hold" });
  c.send({ type: "light", module: "base", colour: "#0000ff" });
  await c.next((m) => m.type === "light");
  await Bun.sleep(60);
  expect(c.inbox.filter(isDark)).toEqual([]);
});

test("woken, the minutes start again: it goes dark once more after as long untouched", async () => {
  const c = await start();
  await set(c, { when: "idle", minutes: 1 });
  await darkened(c);
  h.hand.pressDial(true);
  const up = await woken(c);
  const again = await darkened(c);
  expect(c.when(again) - c.when(up)).toBeGreaterThanOrEqual(MINUTE - 10);
});

test("a change of the minutes counts from the last touch on, and a stop in the middle of the wait leaves nothing dark", async () => {
  const c = await start();
  await set(c, { when: "idle", minutes: 100 });
  await Bun.sleep(MINUTE);
  expect(c.inbox.filter(isDark)).toEqual([]);
  await set(c, { minutes: 1 });
  await darkened(c);
  h.hand.pressDial(true);
  await woken(c);
  await h.stop();
  expect(h.fake.brightness("key")).toBe(40);
  h = undefined as unknown as Harness;
});

test("after a Fader woke it, that Fader's wobble is no touch: where it came to rest in the swallowed move is where it stands", async () => {
  const c = await start();
  await set(c, { firstTouch: "wake" });
  h.hand.fader(1, 10);
  await c.next(isControl);
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  for (const at of [40, 70, 94, 95]) h.hand.fader(1, at); // the move that wakes, all of it swallowed; its last step is of 1
  await woken(c);
  await Bun.sleep(QUIET * 2);
  expect(c.inbox.filter(isControl)).toEqual([]);
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  h.hand.fader(1, 96); await Bun.sleep(20); h.hand.fader(1, 95); await Bun.sleep(20); h.hand.fader(1, 94);
  await Bun.sleep(80);
  expect(c.inbox.filter(isDark)).toEqual([]); // still dark
  expect(c.inbox.filter(isControl).map((m: any) => m.at)).toEqual([96, 95, 94]); // and the wobble told as ever
  h.hand.fader(1, 97);
  await woken(c);
});

test("a Fader's first report after a Service start is no touch when it is a wobble from where the Fader was found, and a move from there is one; the same after a join", async () => {
  h = await boot({ simulated: true, timings: { minuteMs: MINUTE, touchQuietMs: QUIET } }); await h.joined();
  const c = await h.client();
  const at = (c.hello as any).modules.fader.faders.map((f: any) => f.at) as number[];
  await set(c, { firstTouch: "act" });
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  for (let i = 0; i < 5; i++) h.hand.fader(i, at[i]! + 1); // every Fader wobbles, none has reported before
  await Bun.sleep(80);
  expect(c.inbox.filter(isDark)).toEqual([]);
  expect(c.inbox.filter(isControl).length).toBe(5);
  h.hand.fader(3, at[3]! + 3);
  await woken(c);
  // A Fader module that joins: where its Faders are found is no touch, and neither is the first wobble of each after it.
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  h.hand.unplug("fader");
  await c.next((m) => m.type === "module" && m.module === "fader" && !m.present);
  for (let i = 0; i < 5; i++) h.hand.fader(i, 60 + i); // moved while away
  h.hand.plug("fader");
  await c.next((m) => m.type === "module" && m.module === "fader" && m.present);
  for (let i = 0; i < 5; i++) h.hand.fader(i, 61 + i);
  await Bun.sleep(80);
  expect(c.inbox.filter(isDark)).toEqual([]);
  h.hand.fader(0, 64);
  await woken(c);
});

// The rule by itself, with no Service: nothing has said where a Fader stands.
function alone(): { d: Dark; applied: boolean[] } {
  const applied: boolean[] = [];
  const d = createDark({ settings: { when: "never", minutes: 10, firstTouch: "wake" }, timings: { ...FAST, touchQuietMs: QUIET }, log: () => {}, displays: () => "unknown", apply: (on) => applied.push(on) });
  return { d, applied };
}

test("a Fader nothing is known of: its first report says where it stands and is no touch, and is told", () => {
  const { d, applied } = alone();
  try {
    d.ask(true);
    expect(d.control({ type: "fader", module: "fader", index: 3, at: 57 })).toBe(true);
    expect(d.dark()).toBe(true);
    expect(d.control({ type: "fader", module: "fader", index: 3, at: 58 })).toBe(true);
    expect(d.dark()).toBe(true);
    expect(d.control({ type: "fader", module: "fader", index: 3, at: 59 })).toBe(false); // 2 from where it stood: a touch, which wakes and is swallowed
    expect(applied).toEqual([true, false]);
  } finally { d.stop(); }
});

test("with firstTouch wake the whole waking touch is told to no one: every Control touched while the one that woke it is still down or turning, each until it ends; a Control first touched after that is told", async () => {
  const c = await start();
  await set(c, { firstTouch: "wake" });
  const dark = async () => { c.send({ type: "dark", dark: true }); await c.next(isDark); };
  const nothingTold = async () => { await Bun.sleep(QUIET * 2); expect(c.inbox.filter(isControl)).toEqual([]); };
  // The Dial pressed and turned together, and a Key under the same hand.
  await dark();
  h.hand.pressDial(true);
  await woken(c);
  h.hand.turnDial(2);
  h.hand.key(3, true);
  h.hand.pressDial(false);
  h.hand.turnDial(1); // still the turn that began in the waking touch
  await Bun.sleep(QUIET * 2);
  h.hand.key(3, false); // its press was not told, so its release is not, however late
  await nothingTold();
  h.hand.turnDial(1);
  expect(await c.next(isControl)).toEqual({ type: "dial", module: "dial", clicks: 1 });
  h.hand.key(3, true);
  expect(await c.next(isControl)).toEqual({ type: "key", module: "key", index: 3, down: true });
  h.hand.key(3, false);
  await c.next(isControl);
  // Two Keys at once.
  await dark();
  h.hand.key(1, true); h.hand.key(2, true); h.hand.key(1, false); h.hand.key(2, false);
  await woken(c);
  await nothingTold();
  h.hand.key(2, true);
  expect(await c.next(isControl)).toEqual({ type: "key", module: "key", index: 2, down: true });
  h.hand.key(2, false);
  await c.next(isControl);
  // Two Knobs turned, one pressed, and a Fader moved with them.
  await dark();
  h.hand.fader(0, 50);
  await woken(c);
  h.hand.turnKnob(0, 1); h.hand.turnKnob(1, -2); h.hand.pressKnob(1, true); h.hand.fader(0, 80); h.hand.pressKnob(1, false);
  await nothingTold();
  h.hand.turnKnob(1, 1);
  expect(await c.next(isControl)).toEqual({ type: "knob", module: "knob", index: 1, clicks: 1 });
  // A touch that woke and has ended: the next Control is told at once.
  await dark();
  h.hand.key(9, true); h.hand.key(9, false);
  await woken(c);
  h.hand.turnKnob(2, 1);
  expect(await c.next(isControl)).toEqual({ type: "knob", module: "knob", index: 2, clicks: 1 });
});

test("a Control held since before it went dark is no part of the waking touch: its release is told, as its press was", async () => {
  const c = await start();
  await set(c, { firstTouch: "wake" });
  h.hand.key(5, true);
  await c.next(isControl);
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  h.hand.key(6, true); // wakes: swallowed
  await woken(c);
  h.hand.key(5, false);
  expect(await c.next(isControl)).toEqual({ type: "key", module: "key", index: 5, down: false });
  h.hand.key(6, false);
  await Bun.sleep(QUIET * 2);
  expect(c.inbox.filter(isControl)).toEqual([]);
});

test("a swallowed press still held when it is made dark again: its release wakes, and is told to no one", async () => {
  const c = await start();
  await set(c, { firstTouch: "wake" });
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  h.hand.key(4, true);
  await woken(c);
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  h.hand.key(4, false);
  await woken(c);
  await Bun.sleep(QUIET * 2);
  expect(c.inbox.filter(isControl)).toEqual([]);
});

test("a Module that leaves with a swallowed Control down tells no release, as its press was told to no one; a press that was told is let go as ever, and the waking touch ends there", async () => {
  h = await boot({ simulated: true, timings: { minuteMs: MINUTE, touchQuietMs: QUIET } }); await h.joined();
  const c = await h.client();
  await set(c, { firstTouch: "wake" });
  const gone = (module: string) => c.next((m) => m.type === "module" && m.module === module && !m.present);
  h.hand.key(2, true); // told: held since before the dark
  expect(await c.next(isControl)).toEqual({ type: "key", module: "key", index: 2, down: true });
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  h.hand.key(5, true); // wakes: swallowed
  await woken(c);
  h.hand.pressKnob(1, true); h.hand.pressDial(true); // of the waking touch: swallowed
  h.hand.unplug("key");
  await gone("key");
  h.hand.unplug("knob");
  await gone("knob");
  h.hand.unplug("dial");
  await gone("dial");
  await Bun.sleep(QUIET * 2);
  expect(c.inbox.filter(isControl)).toEqual([{ type: "key", module: "key", index: 2, down: false }]);
  c.inbox.length = 0;
  // Nothing of the waking touch is left, so the next Control is told.
  h.hand.fader(0, 77);
  expect(await c.next(isControl)).toEqual({ type: "fader", module: "fader", index: 0, at: 77 });
  h.hand.plug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  expect((await h.client()).hello.modules.key.keys.some((k: any) => k.down)).toBe(false);
  h.hand.key(5, true);
  expect(await c.next(isControl)).toEqual({ type: "key", module: "key", index: 5, down: true });
});
