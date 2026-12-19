// The simulated MasterHub driven through `simulate`: every operation gives the Control events and `module` messages the
// device's own reports give, an Applet hears it, a plug or unplug is a replug, and a Service on a real MasterHub refuses it.
import { afterEach, expect, test } from "bun:test";
import { FakeMasterHub } from "../src/simulated/fake-masterhub";
import { boot, FAST, until, type Harness, type TestClient } from "./harness";

let h: Harness;
let g: Harness | undefined; // a second Service, for a test that compares two
afterEach(async () => {
  const both = [h, g];
  h = undefined as unknown as Harness;
  g = undefined;
  for (const x of both) {
    if (!x) continue;
    await x.stop();
    expect(x.fake.violations).toEqual([]);
  }
});

/** Sends each message, then everything that came back once it has gone quiet: the Control events and `module` messages. */
async function after(c: TestClient, messages: object[]): Promise<any[]> {
  for (const m of messages) c.send(m);
  return c.collect(80);
}

const sim = (op: object) => ({ type: "simulate", ...op });

test("every operation gives the Control events the device's own reports give", async () => {
  h = await boot({ simulated: true });
  g = await boot();
  await h.joined();
  await g.joined();
  const [ch, cg] = [await h.client(), await g.client()];
  const ops = [
    { control: "key", index: 3, down: true }, { control: "key", index: 7, down: true }, { control: "key", index: 3, down: false },
    { control: "fader", index: 2, at: 63 }, { control: "fader", index: 0, at: 100 },
    { control: "knob", index: 1, clicks: 2 }, { control: "knob", index: 0, clicks: -1 },
    { control: "knob", index: 1, down: true }, { control: "knob", index: 1, down: false },
    { control: "dial", clicks: 3 }, { control: "dial", clicks: -1 },
    { control: "dial", down: true }, { control: "dial", down: false },
  ];
  const simulated = await after(ch, ops.map(sim));
  // The same, as the Modules report it (protocol.md): full snapshots of the Keys, all five Faders, one report per Click.
  const keys = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;
  const reports: [string, string][] = [
    ["key", keys(3)], ["key", keys(3, 7)], ["key", keys(7)],
    ["fader", "01 2a 07 00 02 05 00 00 3f 00 00"], ["fader", "01 2a 07 00 02 05 64 00 3f 00 00"],
    ["knob", "01 2a 05 00 00 03 ff 01 ff"], ["knob", "01 2a 05 00 00 03 ff 01 ff"], ["knob", "01 2a 05 00 00 03 00 ff ff"],
    ["knob", "01 2a 05 00 03 03 00 01 00"], ["knob", "01 2a 05 00 03 03 00 00 00"],
    ["dial", "01 44 03 00 03 01 00"], ["dial", "01 44 03 00 03 01 00"], ["dial", "01 44 03 00 03 01 00"], ["dial", "01 44 03 00 03 01 01"],
    ["dial", "01 44 03 00 04 01 01"], ["dial", "01 44 03 00 04 01 00"],
  ];
  for (const [module, hex] of reports) g.fake.input(module, hex);
  const reported = await cg.collect(80);
  expect(simulated).toEqual(reported);
  expect(simulated).toEqual([
    { type: "key", module: "key", index: 3, down: true }, { type: "key", module: "key", index: 7, down: true }, { type: "key", module: "key", index: 3, down: false },
    { type: "fader", module: "fader", index: 2, at: 63 }, { type: "fader", module: "fader", index: 0, at: 100 },
    { type: "knob", module: "knob", index: 1, clicks: 1 }, { type: "knob", module: "knob", index: 1, clicks: 1 }, { type: "knob", module: "knob", index: 0, clicks: -1 },
    { type: "knob", module: "knob", index: 1, down: true }, { type: "knob", module: "knob", index: 1, down: false },
    { type: "dial", module: "dial", clicks: 1 }, { type: "dial", module: "dial", clicks: 1 }, { type: "dial", module: "dial", clicks: 1 }, { type: "dial", module: "dial", clicks: -1 },
    { type: "dial", module: "dial", down: true }, { type: "dial", module: "dial", down: false },
  ]);
});

test("an operation that moves nothing sends nothing, and is not answered", async () => {
  h = await boot({ simulated: true });
  await h.joined();
  const c = await h.client();
  expect(await after(c, [sim({ control: "key", index: 4, down: false }), sim({ control: "fader", index: 1, at: 0 }), sim({ control: "dial", down: false })])).toEqual([]);
});

test("an Applet hears a simulated press, and a new Client's hello has it held", async () => {
  h = await boot({ simulated: true });
  await h.joined();
  const c = await h.client();
  c.send({ type: "place", applet: "echo", places: ["key:3"], id: "p" });
  const placed = await c.next((m) => m.type === "placement" && m.id === "p");
  await c.next((m) => m.type === "applet-log" && m.placement === placed.placement && m.line.startsWith("presets"));
  c.send({ type: "place", applet: "echo", places: ["key:9"], id: "q" }); // listens on channel echo, so it hears the press
  const q = await c.next((m) => m.type === "placement" && m.id === "q");
  await c.next((m) => m.type === "applet-log" && m.placement === q.placement && m.line.startsWith("presets"));
  c.send(sim({ control: "key", index: 3, down: true }));
  await c.next((m) => m.type === "applet-log" && m.placement === q.placement && m.line.startsWith("heard echo "));
  expect((await h.client()).hello.modules.key.keys[3].down).toBe(true);
});

test("unplugging lets go of what the hand held and is announced; plugging in again restores the Module as a replug does", async () => {
  h = await boot({ simulated: true });
  await h.joined();
  const c = await h.client();
  c.send({ type: "screen", module: "key", brightness: 66 });
  await c.next((m) => m.type === "screen");
  await c.next((m) => m.type === "history");
  c.send(sim({ control: "key", index: 4, down: true }));
  await c.next((m) => m.type === "key");
  c.send(sim({ module: "key", present: false }));
  expect(await c.next()).toEqual({ type: "key", module: "key", index: 4, down: false });
  expect(await c.next()).toMatchObject({ type: "module", module: "key", present: false });
  expect(h.logs).toContain("left key serial=FAKE-key");
  expect(h.fake.plugged("key")).toBe(false);
  c.send(sim({ module: "key", present: true }));
  expect(await c.next()).toMatchObject({ type: "module", module: "key", present: true });
  expect(h.fake.mode("key")).toBe("software");
  expect(h.fake.brightness("key")).toBe(66);
  // The hand let go when it pulled the Module out: a press of another Key is that Key alone.
  c.send(sim({ control: "key", index: 5, down: true }));
  expect(await c.collect(60)).toEqual([{ type: "key", module: "key", index: 5, down: true }]);
});

test("a Fader moved while its Module is out is where the next join reads it, before the Module is announced", async () => {
  h = await boot({ simulated: true });
  await h.joined();
  const c = await h.client();
  c.send(sim({ module: "fader", present: false }));
  await c.next((m) => m.type === "module");
  expect(await after(c, [sim({ control: "fader", index: 2, at: 40, id: "f" })])).toEqual([]); // no report, no error
  c.send(sim({ module: "fader", present: true }));
  expect(await c.next()).toEqual({ type: "fader", module: "fader", index: 2, at: 40 });
  expect(await c.next()).toMatchObject({ type: "module", module: "fader", present: true });
});

test("a Key module still joining reports nothing; its next report holds every Key the hand has down", async () => {
  h = await boot({ simulated: true, fake: { modules: ["base", "fader", "knob", "dial"] } });
  await h.joined(4);
  const c = await h.client();
  expect(h.hand.plug("key")).toBeUndefined();
  expect(h.hand.key(3, true)).toBeUndefined(); // still in hardware mode: its animation, and no report
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  expect(c.inbox.filter((m) => m.type === "key")).toEqual([]);
  h.hand.key(5, true);
  expect(await c.collect(60)).toEqual([{ type: "key", module: "key", index: 3, down: true }, { type: "key", module: "key", index: 5, down: true }]);
});

test("operating a Module that is not plugged in, or plugging in one that is, is refused with the sender's id", async () => {
  h = await boot({ simulated: true, fake: { modules: ["base", "key", "fader", "knob"] } });
  await h.joined(4);
  const c = await h.client();
  c.send(sim({ control: "dial", clicks: 1, id: "a" }));
  expect(await c.next()).toEqual({ type: "error", code: "bad-value", message: "the Dial module is not plugged in", id: "a" });
  c.send(sim({ control: "dial", down: true }));
  expect(await c.next()).toEqual({ type: "error", code: "bad-value", message: "the Dial module is not plugged in" });
  c.send(sim({ module: "knob", present: true, id: "b" }));
  expect(await c.next()).toEqual({ type: "error", code: "bad-value", message: "the Knob module is already plugged in", id: "b" });
  c.send(sim({ module: "dial", present: false, id: "c" }));
  expect(await c.next()).toEqual({ type: "error", code: "bad-value", message: "the Dial module is not plugged in", id: "c" });
  expect(await c.collect(60)).toEqual([]);
});

test("a Service on a real MasterHub refuses simulate, does nothing, and its hello does not say simulated", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  expect("simulated" in c.hello).toBe(false);
  c.send(sim({ control: "key", index: 3, down: true, id: "k" }));
  expect(await c.next()).toEqual({ type: "error", code: "not-simulated", message: "this Service drives a real MasterHub: simulate is only for a simulated one (bun run sim)", id: "k" });
  c.send(sim({ module: "dial", present: false }));
  expect((await c.next()).code).toBe("not-simulated");
  expect(await c.collect(60)).toEqual([]);
  expect(h.fake.plugged("dial")).toBe(true);
  expect((await h.client()).hello.modules.key.keys[3].down).toBe(false);
});

test("a simulated Service's hello says so", async () => {
  h = await boot({ simulated: true });
  expect((await h.client()).hello.simulated).toBe(true);
});

test("a simulate message that is not well formed is refused, bad-value, on a simulated Service and on a real one", async () => {
  h = await boot({ simulated: true });
  g = await boot();
  await h.joined();
  const bad: [object, string][] = [
    [{}, "a simulate message takes a control, a module with present, or add"],
    [{ control: "key", module: "key", present: true, index: 1, down: true }, "a simulate message takes a control or a module with present, not both"],
    [{ control: "key", module: "fader", index: 1, down: true }, "fader has no key: module must name a Module of the Control's kind"],
    [{ control: "key", module: "keys", index: 1, down: true }, "module must be the name of a Module, such as key, fader2 or dial"],
    [{ control: "slider", index: 1 }, "control must be key, fader, knob, dial or roller"],
    [{ control: "key", index: 15, down: true }, "index must be an integer 0 to 14"],
    [{ control: "key", index: 1.5, down: true }, "index must be an integer 0 to 14"],
    [{ control: "key", index: 1, down: "yes" }, "down must be true or false"],
    [{ control: "key", index: 1 }, "down must be true or false"],
    [{ control: "fader", index: 5, at: 10 }, "index must be an integer 0 to 4"],
    [{ control: "fader", index: 0, at: 101 }, "at must be an integer 0 to 100"],
    [{ control: "fader", index: 0, at: -1 }, "at must be an integer 0 to 100"],
    [{ control: "knob", index: 3, clicks: 1 }, "index must be an integer 0 to 2"],
    [{ control: "knob", index: 0 }, "a knob takes exactly one of clicks or down"],
    [{ control: "knob", index: 0, clicks: 1, down: true }, "a knob takes exactly one of clicks or down"],
    [{ control: "knob", index: 0, clicks: 0 }, "clicks must be an integer 1 to 100, or -1 to -100: positive is clockwise"],
    [{ control: "knob", index: 0, clicks: 101 }, "clicks must be an integer 1 to 100, or -1 to -100: positive is clockwise"],
    [{ control: "dial", clicks: 0.5 }, "clicks must be an integer 1 to 100, or -1 to -100: positive is clockwise"],
    [{ control: "dial", index: 0, clicks: 1 }, "the Dial takes no index"],
    [{ control: "dial", down: 1 }, "down must be true or false"],
    [{ module: "wheel", present: true }, "module must be the name of a Module, such as key, fader2 or dial"],
    [{ module: "dial" }, "present must be true or false"],
    [{ module: "dial", present: true, id: 7 }, "id must be a string"],
  ];
  for (const x of [h, g]) {
    const c = await x.client();
    for (const [op, message] of bad) {
      c.send(sim({ ...op, ...("id" in op ? {} : { id: "m" }) }));
      expect(await c.next()).toEqual({ type: "error", code: "bad-value", message, ...("id" in op ? {} : { id: "m" }) });
    }
    expect(await c.collect(60)).toEqual([]);
  }
  expect(h.fake.plugged("dial")).toBe(true);
});

test("the simulated MasterHub tells each violation the moment it finds it", async () => {
  const told: string[] = [];
  const fake = new FakeMasterHub({ timings: FAST, onViolation: (v) => told.push(v) });
  let id = "";
  fake.start({ joined: (m) => { if (m.kind === "key") id = m.id; }, left() {}, input() {} });
  await until(() => id !== "");
  await fake.getFeature(id, 0x3b).catch(() => {}); // a GET to a Key module in hardware mode: the lockup
  expect(told).toEqual(fake.violations);
  expect(told).toHaveLength(1);
  expect(told[0]).toStartWith("key: lockup: GET while the last mode SET was not software mode");
});

test("a hand on several MasterHubs: a Control on the Module it names, a whole MasterHub and a single Module added, and what is refused", async () => {
  h = await boot({ simulated: true, fake: { modules: ["base", "key", "fader", "knob", "dial", "key"] } });
  await h.joined(6);
  const c = await h.client();
  c.send(sim({ control: "key", module: "key2", index: 7, down: true }));
  expect(await c.next()).toEqual({ type: "key", module: "key2", index: 7, down: true });
  c.send(sim({ control: "key", index: 7, down: true })); // no Module named: the first of the Control's kind
  expect(await c.next()).toEqual({ type: "key", module: "key", index: 7, down: true });
  c.send(sim({ module: "key2", present: false }));
  expect(await c.next()).toEqual({ type: "key", module: "key2", index: 7, down: false }); // the hand let go of it
  expect(await c.next()).toMatchObject({ type: "module", module: "key2", present: false });
  c.send(sim({ control: "key", module: "key2", index: 1, down: true, id: "a" }));
  expect(await c.next()).toEqual({ type: "error", code: "bad-value", message: "the Key module key2 is not plugged in", id: "a" });
  c.send(sim({ module: "key2", present: true }));
  expect(await c.next((m) => m.type === "module")).toMatchObject({ module: "key2", present: true, serial: "FAKE-key-2" }); // the same Module, where it was

  // A whole MasterHub: a Base and one Module of each kind, each named and on its Base.
  c.send(sim({ add: "masterhub" }));
  const added: any[] = [];
  while (added.length < 5) added.push(await c.next((m) => m.type === "module" && m.present, 3000));
  expect(added.map((m) => [m.module, m.hub]).sort()).toEqual([["base2", "base2"], ["dial2", "base2"], ["fader2", "base2"], ["key3", "base2"], ["knob2", "base2"]]);
  // One more Module, on the first MasterHub by default and on the one named.
  c.send(sim({ add: "dial" }));
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "dial3", hub: "base" });
  c.send(sim({ add: "knob", hub: "base2" }));
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "knob3", hub: "base2" });
  c.send(sim({ control: "dial", module: "dial3", clicks: 2 }));
  expect([await c.next(), await c.next()]).toEqual(Array(2).fill({ type: "dial", module: "dial3", clicks: 1 }));
  c.send(sim({ add: "base" })); // a Base alone: a MasterHub with nothing on it yet
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "base3", hub: "base3" });

  const bad: [object, string][] = [
    [{ add: "wheel" }, "add must be masterhub, base, key, fader, knob, dial or roller"],
    [{ add: "masterhub", hub: "base" }, "a MasterHub and a Base are added on their own: only a Module takes a hub"],
    [{ add: "key", hub: "key" }, "hub must be the name of a Base, such as base or base2"],
    [{ add: "key", module: "key" }, "a simulate message that adds takes add, and hub for a Module: nothing else"],
    [{ add: "key", hub: "base9" }, "there is no Base base9"],
    [{ control: "knob", module: "knob9", index: 0, clicks: 1 }, "there is no Module knob9"],
    [{ module: "fader5", present: true }, "there is no Module fader5"],
  ];
  for (const [op, message] of bad) {
    c.send(sim({ ...op, id: "m" }));
    expect(await c.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message, id: "m" });
  }
});

test("a Module added to a Base with a Module on every pad is refused, and the Service carries on", async () => {
  h = await boot({ simulated: true });
  await h.joined();
  for (let i = 0; i < 23; i++) h.fake.add("knob", 0); // with the four there, one on each of the Base's 27 pads
  await h.joined(28);
  const c = await h.client();
  c.send(sim({ add: "dial", id: "a" }));
  expect(await c.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message: "the Base of MasterHub 1 has no free pad: there is a Module on each of its 27", id: "a" });
  c.send(sim({ add: "dial", hub: "base", id: "b" }));
  expect(await c.next((m) => m.type === "error")).toMatchObject({ code: "bad-value", id: "b" });
  // Another MasterHub takes one.
  c.send(sim({ add: "base" }));
  await c.next((m) => m.type === "module" && m.module === "base2" && m.present, 3000);
  c.send(sim({ add: "dial", hub: "base2" }));
  expect(await c.next((m) => m.type === "module" && m.present, 3000)).toMatchObject({ module: "dial2", hub: "base2", pad: "1.1.3" });
});

test("a forgotten simulated Module is plugged in again under the name it had: it joins as one never seen, with the lowest free name of its kind", async () => {
  h = await boot({ simulated: true, fake: { modules: ["base", "key", "fader", "knob", "dial", "key", "key", "knob"] } });
  await h.joined(8);
  const c = await h.client();
  const answer = (id: string) => c.next((m) => (m.type === "module" && (m.present || m.id === id)) || (m.type === "error" && m.id === id), 3000);
  /** Pulls the Module of that name out and forgets it. */
  const forget = async (module: string) => {
    c.send(sim({ module, present: false }));
    await c.next((m) => m.type === "module" && m.module === module && !m.present, 3000);
    c.send({ type: "module", module, forget: true, id: "f" });
    expect(await c.next((m) => m.id === "f", 3000)).toMatchObject({ type: "module", module });
  };
  c.send({ type: "screen", module: "key2", brightness: 81 });
  await c.next((m) => m.type === "screen");
  await forget("key2");
  expect(Object.keys((await h.client()).hello.modules)).not.toContain("key2");
  // The same Module again: one never seen, at the defaults, and `key2` is the lowest free name.
  c.send(sim({ module: "key2", present: true, id: "p" }));
  expect(await answer("p")).toMatchObject({ type: "module", module: "key2", present: true, serial: "FAKE-key-2", screen: { brightness: 40 } });
  c.send(sim({ module: "key2", present: true, id: "p" }));
  expect(await answer("p")).toEqual({ type: "error", code: "bad-value", message: "the Key module key2 is already plugged in", id: "p" });

  // Two forgotten: the one that was `key3` comes back first and takes `key2`, the lowest free name.
  await forget("key3");
  await forget("key2");
  c.send(sim({ module: "key3", present: true, id: "p" }));
  expect(await answer("p")).toMatchObject({ type: "module", module: "key2", present: true, serial: "FAKE-key-3" });
  // `key3` is no name now, and the hand has no Module left that was forgotten under it.
  c.send(sim({ module: "key3", present: true, id: "p" }));
  expect(await answer("p")).toEqual({ type: "error", code: "bad-value", message: "there is no Module key3", id: "p" });
  // The other one was forgotten as `key2`; while another Module has that name, `key2` means that Module.
  c.send(sim({ module: "key2", present: true, id: "p" }));
  expect(await answer("p")).toMatchObject({ type: "error", message: "the Key module key2 is already plugged in" });
  await forget("key2");
  c.send(sim({ module: "key2", present: true, id: "p" }));
  expect(await answer("p")).toMatchObject({ type: "module", module: "key2", present: true, serial: "FAKE-key-3" }); // the one forgotten last
  await forget("key2");
  c.send(sim({ module: "key2", present: true, id: "p" }));
  expect(["FAKE-key-2", "FAKE-key-3"]).toContain((await answer("p")).serial);

  // A kind name that was forgotten plugs in the Module that had it, not the first one of the kind the simulation made.
  c.send({ type: "module", module: "knob", swap: "knob2", id: "s" });
  await c.next((m) => m.type === "module" && m.module === "knob" && m.present && m.serial === "FAKE-knob-2", 3000);
  await c.next((m) => m.type === "module" && m.module === "knob2" && m.present, 3000);
  c.inbox.length = 0;
  await forget("knob");
  c.send(sim({ module: "knob", present: true, id: "p" }));
  expect(await answer("p")).toMatchObject({ type: "module", module: "knob", present: true, serial: "FAKE-knob-2" });
});
