// Any number of MasterHubs and Modules on one Service: every Module is driven, each under a Module name of its own (`key`,
// `key2`), which it keeps across a replug, a move to another Base and a restart. All of it on the simulated MasterHub, which
// referees every Module on its own.
import { ledSeats } from "../src/leds/layout";
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, until, type Harness } from "./harness";
import { apply, initial } from "../bench/mirror";
import { lieOf } from "../src/lie";
import { MasterHub } from "../src/masterhub";
import type { FaderEntry, KeyEntry } from "../src/messages";
import { Modules } from "../src/modules";
import { inspectJpeg } from "../src/simulated/jpeg-shape";
import { solidPng } from "./jpeg-shape";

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

async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-many-"));
  dirs.push(d);
  return d;
}

const ALL = ["base", "key", "fader", "knob", "dial"] as const;
const KEY_3_DOWN = "01 34 11 00 02 0f 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00";

test("two Fader modules and two Key modules on one Base: both of each are joined, named, listed in hello and heard", async () => {
  h = await boot({ fake: { modules: ["base", "key", "fader", "knob", "dial", "fader", "key"], faderPositions: [1, 2, 3, 4, 5] } });
  await h.joined(7);
  const c = await h.client();
  expect(Object.keys(c.hello.modules)).toEqual(["base", "key", "key2", "fader", "fader2", "knob", "dial", "roller"]);
  expect(c.hello.modules.fader2).toMatchObject({ present: true, kind: "fader", hub: "base", serial: "FAKE-fader-2" });
  expect(c.hello.modules.key2).toMatchObject({ present: true, kind: "key", hub: "base", serial: "FAKE-key-2", screen: { brightness: 40, panel: null } });
  expect(c.hello.modules.key).toMatchObject({ present: true, kind: "key", hub: "base", serial: "FAKE-key" });
  // Each sits on a pad of its own on the one Base, which sits on itself.
  const pads = Object.values(c.hello.modules).filter((m) => m.kind !== "roller").map((m) => m.pad);
  expect(new Set(pads).size).toBe(7);
  expect(c.hello.modules.base).toMatchObject({ hub: "base", pad: "1.4.4" });
  // Every Module with a Screen has a picture of its own to fetch.
  expect(Object.keys(c.hello.shown).sort()).toEqual(["dial", "key", "key2", "lights"]);

  // A Control event names its Module.
  h.fake.input("FAKE-key-2", KEY_3_DOWN);
  expect(await c.next()).toEqual({ type: "key", module: "key2", index: 3, down: true });
  h.fake.input("FAKE-key", KEY_3_DOWN);
  expect(await c.next()).toEqual({ type: "key", module: "key", index: 3, down: true });
  h.fake.input("FAKE-fader-2", "01 2a 07 00 02 05 01 02 3f 04 05");
  expect(await c.next()).toEqual({ type: "fader", module: "fader2", index: 2, at: 63 });
  const hello = (await h.client()).hello.modules;
  expect((hello.key2 as KeyEntry).keys[3].down).toBe(true);
  expect((hello.fader2 as FaderEntry).faders.map((f) => f.at)).toEqual([1, 2, 63, 4, 5]);
  expect(hello.fader.faders.map((f) => f.at)).toEqual([1, 2, 3, 4, 5]);
});

test("a write goes to the Module it names and to no other: Lights, Screen brightness and pictures, with echoes, URLs and what shows", async () => {
  h = await boot({ fake: { modules: [...ALL, "fader", "key", "dial"] } });
  await h.joined(8);
  const c = await h.client();
  await h.quiet();

  c.send({ type: "light", module: "fader2", index: 1, colour: "#ff0000", effect: "static", id: "a" });
  expect(await c.next((m) => m.type === "light")).toEqual({ type: "light", module: "fader2", index: 1, colour: "#ff0000", brightness: 10, effect: "static", id: "a" });
  await until(() => h.fake.lights("FAKE-fader-2")[1].colour === "#ff0000");
  expect(h.fake.lights("FAKE-fader").every((l) => l.colour === "#ffffff")).toBe(true);

  c.send({ type: "screen", module: "key2", brightness: 77 });
  expect(await c.next((m) => m.type === "screen")).toEqual({ type: "screen", module: "key2", brightness: 77, void: "black" });
  await until(() => h.fake.brightness("FAKE-key-2") === 77);
  expect(h.fake.brightness("FAKE-key")).toBe(40);

  const before = { key: h.fake.images("FAKE-key").length, key2: h.fake.images("FAKE-key-2").length };
  c.image({ type: "image", module: "key2", index: 7 }, await solidPng(100, 100, [0, 200, 0]));
  const echo = await c.next((m) => m.type === "image");
  expect(echo).toMatchObject({ type: "image", module: "key2", index: 7 });
  expect(echo.url).toMatch(/^\/image\/key2\/7\?r=\d+$/);
  expect((await h.http(echo.url)).status).toBe(200);
  expect((await h.http("/image/key/7")).status).toBe(404); // the first Key module's Key 7 is black still
  const told = await c.next((m) => m.type === "shown" && m.module === "key2");
  expect(told.r).toBeGreaterThan(c.hello.shown.key2 as number);
  await until(() => h.fake.images("FAKE-key-2").length > before.key2);
  expect(h.fake.images("FAKE-key").length).toBe(before.key);
  expect(inspectJpeg(new Uint8Array(await (await h.http("/shown/key2")).arrayBuffer()))).toMatchObject({ width: 480, height: 272 });

  c.image({ type: "image", module: "dial2" }, await solidPng(100, 100, [0, 0, 200]));
  expect((await c.next((m) => m.type === "image")).url).toMatch(/^\/image\/dial2\?r=\d+$/);
  expect((await h.http("/shown/dial2")).status).toBe(200);
  expect((await h.http("/shown/dial9")).status).toBe(404);
  expect((await h.http("/shown/fader")).status).toBe(404);

  // A name no Module has ever had is refused, and nothing is held for it.
  c.send({ type: "light", module: "fader7", colour: "#00ff00", id: "x" });
  expect(await c.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message: "there is no Module fader7", id: "x" });
  c.image({ type: "image", module: "key5", index: 0, id: "y" }, new Uint8Array());
  expect(await c.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message: "there is no Module key5", id: "y" });
  expect(Object.keys((await h.client()).hello.modules)).not.toContain("fader7");
});

test("three MasterHubs: fifteen Modules, each named, each on its own Base, and a Module first seen in mid-session is told whole", async () => {
  h = await boot({ fake: { hubs: [[...ALL], [...ALL], [...ALL]] } });
  await h.joined(15);
  const c = await h.client();
  const m = c.hello.modules;
  expect(Object.keys(m)).toEqual(["base", "base2", "base3", "key", "key2", "key3", "fader", "fader2", "fader3", "knob", "knob2", "knob3", "dial", "dial2", "dial3", "roller"]);
  for (const [n, base] of [["", "base"], ["2", "base2"], ["3", "base3"]]) {
    for (const kind of ALL) expect(m[`${kind}${n}`]).toMatchObject({ present: true, kind, hub: base });
  }
  expect(Object.values(m).filter((x) => x.kind !== "roller").every((x) => x.present && x.pad !== null)).toBe(true);
  // Every Screen Module was put in software mode and given its picture, every Module with Lighting its Lights.
  for (const u of h.fake.units()) {
    if (u.kind === "key" || u.kind === "dial") { expect(h.fake.mode(u.serial)).toBe("software"); expect(h.fake.images(u.serial).length).toBeGreaterThan(0); }
    else expect(h.fake.lights(u.serial).every((l) => l.effect !== "rainbow")).toBe(true);
  }

  // A fourth Knob module, on the second MasterHub: the first a Client hears of it is its whole entry.
  h.fake.add("knob", 1);
  const told = await c.next((x) => x.type === "module");
  expect(told).toEqual({ type: "module", module: "knob4", present: true, kind: "knob", hub: "base2", pad: told.pad, ...lieOf("knob", told.pad), serial: "FAKE-knob-4", firmware: "01.00.05.00", leds: { count: 9, each: false, seats: ledSeats("knob").map((s) => ({ ...s })) }, knobs: Array(3).fill({ down: false, light: { colour: "#ffffff", brightness: 4, effect: "off" } }) });
  expect(told.cells).toEqual({ column: expect.any(Number), row: expect.any(Number), columns: 2, rows: 2 }); // lieOf found its pad
  h.fake.input("FAKE-knob-4", "01 2a 05 00 00 03 ff 01 ff");
  expect(await c.next()).toEqual({ type: "knob", module: "knob4", index: 1, clicks: 1 });
});

test("a Module keeps its name across a replug, a move to another Base, and a restart; a new Module never takes the name of an absent one", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir, fake: { hubs: [[...ALL], ["base", "key"]] } });
  await h.joined(7);
  let c = await h.client();
  expect(c.hello.modules.key2).toMatchObject({ present: true, hub: "base2", serial: "FAKE-key-2" });
  c.send({ type: "screen", module: "key2", brightness: 66 });
  await c.next((m) => m.type === "screen");

  // A replug: the same name, and what was held for it is put back.
  h.fake.unplug("FAKE-key-2");
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "key2", present: false, serial: "FAKE-key-2" });
  h.fake.plug("key", "FAKE-key-2");
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "key2", present: true, hub: "base2" });
  expect(h.fake.brightness("FAKE-key-2")).toBe(66);

  // Moved to the first Base: still key2, now on `base`.
  h.fake.unplug("FAKE-key-2");
  await c.next((m) => m.type === "module" && !m.present);
  h.fake.plug("key", "FAKE-key-2", 0);
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "key2", present: true, hub: "base", serial: "FAKE-key-2" });
  expect(h.fake.brightness("FAKE-key-2")).toBe(66);

  // While the first Key module is out, a Key module never seen before does not get its name.
  h.fake.unplug("FAKE-key");
  await c.next((m) => m.type === "module" && !m.present);
  h.fake.plug("key", "NEW");
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "key3", present: true, serial: "NEW" });
  expect((await h.client()).hello.modules.key).toMatchObject({ present: false, serial: "FAKE-key" });

  // The names are kept in a file of their own, and a restart with the Modules plugged in in another order gives each its name.
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  const kept = JSON.parse(await readFile(join(stateDir, "modules.json"), "utf8"));
  expect(kept.version).toBe(1);
  expect(kept.modules.key2).toEqual({ serial: "FAKE-key-2", port: expect.stringMatching(/^1-1\./) });
  expect(kept.modules.key3).toEqual({ serial: "NEW", port: expect.stringMatching(/^1-1\./) });
  h = await boot({ stateDir, fake: { modules: [] } });
  c = await h.client();
  // Absent, it is listed where it was last seen: on the first Base, whose port is kept too.
  expect(c.hello.modules.key2).toMatchObject({ present: false, serial: "FAKE-key-2", hub: "base" });
  h.fake.plug("key", "NEW");
  h.fake.plug("key", "FAKE-key-2");
  h.fake.plug("key", "FAKE-key");
  await h.joined(3);
  const names = (await h.client()).hello.modules;
  expect([names.key.serial, names.key2.serial, names.key3.serial]).toEqual(["FAKE-key", "FAKE-key-2", "NEW"]);
});

test("a modules.json that cannot be used is set aside, and the Modules are named afresh in the order they are seen", async () => {
  const stateDir = await tempDir();
  await writeFile(join(stateDir, "modules.json"), JSON.stringify({ version: 1, modules: { keyboard: { serial: "X", port: null } } }));
  h = await boot({ stateDir });
  await h.joined();
  expect(h.logs).toContain("modules.json is unusable (keyboard is not a Module name): every Module is named afresh, in the order it is seen");
  expect(h.logs).toContain("modules.json set aside as modules.json.bad");
  expect((await h.client()).hello.modules.key).toMatchObject({ present: true, serial: "FAKE-key" });
  await h.stop();
  expect(JSON.parse(await readFile(join(stateDir, "modules.json"), "utf8")).modules.key.serial).toBe("FAKE-key");
});

test("hello for a Service that has never seen a Module lists the six kind names, unbound and absent", async () => {
  h = await boot({ fake: { modules: [] } });
  const m = (await h.client()).hello.modules;
  expect(Object.keys(m)).toEqual(["base", "key", "fader", "knob", "dial", "roller"]);
  for (const kind of [...ALL, "roller"] as const) expect(m[kind]).toMatchObject({ present: false, kind, hub: null, pad: null, cells: null, turn: null, serial: null });
});

test("hello says where each Module lies: the cells it covers on its Base and its turn, as its pad and its kind give them", async () => {
  h = await boot();
  await h.joined();
  const m = (await h.client()).hello.modules;
  for (const kind of ALL) {
    const lie = lieOf(kind, m[kind].pad);
    expect(lie).not.toBeNull(); // a simulated Module is on a pad the table holds
    expect(m[kind]).toMatchObject({ present: true, hub: "base", cells: lie!.cells, turn: lie!.turn });
    // The two fields stand beside `hub` and `pad`, and nothing an entry said before is gone.
    expect(Object.keys(m[kind]).slice(0, 7)).toEqual(["present", "kind", "hub", "pad", "cells", "turn", "serial"]);
  }
  // A Base covers its whole face, the right way up.
  expect(m.base).toMatchObject({ pad: "1.4.4", cells: { column: 0, row: 0, columns: 4, rows: 6 }, turn: 0 });
  expect((await h.client()).hello.protocol).toBe(1); // fields are only added
});

test("a Module pulled out keeps the cells of the pad it was last on; plugged in on another MasterHub, it is told with the cells and turn of its new pad", async () => {
  h = await boot({ fake: { hubs: [[...ALL], ["base", "dial"]] } });
  await h.joined(7);
  const c = await h.client();
  const was = c.hello.modules.dial2;
  expect(was).toMatchObject({ present: true, hub: "base2" });
  expect({ cells: was.cells, turn: was.turn }).toEqual(lieOf("dial", was.pad)!);

  // Out: where it was last seen, pad, cells and turn.
  h.fake.unplug("FAKE-dial-2");
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "dial2", present: false, hub: "base2", pad: was.pad, cells: was.cells, turn: was.turn });
  expect((await h.client()).hello.modules.dial2).toMatchObject({ present: false, hub: "base2", pad: was.pad, cells: was.cells, turn: was.turn });

  // On the first MasterHub: another Base, another pad, and so other cells.
  h.fake.plug("dial", "FAKE-dial-2", 0);
  const moved = await c.next((m) => m.type === "module");
  expect(moved).toMatchObject({ module: "dial2", present: true, hub: "base" });
  expect(moved.pad).not.toBe(was.pad);
  expect({ cells: moved.cells, turn: moved.turn }).toEqual(lieOf("dial", moved.pad)!);
  expect(moved.cells).not.toEqual(was.cells);
  const now = (await h.client()).hello.modules.dial2;
  expect(now).toMatchObject({ present: true, hub: "base", pad: moved.pad, cells: moved.cells, turn: moved.turn });
});

test("two simulated MasterHubs lie as the device did and does: the second's Key module hangs two columns over the left and its Knob module is turned half a turn", async () => {
  h = await boot({ fake: { hubs: [[...ALL], [...ALL]] } });
  await h.joined(10);
  const m = (await h.client()).hello.modules;
  expect(m.key).toMatchObject({ hub: "base", pad: "1.1.3", cells: { column: 0, row: -1, columns: 4, rows: 3 }, turn: 0 });
  expect(m.key2).toMatchObject({ hub: "base2", pad: "3.1", cells: { column: -2, row: 1, columns: 4, rows: 3 }, turn: 0 });
  expect(m.dial2).toMatchObject({ hub: "base2", pad: "1.1.3", cells: { column: 2, row: 0, columns: 2, rows: 2 }, turn: 0 });
  expect(m.knob2).toMatchObject({ hub: "base2", pad: "2.1", cells: { column: 2, row: 2, columns: 2, rows: 2 }, turn: 180 });
  expect(m.fader2).toMatchObject({ hub: "base2", pad: "1.2.2", cells: { column: 0, row: 4, columns: 4, rows: 2 }, turn: 0 });
});

test("a simulated Module pulled out and put on a pad a test names is told on that pad, with its cells and turn; on a pad the table does not hold, with none", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  expect(c.hello.modules.dial).toMatchObject({ pad: "3.1" });
  h.fake.unplug("FAKE-dial");
  await c.next((m) => m.type === "module" && m.module === "dial" && !m.present);
  h.fake.plug("dial", "FAKE-dial", 0, "3.4");
  expect(await c.next((m) => m.type === "module" && m.module === "dial" && m.present)).toMatchObject({
    hub: "base", pad: "3.4", cells: { column: 0, row: 0, columns: 2, rows: 2 }, turn: 0, serial: "FAKE-dial",
  });
  // A pad of a Base wired otherwise than the one measured.
  h.fake.unplug("FAKE-knob");
  await c.next((m) => m.type === "module" && m.module === "knob" && !m.present);
  h.fake.plug("knob", "FAKE-knob", 0, "2.1.1");
  expect(await c.next((m) => m.type === "module" && m.module === "knob" && m.present)).toMatchObject({ hub: "base", pad: "2.1.1", cells: null, turn: null });
});

test("a Base the table does not fit: a pad it does not hold, a Base whose controller is on another port, every Module on that Base and a Module on no Base have no cells and no turn", () => {
  const names = new Modules();
  names.claim("base", "B1", "3-4.1.4.4");
  names.claim("key", "K", "3-4.5.1"); // a top hub has four ports
  names.claim("dial", "D", "3-4.2.1.1"); // a hub where the one Base measured has a pad
  names.claim("base", "B2", "3-9.2.1.1"); // a Base wired differently: its controller is not at 1.4.4
  names.claim("knob", "N", "3-9.2.1");
  names.claim("fader", "F", "7-2.1.1.3"); // under no Base's top hub
  const hub = new MasterHub(names);
  expect(hub.entry("base")).toMatchObject({ hub: "base", pad: "1.4.4", cells: { column: 0, row: 0, columns: 4, rows: 6 }, turn: 0 });
  expect(hub.entry("key")).toMatchObject({ hub: "base", pad: "5.1", cells: null, turn: null });
  expect(hub.entry("dial")).toMatchObject({ hub: "base", pad: "2.1.1", cells: null, turn: null });
  // The Base that is wired differently has no cells, which is what tells a Client the table does not fit it; and nor has a
  // Module on it, even one whose pad has a name the table holds: on that Base the name may be another pad's.
  expect(hub.entry("base2")).toMatchObject({ hub: "base2", pad: "2.1.1", cells: null, turn: null });
  expect(hub.entry("knob")).toMatchObject({ hub: "base2", pad: "2.1", cells: null, turn: null });
  expect(hub.entry("fader")).toMatchObject({ hub: null, pad: null, cells: null, turn: null });
  // And a name no Module has had yet.
  expect(hub.entry("fader2")).toMatchObject({ present: false, hub: null, pad: null, cells: null, turn: null });
});

test("a Base seen after its Modules: each Module on it is told again with the Base it is now known to be on", async () => {
  h = await boot({ fake: { modules: ["knob"] } });
  await h.joined(1);
  const c = await h.client();
  expect(c.hello.modules.knob).toMatchObject({ present: true, hub: null, pad: null, cells: null, turn: null }); // on no Base, it lies nowhere
  h.fake.plug("base");
  const told = [await c.next((m) => m.type === "module"), await c.next((m) => m.type === "module")];
  expect(told.find((m) => m.module === "knob")).toMatchObject({ present: true, hub: "base", pad: "4.2", ...lieOf("knob", "4.2") });
  expect(told.find((m) => m.module === "knob").cells).not.toBeNull();
  expect(told.find((m) => m.module === "base")).toMatchObject({ present: true, hub: "base", pad: "1.4.4", cells: { column: 0, row: 0, columns: 4, rows: 6 }, turn: 0 });
});

test("twelve MasterHubs, sixty Modules: every one starts, is listed on its own Base, takes a write and is heard, and the referee minds nothing", async () => {
  h = await boot({ fake: { hubs: Array.from({ length: 12 }, () => [...ALL]) } });
  const began = performance.now();
  await until(() => h.logs.filter((l) => l.startsWith("joined ")).length >= 60, 20_000);
  const tookMs = performance.now() - began;
  const c = await h.client();
  const names = Object.keys(c.hello.modules);
  expect(names).toHaveLength(61); // sixty Modules, and the kind name `roller`, which no Module has
  expect(names.slice(0, 13)).toEqual(["base", ...Array.from({ length: 11 }, (_, i) => `base${i + 2}`), "key"]);
  for (const [name, m] of Object.entries(c.hello.modules).filter(([, m]) => m.kind !== "roller")) {
    const n = name.replace(/^[a-z]+/, "");
    expect(m).toMatchObject({ present: true, hub: `base${n}`, serial: `FAKE-${m.kind}${n === "" ? "" : `-${n}`}` });
  }
  expect(Object.keys(c.hello.shown)).toHaveLength(25); // `lights`, and a picture for each of 24 Screens
  await h.quiet();
  c.inbox.length = 0;

  // Every Module takes a write of its own: a level no other is given, so each is seen to have reached its own Module.
  const units = h.fake.units();
  const nameOf = (serial: string) => names.find((n) => c.hello.modules[n].serial === serial)!;
  units.forEach((u, i) => {
    const module = nameOf(u.serial), level = 20 + i; // 20 to 79
    if (u.kind === "key" || u.kind === "dial") c.send({ type: "screen", module, brightness: level });
    else c.send({ type: "light", module, brightness: level });
  });
  await until(() => units.every((u, i) => (u.kind === "key" || u.kind === "dial" ? h.fake.brightness(u.serial) === 20 + i : h.fake.lights(u.serial).every((l) => l.brightness === 20 + i))), 10_000);

  // And every Module with a Control is heard under its own name.
  const report: Record<string, string> = {
    key: "01 34 11 00 02 0f 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00", fader: "01 2a 07 00 02 05 00 00 2a 00 00",
    knob: "01 2a 05 00 00 03 ff 01 ff", dial: "01 44 03 00 03 01 00",
  };
  const events: Record<string, object> = { key: { index: 3, down: true }, fader: { index: 2, at: 42 }, knob: { index: 1, clicks: 1 }, dial: { clicks: 1 } };
  for (const u of units) if (u.kind !== "base") h.fake.input(u.serial, report[u.kind]);
  const heard = (await c.collect(100)).filter((m) => ["key", "fader", "knob", "dial"].includes(m.type));
  expect(heard).toHaveLength(48);
  expect(heard).toEqual(units.filter((u) => u.kind !== "base").map((u) => ({ type: u.kind, module: nameOf(u.serial), ...events[u.kind] })));
  expect(h.fake.violations).toEqual([]);
  expect(tookMs).toBeLessThan(15_000); // with the tests' short waits it takes well under a second; this only catches a start that no longer ends
}, 60_000);

test("a resume with two MasterHubs: every Module leaves and joins again under its own name, each Key and Dial module given software mode once, after the settle", async () => {
  let fire!: (awayMs: number) => void, slept = 0;
  const settle = 60;
  h = await boot({
    fake: { hubs: [[...ALL], [...ALL]] }, timings: { resumeSettleMs: settle }, sleptMs: () => slept,
    resume: (onResume) => { fire = onResume; return () => {}; },
  });
  await h.joined(10);
  const c = await h.client();
  c.send({ type: "screen", module: "key2", brightness: 55 });
  await c.next((m) => m.type === "screen");
  await h.quiet();
  const screens = h.fake.units().filter((u) => u.kind === "key" || u.kind === "dial");
  const softwareSets = (serial: string) => h.fake.received(serial).filter((r) => r.type === "set" && r.bytes[2] === 1 && (r.bytes[1] === 0x3a || r.bytes[1] === 0x49));
  const before = Object.fromEntries(screens.map((u) => [u.serial, softwareSets(u.serial).length]));

  h.fake.suspend(); // every Key and Dial module loses its picture, and falls to hardware mode a moment later
  slept += 5000;
  const at = performance.now();
  fire(5000);
  const names = Object.keys(c.hello.modules).filter((n) => n !== "roller"); // no Roller module is plugged in
  const told: any[] = [];
  while (names.some((n) => !told.some((m) => m.module === n && m.present))) told.push(await c.next((m) => m.type === "module", 3000));
  for (const n of names) expect(told.filter((m) => m.module === n).map((m) => m.present)).toEqual([false, true]);
  for (const u of screens) {
    const sets = softwareSets(u.serial).slice(before[u.serial]);
    expect(sets).toHaveLength(1);
    expect(sets[0].at - at).toBeGreaterThanOrEqual(settle - 2);
    expect(h.fake.mode(u.serial)).toBe("software");
    expect(h.fake.images(u.serial).length).toBeGreaterThan(0); // its picture is back
  }
  expect(h.fake.brightness("FAKE-key-2")).toBe(55);
  expect(h.logs.filter((l) => l.startsWith("resumed after"))).toEqual(["resumed after 5 s: re-joining"]);
});

test("a Module that reports no serial keeps its name, its look and its Placements when it is seen on another port; while it is attached, another such Module is another Module", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir, fake: { hubs: [["base"], ["base"]] } });
  await h.joined(2);
  const first = h.fake.plug("key", "", 0);
  await h.joined(3);
  const c = await h.client();
  expect(c.hello.modules.key).toMatchObject({ present: true, serial: null, hub: "base" });
  c.send({ type: "screen", module: "key", brightness: 77 });
  await c.next((m) => m.type === "screen");
  c.send({ type: "place", applet: "solid", places: ["key:3"], id: "p" });
  const placed = await c.next((m) => m.type === "placement" && m.id === "p", 5000);
  // Pulled out and put on the other MasterHub: another port, and nothing else to know it by. It is the only Key module bound
  // by its port that is out, so it is `key` still.
  h.fake.unplug(first);
  await c.next((m) => m.type === "module" && !m.present);
  const moved = h.fake.plug("key", "", 1);
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "key", serial: null, hub: "base2", screen: { brightness: 77 } });
  await until(() => h.fake.brightness(moved) === 77);
  let hello = (await h.client()).hello;
  expect(Object.keys(hello.modules)).toEqual(["base", "base2", "key", "fader", "knob", "dial", "roller"]);
  expect(hello.placements).toMatchObject([{ placement: placed.placement, places: ["key:3"], state: "running" }]);
  const kept = JSON.parse(await readFile(join(stateDir, "modules.json"), "utf8")).modules.key;
  expect(kept).toEqual({ serial: null, port: expect.stringMatching(/^1-2\./) });
  // A second one with no serial, while that one is attached, is another Module, at the defaults.
  const second = h.fake.plug("key", "", 0);
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "key2", serial: null, screen: { brightness: 40 } });
  // Both out, then one seen on a third port: nothing says which it is, so it is named afresh and both keep their names.
  h.fake.unplug(moved);
  h.fake.unplug(second);
  await c.next((m) => m.type === "module" && !m.present);
  await c.next((m) => m.type === "module" && !m.present);
  h.fake.addHub(["base"]);
  await c.next((m) => m.type === "module" && m.present && m.module === "base3", 3000);
  h.fake.plug("key", "", 2);
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "key3", serial: null, hub: "base3", screen: { brightness: 40 } });
  hello = (await h.client()).hello;
  expect((hello.modules.key as KeyEntry).screen.brightness).toBe(77);
  expect([hello.modules.key.present, hello.modules.key2.present]).toEqual([false, false]);
});

test("a Module first seen whose join ends with no announce (other geometry, a failed join, pulled out meanwhile) is told to connected Clients once, absent, and hello agrees", async () => {
  h = await boot({ fake: { modules: ["base", "key", "fader", "knob"], geometry: { dial: "4b 0b 14 00 00 00 f0 00 f0 00 01 f0 f1" } } });
  await h.joined(4);
  const c = await h.client();
  let mirror = apply(initial(), c.hello); // the Bench, connected before any of it
  /** The `module` messages since the last look, once a line that begins with `ended` is logged (when one is given) and nothing more comes. They are applied to the Mirror. */
  const told = async (ended?: string) => {
    if (ended !== undefined) await until(() => h.logs.some((l) => l.startsWith(ended)), 3000);
    const messages = (await c.collect(40)).filter((m) => m.type === "module");
    for (const m of messages) mirror = apply(mirror, m);
    return messages;
  };
  /** What a Client that connects now is told of that Module, as a `module` message would say it. */
  const inHello = async (module: string) => ({ type: "module", module, ...((await h.client()).hello.modules as Record<string, object>)[module] });

  // A Dial module whose geometry is not the known one is handed back and left alone. It has the name `dial` all the same.
  h.fake.add("dial");
  let messages = await told("ignored dial serial=FAKE-dial geometry");
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ type: "module", module: "dial", present: false, kind: "dial", hub: "base", serial: "FAKE-dial", screen: { brightness: 40, image: null } });
  expect(messages[0].pad).toBeString();
  expect(messages[0]).toEqual(await inHello("dial"));

  // A second Key module whose join fails (its geometry GET is not answered) has the name `key2`.
  h.fake.noAnswer(0x3b);
  h.fake.add("key");
  messages = await told("could not join key2 serial=FAKE-key-2");
  h.fake.noAnswer(0x3b, false);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ type: "module", module: "key2", present: false, kind: "key", hub: "base", serial: "FAKE-key-2" });
  expect(messages[0]).toEqual(await inHello("key2"));
  // A write to it is accepted from the Client that was connected all along, and the Bench's Mirror draws it, not attached.
  c.send({ type: "screen", module: "key2", brightness: 55 });
  expect(await c.next((m) => m.type === "screen" || m.type === "error")).toEqual({ type: "screen", module: "key2", brightness: 55, void: "black" });
  expect(mirror.modules!.key2).toMatchObject({ present: false, kind: "key", serial: "FAKE-key-2" });
  expect(mirror.modules!.dial).toMatchObject({ present: false, serial: "FAKE-dial" });

  // A second Knob module pulled out before its join has ended.
  const knob = h.fake.add("knob");
  h.fake.unplug(knob);
  messages = await told(); // a leave before the announce logs nothing
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ type: "module", module: "knob2", present: false, kind: "knob", hub: "base", serial: "FAKE-knob-2" });
  expect(messages[0]).toEqual(await inHello("knob2"));

  // A join that is announced is told by its announce alone: one message.
  h.fake.add("fader");
  messages = await told("joined fader2 ");
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ type: "module", module: "fader2", present: true, serial: "FAKE-fader-2" });
  // And the Module pulled out, plugged in again, joins as any does: nothing of it was told twice.
  h.fake.plug("knob", "FAKE-knob-2");
  messages = await told("joined knob2 ");
  expect(messages.map((m) => [m.module, m.present])).toEqual([["knob2", true]]);
  expect(Object.keys(mirror.modules!).sort()).toEqual(Object.keys((await h.client()).hello.modules).sort()); // the Mirror keeps them as they came
});
