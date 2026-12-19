// The `module` write: two Module names change hands (`swap`), or one is forgotten (`forget`). Everything kept under a name
// stays with the name; neither is an undo step; both are kept in modules.json at once.
import { ledSeats } from "../src/leds/layout";
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, until, type Harness, type TestClient } from "./harness";
import type { KeyEntry, Kind } from "../src/messages";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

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

const ALL: Kind[] = ["base", "key", "fader", "knob", "dial"];
const RED: [number, number, number] = [220, 0, 0];
const error = (c: TestClient) => c.next((m) => m.type === "error", 3000);
/** Until the Key module of that serial was last sent a picture whose Key 0 is that colour. */
async function key0Sent(serial: string, rgb: [number, number, number], ms = 3000): Promise<void> {
  const end = performance.now() + ms;
  for (;;) {
    const sent = h.fake.images(serial).at(-1);
    if (sent && near(pixel(await decodeRgb(sent), 41, 37), rgb)) return;
    if (performance.now() > end) throw new Error(`the Key module ${serial} does not show ${rgb} on Key 0 within ${ms} ms`);
    await Bun.sleep(5);
  }
}

test("swap: the two names change hands; the look and the Placements of each name show on the other Module, both leave and join again, and it is kept", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "mh-swap-"));
  dirs.push(stateDir);
  h = await boot({ stateDir, simulated: true, fake: { hubs: [ALL, ["base", "key", "fader"]] } });
  await h.joined(8);
  const c = await h.client();
  // `key` is red on Key 0 at brightness 70, with a Placement on Key 5; `key2` is left as it starts.
  c.image({ type: "image", module: "key", index: 0 }, await solidPng(72, 72, RED));
  c.send({ type: "screen", module: "key", brightness: 70 });
  c.send({ type: "light", module: "fader2", colour: "#0000ff" });
  c.send({ type: "place", applet: "count", places: ["key:5"], id: "p" });
  const placed = await c.next((m) => m.type === "placement" && m.id === "p", 5000);
  await key0Sent("FAKE-key", RED);
  await until(() => h.fake.brightness("FAKE-key") === 70);
  const history = (await h.client()).hello.history;
  await h.quiet();
  c.inbox.length = 0;

  c.send({ type: "module", module: "key2", swap: "key", id: "s" });
  const told = [await c.next((m) => m.type === "module" && m.id === "s", 3000), await c.next((m) => m.type === "module" && m.id === "s", 3000)];
  expect(told.map((m) => [m.module, m.present, m.serial, m.hub])).toEqual([["key2", false, "FAKE-key", "base"], ["key", false, "FAKE-key-2", "base2"]]);
  // Each joins again under its new name, and is given what that name holds.
  const back = [await c.next((m) => m.type === "module" && m.present, 3000), await c.next((m) => m.type === "module" && m.present, 3000)];
  expect(back.map((m) => [m.module, m.serial]).sort()).toEqual([["key", "FAKE-key-2"], ["key2", "FAKE-key"]]);
  await key0Sent("FAKE-key-2", RED);
  await key0Sent("FAKE-key", [0, 0, 0]);
  expect(h.fake.brightness("FAKE-key-2")).toBe(70);
  expect(h.fake.brightness("FAKE-key")).toBe(40);
  expect(h.logs).toContain("modules: key2 and key changed hands");
  // Neither Module was closed or handed back: each got the software-mode SET again, and nothing the referee minds.
  expect(h.fake.mode("FAKE-key")).toBe("software");
  expect(h.fake.mode("FAKE-key-2")).toBe("software");

  // The Placement stays on `key:5`, which is on the other Module now; the hand follows the names.
  const hello = (await h.client()).hello;
  expect(hello.placements).toMatchObject([{ placement: placed.placement, places: ["key:5"], state: "running" }]);
  expect(hello.history).toEqual(history); // no undo step
  h.hand.key(5, true, "key");
  expect(await c.next((m) => m.type === "key", 3000)).toEqual({ type: "key", module: "key", index: 5, down: true });
  expect(await c.next((m) => m.type === "applet-log" && m.placement === placed.placement && m.line === "count 1", 3000)).toBeDefined();
  expect(h.fake.received("FAKE-key-2").length).toBeGreaterThan(0);
  h.hand.key(5, false, "key");

  // Kept at once, and still so after a restart; an undo does not swap them back.
  expect(JSON.parse(readFileSync(join(stateDir, "modules.json"), "utf8")).modules).toMatchObject({ key: { serial: "FAKE-key-2" }, key2: { serial: "FAKE-key" } });
  c.send({ type: "undo" });
  await c.next((m) => m.type === "history", 3000);
  expect((await h.client()).hello.modules.key.serial).toBe("FAKE-key-2");
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = await boot({ stateDir, fake: { hubs: [ALL, ["base", "key", "fader"]] } });
  await h.joined(8);
  const m = (await h.client()).hello.modules;
  expect([m.key.serial, m.key.hub, m.key2.serial, m.key2.hub]).toEqual(["FAKE-key-2", "base2", "FAKE-key", "base"]);
});

test("swap with a Module that is out, and with a name nothing is bound to; what is refused", async () => {
  h = await boot({ fake: { modules: [...ALL, "dial"] } });
  await h.joined(6);
  const c = await h.client();
  h.fake.unplug("FAKE-dial-2");
  await c.next((m) => m.type === "module" && !m.present);
  c.send({ type: "module", module: "dial", swap: "dial2" });
  // Only the attached one leaves and joins again, under the other name.
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "dial", present: false, serial: "FAKE-dial" });
  const told = [await c.next((m) => m.type === "module"), await c.next((m) => m.type === "module")];
  expect(told.map((m) => [m.module, m.present, m.serial])).toEqual([["dial", false, "FAKE-dial-2"], ["dial2", false, "FAKE-dial"]]);
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "dial2", present: true, serial: "FAKE-dial" });
  expect(h.logs.filter((l) => l.startsWith("joined dial2 ")).at(-1)).toBe("joined dial2 serial=FAKE-dial firmware=01.00.04.00"); // its firmware was read once, at its first join

  const refused: [object, string][] = [
    [{ module: "dial", swap: "dial" }, "swap must be the name of another Module of the same kind as dial"],
    [{ module: "dial", swap: "knob" }, "swap must be the name of another Module of the same kind as dial"],
    [{ module: "dial", swap: "dial3" }, "there is no Module dial3"],
    [{ module: "dial7", forget: true }, "there is no Module dial7"],
    [{ module: "dial" }, "a module message takes exactly one of swap or forget"],
    [{ module: "dial", swap: "dial2", forget: true }, "a module message takes exactly one of swap or forget"],
    [{ module: "dial", forget: "yes" }, "forget must be true"],
    [{ module: "dials", forget: true }, "module must be the name of a Module, such as key, fader2 or dial"],
  ];
  for (const [w, message] of refused) {
    c.send({ type: "module", ...w, id: "r" });
    expect(await error(c)).toEqual({ type: "error", code: "bad-value", message, id: "r" });
  }
});

test("forget: only a Module that is out and holds no Place of a Placement in force; its name is unbound and what was kept under it dropped", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "mh-forget-"));
  dirs.push(stateDir);
  h = await boot({ stateDir, fake: { modules: [...ALL, "key", "key"] } });
  await h.joined(7);
  const c = await h.client();
  c.send({ type: "screen", module: "key2", brightness: 81 });
  c.image({ type: "image", module: "key2", index: 4 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image");
  c.send({ type: "place", applet: "solid", places: ["key2:0"], id: "p" });
  const placed = await c.next((m) => m.type === "placement" && m.id === "p", 5000);

  c.send({ type: "module", module: "key2", forget: true, id: "f" });
  expect(await error(c)).toEqual({ type: "error", code: "bad-value", message: "the Key module key2 is plugged in: a Module is forgotten only while it is out", id: "f" });
  h.fake.unplug("FAKE-key-2");
  await c.next((m) => m.type === "module" && !m.present);
  c.send({ type: "module", module: "key2", forget: true, id: "f" });
  expect(await error(c)).toEqual({ type: "error", code: "bad-value", message: `key2:0 is held by solid (${placed.placement}): remove it before key2 is forgotten`, id: "f" });
  c.send({ type: "placement", placement: placed.placement, remove: true });
  await c.next((m) => m.type === "placement" && m.removed);
  const history = (await h.client()).hello.history;

  c.send({ type: "module", module: "key2", forget: true, id: "f" });
  expect(await c.next((m) => m.type === "module")).toEqual({ type: "module", module: "key2", forgotten: true, present: false, id: "f" });
  expect(h.logs).toContain("modules: key2 forgotten");
  let hello = (await h.client()).hello;
  expect(Object.keys(hello.modules)).toEqual(["base", "key", "key3", "fader", "knob", "dial", "roller"]);
  expect(Object.keys(hello.shown).sort()).toEqual(["dial", "key", "key3", "lights"]);
  // No undo step; and the two steps that changed only what key2 held are gone from the list, told once. The Placement steps stay.
  expect(history.steps.map((s) => s.text)).toEqual(["key2 Key module Screen: brightness 81", "key2 Key 4: image set", "Placed Solid on key2 Key 0", "Removed Solid from key2 Key 0"]);
  expect(hello.history).toEqual({ undo: 2, redo: 0, at: 2, steps: history.steps.slice(2) });
  expect(await c.next((m) => m.type === "history" && m.at === 2 && m.steps[0].text.startsWith("Placed"))).toEqual({ type: "history", ...hello.history });
  expect((await h.http("/image/key2/4")).status).toBe(404);
  expect((await h.http("/shown/key2")).status).toBe(404);
  c.send({ type: "screen", module: "key2", brightness: 50, id: "w" });
  expect(await error(c)).toMatchObject({ message: "there is no Module key2", id: "w" });
  // Kept at once: the name, and the state without what it held.
  expect(Object.keys(JSON.parse(readFileSync(join(stateDir, "modules.json"), "utf8")).modules)).toEqual(["base", "key", "key3", "fader", "knob", "dial"]);
  const state = join(stateDir, "state.json");
  await until(() => existsSync(state) && !("key2" in JSON.parse(readFileSync(state, "utf8")).brightness) && "key3" in JSON.parse(readFileSync(state, "utf8")).brightness, 3000);
  // An undo step from before puts back only what there is.
  c.send({ type: "undo", id: "u" });
  await c.next((m) => m.type === "history" && m.id === "u");
  expect(Object.keys((await h.client()).hello.modules)).toEqual(["base", "key", "key3", "fader", "knob", "dial", "roller"]);

  // Plugged in again it is a Module never seen: the lowest free name, and the defaults.
  h.fake.plug("key", "FAKE-key-2");
  expect(await c.next((m) => m.type === "module" && m.present)).toMatchObject({ module: "key2", serial: "FAKE-key-2", screen: { brightness: 40, panel: null } });
  hello = (await h.client()).hello;
  expect((hello.modules.key2 as KeyEntry).keys[4].image).toBeNull();
  expect(h.fake.brightness("FAKE-key-2")).toBe(40);
});

test("forgetting a kind name leaves the name, unbound and at the defaults; the next Module of the kind takes it", async () => {
  h = await boot({ fake: { modules: [...ALL, "knob"] } });
  await h.joined(6);
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 0, colour: "#ff0000", brightness: 60, effect: "static" });
  await c.next((m) => m.type === "light");
  h.fake.unplug("FAKE-knob");
  await c.next((m) => m.type === "module" && !m.present);
  c.send({ type: "module", module: "knob", forget: true, id: "f" });
  expect(await c.next((m) => m.type === "module")).toEqual({
    type: "module", module: "knob", id: "f", present: false, kind: "knob", hub: null, pad: null, cells: null, turn: null, serial: null,
    firmware: null, leds: { count: 9, each: false, seats: ledSeats("knob").map((s) => ({ ...s })) }, // what was read of the forgotten Module's firmware went with it
    knobs: Array(3).fill({ down: false, light: { colour: "#ffffff", brightness: 4, effect: "off" } }),
  });
  expect(Object.keys((await h.client()).hello.modules)).toEqual(["base", "key", "fader", "knob", "knob2", "dial", "roller"]);
  h.fake.plug("knob", "NEW");
  expect(await c.next((m) => m.type === "module" && m.present)).toMatchObject({ module: "knob", serial: "NEW" });
  expect(h.fake.lights("NEW")[0]).toMatchObject({ brightness: 4, effect: "off" });
});

// --- A swap and what is still on its way to a Module ---

const joins = () => h.logs.filter((l) => l.startsWith("joined ")).length;
/** How many output reports (Lighting, or the chunks of pictures) the Module of that serial has been sent since it was plugged in. */
const outputs = (serial: string) => h.fake.received(serial).filter((r) => r.type === "output").length;
/** Places `flood` there and waits until it is placed: a new colour on its Lights and a new picture on its Keys and Dial, as fast as they go out. */
async function flood(c: TestClient, places: string[]): Promise<void> {
  const id = `flood ${places[0]}`;
  c.send({ type: "place", applet: "flood", places, id });
  await c.next((m) => m.type === "placement" && m.id === id, 5000);
}
/** Every write to that Module takes `ms` from now on; resolves once one that does is under way. */
async function slow(serial: string, ms: number): Promise<void> {
  const before = h.fake.images(serial).length;
  h.fake.slowWrites(serial, ms);
  await until(() => h.fake.images(serial).length > before, 3000);
}
/** Until the log holds that line `times` times, looked for every millisecond, so what follows comes close behind it. */
async function logged(line: string, times = 1, ms = 3000): Promise<void> {
  const end = performance.now() + ms;
  while (h.logs.filter((l) => l === line).length < times) {
    if (performance.now() > end) throw new Error(`no log line "${line}" within ${ms} ms`);
    await Bun.sleep(1);
  }
}
/** The software-mode SETs and the GETs among some feature calls, as text: what a join sends before anything else. */
const joinCalls = (calls: { type: string; bytes: Uint8Array }[]) => calls
  .filter((r) => r.type === "get" || ([0x3a, 0x49].includes(r.bytes[1]) && r.bytes[2] === 1))
  .map((r) => `${r.type} ${Array.from(r.bytes.subarray(0, 3), (x) => x.toString(16).padStart(2, "0")).join(" ")}`);
/** The last mode SET each Key and Dial module there has been was sent, by serial: `03 3a 00` and `03 49 00` are the hand-back. */
const lastModeSets = () => Object.fromEntries(h.fake.receivedAll().filter((m) => m.kind === "key" || m.kind === "dial").map((m) => {
  const last = m.log.filter((r) => r.type === "set" && [0x3a, 0x49].includes(r.bytes[1])).at(-1);
  return [m.serial, last ? Array.from(last.bytes.subarray(0, 3), (x) => x.toString(16).padStart(2, "0")).join(" ") : "none"];
}));

test("swap while an Applet animates the Lights: a Fader module, a Knob module and a Base are each sent Lighting no sooner under the new name than the pace allows", async () => {
  h = await boot({ timings: { lightIntervalMs: 60 }, fake: { hubs: [ALL, ["base", "fader", "knob"]] } });
  await h.joined(8);
  const c = await h.client();
  await flood(c, ["fader:0", "knob:0", "base"]);
  for (const kind of ["fader", "knob", "base"]) {
    // A steady stream first, so the Module's last report is never long past when the names change hands; the other name's
    // Module was last sent one long ago.
    for (const serial of [`FAKE-${kind}`, `FAKE-${kind}-2`, `FAKE-${kind}`]) {
      const sent = outputs(serial), before = joins();
      await until(() => outputs(serial) >= sent + 3, 3000);
      c.send({ type: "module", module: kind, swap: `${kind}2` });
      await until(() => joins() >= before + 2, 3000);
      expect(h.fake.violations).toEqual([]);
    }
  }
});

test("swap while pictures are going out to two Key modules: neither is sent software mode or a GET before the write to it has ended", async () => {
  h = await boot({ fake: { hubs: [ALL, ["base", "key"]] } });
  await h.joined(7);
  const c = await h.client();
  await flood(c, ["key:0"]);
  await flood(c, ["key2:0"]);
  const serials = ["FAKE-key", "FAKE-key-2"];
  for (let round = 0; round < 3; round++) {
    for (const serial of serials) await slow(serial, 40);
    const before = joins(), sent = serials.map(outputs);
    c.send({ type: "module", module: "key", swap: "key2" });
    await logged("modules: key and key2 changed hands", round + 1);
    // The write under way to each still takes its time; those after it do not, so each join finds its Screen at rest and ends.
    for (const serial of serials) h.fake.slowWrites(serial, 0);
    await until(() => joins() >= before + 2, 3000);
    // Each shows pictures again under its new name.
    await until(() => serials.every((serial, i) => outputs(serial) > sent[i] + 20), 3000);
    for (const serial of serials) expect([serial, joinCalls(h.fake.duringWrite(serial))]).toEqual([serial, []]);
  }
  expect(Object.values((await h.client()).hello.modules).filter((m) => !m.present && m.kind !== "roller")).toEqual([]);
});

test("a stop a few milliseconds after a swap, while pictures are going out: every Key and Dial module is handed back", async () => {
  for (const wait of [0, 1, 3, 10, 25, 60]) {
    h = await boot({ fake: { hubs: [ALL, ALL] } });
    await h.joined(10);
    const c = await h.client();
    await flood(c, ["key:0", "dial"]);
    await flood(c, ["key2:0", "dial2"]);
    for (const serial of ["FAKE-key", "FAKE-key-2"]) await slow(serial, 40); // `flood` draws on Keys only: the Dials have nothing on its way
    c.send({ type: "module", module: "key", swap: "key2" });
    c.send({ type: "module", module: "dial", swap: "dial2" });
    await logged("modules: dial and dial2 changed hands");
    await Bun.sleep(wait);
    await h.stop();
    expect([wait, h.fake.violations]).toEqual([wait, []]);
    expect([wait, lastModeSets()]).toEqual([wait, { "FAKE-key": "03 3a 00", "FAKE-key-2": "03 3a 00", "FAKE-dial": "03 49 00", "FAKE-dial-2": "03 49 00" }]);
    h = undefined as unknown as Harness;
  }
});

test("a Module pulled out while its join waits for its last write is not joined, and is sent nothing more", async () => {
  h = await boot({ fake: { hubs: [ALL, ["base", "key"]] } });
  await h.joined(7);
  const c = await h.client();
  await flood(c, ["key:0"]);
  await slow("FAKE-key", 150);
  const id = h.fake.received("FAKE-key")[0].id;
  c.send({ type: "module", module: "key", swap: "key2" });
  await logged("modules: key and key2 changed hands");
  h.fake.unplug(id);
  // The other Key module joins under its new name; the one pulled out was sent nothing after its picture.
  await until(() => h.logs.includes("joined key serial=FAKE-key-2"), 3000);
  // Its last write ends, failed, and the wait with it: a join would send its software-mode SET now.
  await until(() => h.logs.some((l) => l.startsWith("write to key failed: ")), 3000);
  await Bun.sleep(10);
  expect(h.fake.received(id).at(-1)!.type).toBe("output");
  expect(h.logs.filter((l) => /^(joined|could not join) key2 /.test(l))).toEqual(["joined key2 serial=FAKE-key-2"]);
  expect((await h.client()).hello.modules).toMatchObject({ key: { present: true, serial: "FAKE-key-2" }, key2: { present: false, serial: "FAKE-key" } });
  // Plugged in again it joins as any Module does, under the name it has now.
  h.fake.plug("key", "FAKE-key");
  expect(await c.next((m) => m.type === "module" && m.present && m.module === "key2", 3000)).toMatchObject({ serial: "FAKE-key" });
});

// --- The nudge is kept under the Module name ---

test("a swap leaves the nudge with the name, and a forget drops it: the Module is back with every nudge 0, 0", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "mh-nudge-"));
  dirs.push(stateDir);
  h = await boot({ stateDir, fake: { modules: [...ALL, "key"] } });
  await h.joined(6);
  const c = await h.client();
  const nudgeOf = async (module: string, index: number) => ((await h.client()).hello.modules[module] as KeyEntry).keys[index].nudge;
  c.send({ type: "nudge", module: "key", index: 3, x: 2, y: -2 });
  c.send({ type: "nudge", module: "key2", index: 1, x: 4, y: 4 });
  await c.next((m) => m.type === "nudge" && m.module === "key2");

  c.send({ type: "module", module: "key", swap: "key2", id: "s" });
  await c.next((m) => m.type === "module" && m.present, 3000);
  await c.next((m) => m.type === "module" && m.present, 3000);
  expect(((await h.client()).hello.modules.key as KeyEntry).serial).toBe("FAKE-key-2"); // the names changed hands
  expect(await nudgeOf("key", 3)).toEqual({ x: 2, y: -2 }); // and each nudge stayed with its name
  expect(await nudgeOf("key", 1)).toEqual({ x: 0, y: 0 });
  expect(await nudgeOf("key2", 1)).toEqual({ x: 4, y: 4 });

  await h.quiet();
  c.inbox.length = 0;
  h.fake.unplug("FAKE-key"); // `key2` now
  expect(await c.next((m) => m.type === "module" && !m.present)).toMatchObject({ module: "key2", serial: "FAKE-key" });
  c.send({ type: "module", module: "key2", forget: true });
  expect(await c.next((m) => m.type === "module" && m.forgotten)).toMatchObject({ module: "key2", forgotten: true });
  const state = join(stateDir, "state.json");
  await until(() => existsSync(state) && Object.keys(JSON.parse(readFileSync(state, "utf8")).nudge ?? { key2: 1 }).join() === "key", 3000);
  h.fake.plug("key", "FAKE-key");
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "key2", serial: "FAKE-key" });
  expect(((await h.client()).hello.modules.key2 as KeyEntry).keys.map((k) => k.nudge)).toEqual(Array(15).fill({ x: 0, y: 0 }));
  expect(await nudgeOf("key", 3)).toEqual({ x: 2, y: -2 });
});
