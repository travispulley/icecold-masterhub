// The Roller module: the Service joins it, reads its firmware version (one GET `2e` at each join), announces it, hears it, and
// sends it nothing else. Nothing here touches a device: the Service runs on the simulated MasterHub (whose Roller module allows
// that one GET and no other report, so anything else that reaches it is a violation) and, once, on a regular file standing in
// for a hidraw node.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { TIMINGS } from "../src/constants";
import type { Kind } from "../src/messages";
import { MasterHub } from "../src/masterhub";
import { Modules } from "../src/modules";
import { parseInput } from "../src/protocol/parse";
import { brightnessReport, lightReport, modeReport } from "../src/protocol/reports";
import { createGuard } from "../src/transport/guard";
import { createHidrawTransport } from "../src/transport/hidraw";
import type { Attached, TransportListener } from "../src/transport/types";
import { boot, until, type Harness } from "./harness";
import { solidPng } from "./jpeg-shape";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

const SIX: Kind[] = ["base", "key", "fader", "knob", "dial", "roller"];
const SLEPT_MS = 8000;

/** A MasterHub with a Roller module besides the five others, once all six have joined. */
async function withRoller(o: Parameters<typeof boot>[0] = {}): Promise<void> {
  h = await boot({ ...o, fake: { modules: SIX } });
  await h.joined(6);
}

/** Everything any Roller module this simulation has had has received, plugged in then or not. */
const toRoller = () => h.fake.receivedAll().filter((m) => m.kind === "roller").flatMap((m) => m.log);
/** How many times a Roller module has joined, by the Service's log (`roller`, `roller2`, and so on). */
const rollerJoins = () => h.logs.filter((l) => /^joined roller\d* /.test(l)).length;
/** Only the firmware-version read has reached any Roller module: one GET `2e` for each join, and nothing else. */
const onlyFirmwareReads = () => expect(toRoller().map((m) => `${m.type} ${m.bytes[0].toString(16)}`)).toEqual(Array(rollerJoins()).fill("get 2e"));

test("a Roller module joins and is announced", async () => {
  await withRoller();
  const { modules } = (await h.client()).hello;
  expect(modules.roller).toMatchObject({ present: true, kind: "roller", rollers: [{}, {}], serial: "FAKE-roller", hub: "base", pad: expect.any(String) });
  expect(h.logs.filter((l) => l.startsWith("joined roller "))).toEqual(["joined roller serial=FAKE-roller firmware=01.00.03.01"]);
  onlyFirmwareReads();
  expect(rollerJoins()).toBe(1);
});

test("a Roller module that does not answer the firmware-version read is announced all the same", async () => {
  h = await boot({ fake: { modules: ["base"] } });
  await h.joined(1);
  const c = await h.client();
  h.fake.noAnswer(0x2e);
  h.fake.plug("roller");
  expect(await c.next((m) => m.type === "module" && m.module === "roller")).toMatchObject({ present: true });
  expect(h.logs.filter((l) => l.includes("roller"))).toEqual([
    expect.stringMatching(/^could not read the firmware version of roller serial=FAKE-roller: /),
    "joined roller serial=FAKE-roller firmware=unknown",
  ]);
  // It is heard, as any Roller module is.
  h.fake.input("roller", "01 2a 04 00 01 02 01 ff");
  expect(await c.next((m) => m.type === "roller")).toEqual({ type: "roller", module: "roller", index: 0, clicks: 1 });
  h.fake.noAnswer(0x2e, false);
  onlyFirmwareReads();
});

test("a Roller module is announced when it is plugged in, and absent when it is unplugged", async () => {
  await withRoller();
  const c = await h.client();
  h.fake.unplug("roller");
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "roller", present: false });
  h.fake.plug("roller");
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "roller", present: true, hub: "base" });
  onlyFirmwareReads();
});

test("a MasterHub made with no list has no Roller module, and hello still names one", async () => {
  h = await boot();
  await h.joined();
  const { modules } = (await h.client()).hello;
  expect(modules.roller).toMatchObject({ present: false, kind: "roller", rollers: [{}, {}], serial: null });
  expect(Object.keys(modules)).toEqual(["base", "key", "fader", "knob", "dial", "roller"]);
  expect(h.fake.units("roller")).toEqual([]);
});

test("nothing but the firmware-version read reaches a Roller module, whatever the Service does", async () => {
  let slept = 0;
  let fire!: (awayMs: number) => void;
  await withRoller({ sleptMs: () => slept, resume: (onResume) => { fire = onResume; return () => {}; }, stateDir: mkdtempSync(`${tmpdir()}/roller-state-`) });
  const nothing = onlyFirmwareReads;
  nothing();
  const c = await h.client();

  // A Client sets a Light on each Module that has some, a Screen's brightness and a picture.
  for (const module of ["base", "fader", "knob"]) {
    c.send({ type: "light", module, colour: "#ff0000", id: module });
    await c.next((m) => m.type === "light" && m.id === module);
    nothing();
  }
  c.send({ type: "screen", module: "key", brightness: 55, id: "s" });
  await c.next((m) => m.type === "screen" && m.id === "s");
  c.image({ type: "image", module: "dial", id: "i" }, await solidPng(240, 240, [0, 200, 0]));
  await c.next((m) => m.type === "image" && m.id === "i");
  nothing();

  // Undo and redo, a Preset saved and loaded.
  c.send({ type: "undo", id: "u" });
  await c.next((m) => m.type === "history");
  c.send({ type: "redo", id: "r" });
  await c.next((m) => m.type === "history");
  c.send({ type: "preset", slot: 1, action: "save", name: "Roller", id: "ps" });
  await c.next((m) => m.type === "preset" && m.slot === 1);
  c.send({ type: "light", module: "base", colour: "#0000ff", id: "b2" });
  await c.next((m) => m.type === "light" && m.id === "b2");
  c.send({ type: "preset", slot: 1, action: "load", id: "pl" });
  expect((await c.next((m) => m.type === "light" && m.id === "pl")).colour).toBe("#ff0000"); // the Preset's Base, back
  await h.quiet();
  nothing();

  // The machine sleeps and wakes: every Module joins again, the Roller module with its firmware version read and nothing else sent.
  const before = h.logs.filter((l) => l.startsWith("joined roller ")).length;
  h.fake.suspend();
  slept += SLEPT_MS;
  fire(SLEPT_MS);
  await until(() => h.logs.filter((l) => l.startsWith("joined roller ")).length > before, 3000);
  await h.joined(12);
  await h.quiet();
  nothing();

  // Unplugged and plugged again.
  h.fake.unplug("roller");
  await c.next((m) => m.type === "module" && m.module === "roller" && !m.present, 2000);
  h.fake.plug("roller");
  await c.next((m) => m.type === "module" && m.module === "roller" && m.present, 2000);
  await h.quiet();
  nothing();

  await h.stop();
  nothing();
});

test("a Light or a Screen write to a Roller module is refused", async () => {
  await withRoller();
  const c = await h.client();
  // What the Service says today of a Key module named in a `light` write is the sentence a Roller module gets.
  c.send({ type: "light", module: "key", colour: "#ff0000", id: "k" });
  const keyLight = await c.next((m) => m.type === "error" && m.id === "k");
  c.send({ type: "light", module: "roller", colour: "#ff0000", id: "l" });
  const light = await c.next((m) => m.type === "error" && m.id === "l");
  expect(light).toEqual({ ...keyLight, id: "l" });
  expect(light.message).toBe("module must be the name of a Base, a Fader module or a Knob module, such as base, fader or knob");

  c.send({ type: "light", module: "roller", index: 0, colour: "#ff0000", id: "l2" });
  expect((await c.next((m) => m.type === "error" && m.id === "l2")).message).toBe(light.message);

  c.send({ type: "screen", module: "fader", brightness: 50, id: "f" });
  const faderScreen = await c.next((m) => m.type === "error" && m.id === "f");
  c.send({ type: "screen", module: "roller", brightness: 50, id: "s" });
  const screen = await c.next((m) => m.type === "error" && m.id === "s");
  expect(screen).toEqual({ ...faderScreen, id: "s" });
  expect(screen.message).toBe("module must be the name of a Key module or a Dial module, such as key or dial");

  c.image({ type: "image", module: "roller", id: "p" }, await solidPng(72, 72, [220, 0, 0]));
  expect((await c.next((m) => m.type === "error" && m.id === "p")).message).toBe("module must be the name of a Key module or a Dial module, such as key or dial");

  await h.quiet();
  onlyFirmwareReads();
});

test("saved state with a Roller module present is read back", async () => {
  const stateDir = mkdtempSync(`${tmpdir()}/roller-state-`);
  await withRoller({ stateDir });
  let c = await h.client();
  c.send({ type: "light", module: "base", colour: "#00ff00", id: "b" });
  await c.next((m) => m.type === "light" && m.id === "b");
  const changed = (await h.client()).hello.modules.base;
  expect(changed).toMatchObject({ kind: "base", light: { colour: "#00ff00" } });
  await h.stop();
  expect(readFileSync(`${stateDir}/state.json`, "utf8")).not.toContain("roller");

  await withRoller({ stateDir });
  expect(h.logs.filter((l) => /unusable|unreadable/.test(l))).toEqual([]);
  c = await h.client();
  expect(c.hello.modules.base).toMatchObject({ light: { colour: "#00ff00" } });
  expect(c.hello.modules.roller.present).toBe(true);
});

test("a second Roller module is roller2", async () => {
  await withRoller();
  const c = await h.client();
  h.fake.plug("roller", "FAKE-roller-2");
  await c.next((m) => m.type === "module" && m.module === "roller2" && m.present);
  const { modules } = (await h.client()).hello;
  expect(modules.roller2).toMatchObject({ kind: "roller", present: true, serial: "FAKE-roller-2", rollers: [{}, {}] });
  expect(h.logs).toContain("joined roller2 serial=FAKE-roller-2 firmware=01.00.03.01");
  onlyFirmwareReads();
});

test("the guard lets one thing through to a Roller module: the firmware-version read", () => {
  const g = createGuard();
  const NOTHING = "the roller module is sent only GET 2e";
  const bytes = (n: number, ...lead: number[]) => { const r = new Uint8Array(n); r.set(lead); return r; };
  // A report that is right for a Knob module's Lighting, and the sizes of every kind's output report.
  expect(g.output("roller", lightReport("knob", "all", "brightness", 4), 0)).toBe(NOTHING);
  expect(g.output("roller", bytes(64), 0)).toBe(NOTHING);
  expect(g.output("roller", bytes(320), 0)).toBe(NOTHING);
  expect(g.output("roller", bytes(64, 0x02, 0x2c), 0)).toBe(NOTHING);
  expect(g.set("roller", modeReport("key", true))).toBe(NOTHING);
  expect(g.set("roller", brightnessReport("dial", 40))).toBe(NOTHING);
  expect(g.set("roller", bytes(32, 0x03, 0x34, 0x28))).toBe(NOTHING);
  // The one read: proven on the device (protocol.md, "Roller module"). Every other GET, the firmware's own and other kinds', is refused.
  expect(g.get("roller", 0x2e)).toBeNull();
  for (const id of [0x2d, 0x2f, 0x30, 0x31, 0x32, 0x33, 0x36, 0x3b, 0x48, 0x4b]) expect(g.get("roller", id)).toBe(`GET ${id.toString(16)} is not on the roller allow list`);
  expect(() => g.reset("roller")).not.toThrow();
  // The same after a reset, and what it does for the other kinds is untouched.
  expect(g.get("roller", 0x2e)).toBeNull();
  expect(g.get("roller", 0x30)).toBe("GET 30 is not on the roller allow list");
  expect(g.output("roller", bytes(64, 0x02, 0x2c), 0)).toBe(NOTHING);
  expect(g.get("knob", 0x2e)).toBeNull();
  expect(g.output("knob", lightReport("knob", "all", "brightness", 4), 0)).toBeNull();
});

test("a write to a Roller module's node is refused before it is made, and of the GETs only the firmware-version read is made", async () => {
  // A hidraw node that is a regular file: a write that got through would leave bytes in it, and the ioctl double counts calls.
  const sys = mkdtempSync(`${tmpdir()}/roller-sys-`), dev = mkdtempSync(`${tmpdir()}/roller-dev-`);
  mkdirSync(`${sys}/hidrawR/device`, { recursive: true });
  writeFileSync(`${sys}/hidrawR/device/uevent`, "HID_ID=0003:00002516:00000204\nHID_UNIQ=ROLLER-FILE\n");
  writeFileSync(`${dev}/hidrawR`, "");
  const logs: string[] = [], joined: Attached[] = [];
  const calls: number[] = [];
  const t = createHidrawTransport({
    log: (l) => logs.push(l), timings: { ...TIMINGS, rescanMs: 20, inputPollMs: 3_600_000 }, root: sys, dev,
    ioctl: (_fd, _request, buf) => { calls.push(buf[0]); return 32; },
  });
  const listener: TransportListener = { joined: (m) => joined.push(m), left: () => {}, input: () => {} };
  await t.start(listener);
  await until(() => joined.length === 1);
  expect(joined[0]).toMatchObject({ kind: "roller", serial: "ROLLER-FILE" });
  const id = joined[0].id;

  await t.write(id, [lightReport("knob", "all", "brightness", 4), new Uint8Array(64), new Uint8Array(320)]);
  await t.setFeature(id, modeReport("key", true));
  for (const report of [0x30, 0x33]) await expect(t.getFeature(id, report)).rejects.toThrow(/refused GET/);
  expect((await t.getFeature(id, 0x2e))[0]).toBe(0x2e);
  expect(readFileSync(`${dev}/hidrawR`)).toHaveLength(0);
  expect(calls).toEqual([0x2e]); // the one ioctl made: the firmware-version read
  expect(logs.filter((l) => l.startsWith("refused roller"))).toHaveLength(3 + 1 + 2);
  expect(logs.filter((l) => l.startsWith("refused") && !l.startsWith("refused roller"))).toEqual([]);
  await t.stop();
});

// ---- What a person does to the rollers: each step is a Control event ----

/** Every Control event the report gives, once the Service has gone quiet. */
async function heard(c: Awaited<ReturnType<Harness["client"]>>, report: string, module = "roller"): Promise<any[]> {
  h.fake.input(module, report);
  return c.collect(60);
}

test("a step of a roller is one Control event", async () => {
  await withRoller();
  const c = await h.client();
  expect(await heard(c, "01 2a 04 00 01 02 01 ff")).toEqual([{ type: "roller", module: "roller", index: 0, clicks: 1 }]);
  expect(await heard(c, "01 2a 04 00 01 02 ff 00")).toEqual([{ type: "roller", module: "roller", index: 1, clicks: -1 }]);
});

test("both rollers can step in one report", async () => {
  await withRoller();
  const c = await h.client();
  expect(await heard(c, "01 2a 04 00 01 02 00 01")).toEqual([
    { type: "roller", module: "roller", index: 0, clicks: -1 },
    { type: "roller", module: "roller", index: 1, clicks: 1 },
  ]);
});

test("a report that is not a roller turn gives nothing", async () => {
  await withRoller();
  const c = await h.client();
  await h.quiet();
  const logged = h.logs.length;
  for (const report of [
    "01 2a 05 00 00 03 01 ff ff", // a Knob's turn
    "01 2a 04 00 00 02 01 ff", // event 00
    "01 2a 04 00 01 02 02 7f", // bytes that are not steps
    "01 2a 03 00 01 02 01", // short: the length says one value where the count says two (a report here is padded to 64 bytes, as a hidraw read is, so a report cut off at its end reads as zeros)
    "01 2c 01 00 00", // another tag
    "01 2a 04 00 01 02 ff ff", // neither roller stepped
    "01 2a 05 00 01 03 01 ff ff", // a count that is not 2
  ]) expect(await heard(c, report)).toEqual([]);
  expect(h.logs.slice(logged)).toEqual([]);
});

test("a report cut off short is read as nothing", () => {
  // Handed to the parser as it is, with no padding: the report ends before the second value.
  const held = { keys: [], faders: [], knobs: [], dial: false };
  const bytes = (hex: string) => Uint8Array.from(hex.split(" ").map((b) => parseInt(b, 16)));
  expect(parseInput("roller", bytes("01 2a 04 00 01 02 01"), held)).toEqual([]);
  expect(parseInput("roller", bytes("01 2a 04 00 01 02"), held)).toEqual([]);
  expect(parseInput("roller", bytes("01 2a 04 00 01 02 01 ff"), held)).toEqual([{ type: "roller", index: 0, clicks: 1 }]);
});

test("a roller's steps are not held state", async () => {
  await withRoller();
  const before = (await h.client()).hello.modules.roller;
  const c = await h.client();
  for (let i = 0; i < 10; i++) h.fake.input("roller", i % 2 ? "01 2a 04 00 01 02 ff 00" : "01 2a 04 00 01 02 01 ff");
  expect(await c.collect(60)).toHaveLength(10);
  expect((await h.client()).hello.modules.roller).toEqual(before);
});

test("the Hand turns a roller with the device's own bytes", async () => {
  await withRoller();
  const c = await h.client();
  expect(h.hand.turnRoller(1, -3)).toBeUndefined();
  expect(await c.collect(60)).toEqual(Array(3).fill({ type: "roller", module: "roller", index: 1, clicks: -1 }));
  expect(h.hand.turnRoller(0, 2)).toBeUndefined();
  expect(await c.collect(60)).toEqual(Array(2).fill({ type: "roller", module: "roller", index: 0, clicks: 1 }));
});

test("simulate turns a roller", async () => {
  await withRoller({ simulated: true });
  const c = await h.client();
  const sim = (op: object) => ({ type: "simulate", ...op });

  c.send(sim({ control: "roller", index: 1, clicks: 2 }));
  expect(await c.collect(60)).toEqual(Array(2).fill({ type: "roller", module: "roller", index: 1, clicks: 1 }));
  c.send(sim({ control: "roller", index: 0, clicks: -1 }));
  expect(await c.collect(60)).toEqual([{ type: "roller", module: "roller", index: 0, clicks: -1 }]);

  c.send(sim({ add: "roller" }));
  await c.next((m) => m.type === "module" && m.module === "roller2" && m.present, 3000);
  c.send(sim({ control: "roller", module: "roller2", index: 0, clicks: 2 }));
  expect((await c.collect(60)).filter((m) => m.type === "roller")).toEqual(Array(2).fill({ type: "roller", module: "roller2", index: 0, clicks: 1 }));

  const refused: [object, string][] = [
    [{ control: "roller", index: 2, clicks: 1 }, "index must be an integer 0 to 1"],
    [{ control: "roller", index: 0, down: true }, "a roller takes clicks"],
    [{ control: "roller", index: 0, clicks: 0 }, "clicks must be an integer 1 to 100, or -1 to -100: positive is down"],
    [{ control: "roller", module: "knob", index: 0, clicks: 1 }, "knob has no roller: module must name a Module of the Control's kind"],
  ];
  for (const [op, message] of refused) {
    c.send(sim({ ...op, id: "r" }));
    expect(await c.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message, id: "r" });
  }
  await h.quiet();
});

test("simulate refuses a roller that is not there, as for any absent Module", async () => {
  h = await boot({ simulated: true });
  await h.joined();
  const c = await h.client();
  c.send({ type: "simulate", control: "roller", index: 0, clicks: 1, id: "a" });
  const roller = await c.next((m) => m.type === "error");
  c.send({ type: "simulate", control: "dial", clicks: 1, module: "dial2", id: "a" });
  const absent = await c.next((m) => m.type === "error");
  expect(roller).toEqual({ type: "error", code: "bad-value", message: "the Roller module is not plugged in", id: "a" });
  expect(absent.message).toBe("there is no Module dial2");
});

test("a second Roller module's steps carry its name", async () => {
  await withRoller();
  const c = await h.client();
  h.fake.plug("roller", "FAKE-roller-2");
  await c.next((m) => m.type === "module" && m.module === "roller2" && m.present);
  expect(await heard(c, "01 2a 04 00 01 02 ff 01", "FAKE-roller-2")).toEqual([{ type: "roller", module: "roller2", index: 1, clicks: 1 }]);
  expect(await heard(c, "01 2a 04 00 01 02 00 ff", "roller")).toEqual([{ type: "roller", module: "roller", index: 0, clicks: -1 }]);
  expect(h.hand.turnRoller(1, 1, "roller2")).toBeUndefined();
  expect(await c.collect(60)).toEqual([{ type: "roller", module: "roller2", index: 1, clicks: 1 }]);
});

test("the Service says where a Roller module lies", async () => {
  await withRoller();
  const c = await h.client();
  /** Pulls the Roller module out and plugs it in again on that pad, and returns what the Service then says of it. */
  const seatedOn = async (pad: string) => {
    h.fake.unplug("roller");
    await c.next((m) => m.type === "module" && m.module === "roller" && !m.present);
    h.fake.plug("roller", "FAKE-roller", 0, pad);
    return c.next((m) => m.type === "module" && m.module === "roller" && m.present);
  };
  // Seen: on 1.4.3 it lies across row 0 and hangs two cells over the Base's left edge.
  expect(await seatedOn("1.4.3")).toMatchObject({ hub: "base", pad: "1.4.3", cells: { column: -2, row: 0, columns: 4, rows: 1 }, turn: 0 });
  expect((await h.client()).hello.modules.roller).toMatchObject({ pad: "1.4.3", cells: { column: -2, row: 0, columns: 4, rows: 1 }, turn: 0 });
  // A pad the table does not hold: it lies nowhere the Service knows.
  expect(await seatedOn("2.1.1")).toMatchObject({ hub: "base", pad: "2.1.1", cells: null, turn: null });
  expect((await h.client()).hello.modules.roller).toMatchObject({ cells: null, turn: null });
  // By the rule, not seen: a bottom-edge pad holds it standing with its contacts at the bottom, a top-edge pad standing with them at the top.
  expect(await seatedOn("4.1")).toMatchObject({ cells: { column: 3, row: 1, columns: 1, rows: 4 }, turn: 90 });
  expect(await seatedOn("1.3.1")).toMatchObject({ cells: { column: 2, row: 0, columns: 1, rows: 4 }, turn: 270 });
});

test("a Roller module on a Base the table does not fit has no cells and no turn", () => {
  const names = new Modules();
  names.claim("base", "B", "3-9.2.1.1"); // a Base wired differently: its controller is not at 1.4.4
  names.claim("roller", "R", "3-9.2.1.3");
  expect(new MasterHub(names).entry("roller")).toMatchObject({ hub: "base", pad: "2.1.3", cells: null, turn: null });
});
