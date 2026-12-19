// The Bench on any number of Modules, through the code the page runs (bench/desk.ts, bench/arrange.ts, the Mirror kept by
// bench/mirror.ts) against the real Service on simulated MasterHubs: how the desk is laid out in its sections, a Module that
// appears in mid-session, the pick's one-Key-module rule, a Module's name swapped or forgotten, and what the inspector says of
// where a Module is and how it lies there.
import { afterEach, expect, test } from "bun:test";
import type { AppletInfo } from "../src/applets/definitions";
import { lieOf } from "../src/lie";
import type { Hello, Kind, ModuleEntry, PlacementInfo, ServerMessage } from "../src/messages";
import { canTake, keyModuleOf, problem, toggle, type Picking } from "../bench/arrange";
import { boardOf, turnWords } from "../bench/board";
import { DESK_KINDS, moduleSel, moduleTitle, named, neverSeen, rollerLine, seatLine, sections, sectionTitle, selection, swaps, whyNotForgotten } from "../bench/desk";
import { apply, clicksOf, initial, type Mirror } from "../bench/mirror";
import { boot, until, type Harness, type TestClient } from "./harness";

let h: Harness | undefined;
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined;
  }
});

const ALL: Kind[] = ["base", "key", "fader", "knob", "dial"];

/** A Service on these simulated MasterHubs, every Module joined, and a Client whose Mirror is kept as the page keeps its own. */
async function start(hubs: Kind[][]) {
  h = await boot({ simulated: true, fake: { hubs } });
  await h.joined(hubs.flat().length);
  const c: TestClient = await h.client();
  const bench = { mirror: apply(initial(), c.hello) };
  /** Gives the Mirror everything that has arrived, and returns it. */
  const read = (): ServerMessage[] => {
    const got = c.inbox.splice(0);
    for (const msg of got) bench.mirror = apply(bench.mirror, msg);
    return got;
  };
  /** Sends one write with an id, and resolves to the message that answers it once the Mirror has it. */
  let n = 0;
  const ask = async (msg: object): Promise<any> => {
    const id = `d${++n}`;
    c.send({ ...msg, id });
    let answer: ServerMessage | undefined;
    await until(() => (answer ??= read().find((m) => "id" in m && m.id === id)) !== undefined, 3000);
    return answer;
  };
  /** Until the Mirror, kept up to date, is as `cond` says. */
  const seen = (cond: (m: Mirror) => boolean) => until(() => { read(); return cond(bench.mirror); }, 3000);
  return { c, bench, read, ask, seen };
}

const modulesOf = (m: Mirror) => m.modules as Record<string, ModuleEntry>;

test("one MasterHub with one Module of each kind is one section in the page's own order, with no names and no heading", async () => {
  const { bench } = await start([ALL]);
  const modules = modulesOf(bench.mirror);
  expect(sections(modules)).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader", "base"] }]);
  expect(named(modules)).toBe(false);
  expect(DESK_KINDS).toEqual(["key", "dial", "knob", "fader", "roller", "base"]);
});

test("one Module of each kind stays one section whatever the Service says of Bases: none known, a Module never seen, a Service that has seen no Module at all", async () => {
  const { bench } = await start([ALL]);
  const modules = structuredClone(modulesOf(bench.mirror));
  // a Base wired otherwise than the one seen: the Service places no Module on it
  for (const n of ["key", "fader", "knob", "dial"]) Object.assign(modules[n], { hub: null, pad: null });
  expect(sections(modules)).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader", "base"] }]);
  // a Dial module never seen, and then nothing ever seen
  Object.assign(modules.dial, { present: false, serial: null });
  expect(sections(modules)[0].modules).toEqual(["key", "dial", "knob", "fader", "base"]);
  for (const n of ALL) Object.assign(modules[n], { present: false, serial: null, hub: null, pad: null });
  expect(sections(modules)).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader", "base"] }]);
  expect(named(modules)).toBe(false);
});

test("two Fader modules and two Key modules on one Base: one MasterHub, names shown, each kind's Modules side by side in pad order", async () => {
  const { bench } = await start([["base", "key", "fader", "knob", "dial", "fader", "key"]]);
  const modules = modulesOf(bench.mirror);
  expect(named(modules)).toBe(true);
  // The Base is full by the time fader2 and key2 come, so they take its first free pads, 1.1.1 and 1.1.2: before 1.2.2 and 1.1.3.
  expect([modules.fader2.pad, modules.key2.pad, modules.key.pad, modules.fader.pad]).toEqual(["1.1.1", "1.1.2", "1.1.3", "1.2.2"]);
  expect(sections(modules)).toEqual([{ hub: "base", modules: ["key2", "key", "dial", "knob", "fader2", "fader", "base"] }]);
  expect(sectionTitle("base")).toBe("MasterHub 1");
  // pads are compared number by number, not as text: 1.1.10 lies after 1.1.9
  const far = structuredClone(modules);
  far.fader.pad = "1.1.10";
  far.fader2.pad = "1.1.9";
  expect(sections(far)[0].modules.filter((n) => n.startsWith("fader"))).toEqual(["fader2", "fader"]);
});

test("three MasterHubs: a section for each, in the Bases' order, every Module in exactly one", async () => {
  const { bench } = await start([ALL, ALL, ALL]);
  const modules = modulesOf(bench.mirror);
  expect(sections(modules)).toEqual([
    { hub: "base", modules: ["key", "dial", "knob", "fader", "base"] },
    { hub: "base2", modules: ["key2", "dial2", "knob2", "fader2", "base2"] },
    { hub: "base3", modules: ["key3", "dial3", "knob3", "fader3", "base3"] },
  ]);
  expect(sections(modules).map((s) => sectionTitle(s.hub))).toEqual(["MasterHub 1", "MasterHub 2", "MasterHub 3"]);
  expect(named(modules)).toBe(true);
  // A simulated Module is on a pad the table holds, so the inspector says where it lies, and how it is turned when it is: the
  // second MasterHub lies as the device does now, its Fader module along the bottom and its Knob module upside down.
  expect(seatLine(modules, "fader2")).toBe("serial FAKE-fader-2 · MasterHub 2, pad 1.2.2, columns 0 to 3, rows 4 to 5");
  expect(seatLine(modules, "knob2")).toBe("serial FAKE-knob-2 · MasterHub 2, pad 2.1, columns 2 to 3, rows 2 to 3, turned half a turn");
  expect(seatLine(modules, "base3")).toBe("serial FAKE-base-3 · MasterHub 3");
});

test("with several MasterHubs, a kind name nothing is bound to is drawn on the first, and a Module on no known Base in a section of its own, last", async () => {
  const { bench } = await start([["base", "key"], ["base", "fader"]]);
  const modules = structuredClone(modulesOf(bench.mirror));
  expect(sections(modules)).toEqual([
    { hub: "base", modules: ["key", "dial", "knob", "base"] }, // `dial` and `knob` have never been seen
    { hub: "base2", modules: ["fader", "base2"] },
  ]);
  Object.assign(modules.fader, { hub: null, pad: null });
  expect(sections(modules)).toEqual([
    { hub: "base", modules: ["key", "dial", "knob", "base"] },
    { hub: "base2", modules: ["base2"] },
    { hub: null, modules: ["fader"] },
  ]);
  expect(sectionTitle(null)).toBe("On no Base");
  expect(seatLine(modules, "fader")).toBe("serial FAKE-fader · on no Base");
  expect(seatLine(modules, "dial")).toBe("no serial number · on no Base · not plugged in");
});

test("a Module added to a simulation in mid-session appears on its MasterHub, and a whole MasterHub as a new section; its Controls are heard from then on", async () => {
  const { c, bench, seen } = await start([ALL]);
  expect(named(modulesOf(bench.mirror))).toBe(false);
  c.send({ type: "simulate", add: "fader" });
  await seen((m) => m.modules!.fader2?.present === true);
  // It fits nowhere on a Base that has one of each kind, and takes the first free pad, 1.1.1: before fader's 1.2.2.
  expect(sections(modulesOf(bench.mirror))).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader2", "fader", "base"] }]);
  expect(named(modulesOf(bench.mirror))).toBe(true);

  c.send({ type: "simulate", add: "masterhub" });
  await seen((m) => ["base2", "key2", "fader3", "knob2", "dial2"].every((n) => m.modules![n]?.present === true));
  expect(sections(modulesOf(bench.mirror))).toEqual([
    { hub: "base", modules: ["key", "dial", "knob", "fader2", "fader", "base"] },
    { hub: "base2", modules: ["key2", "dial2", "knob2", "fader3", "base2"] },
  ]);
  c.send({ type: "simulate", add: "knob", hub: "base2" });
  await seen((m) => m.modules!.knob3?.present === true);
  expect(sections(modulesOf(bench.mirror))[1].modules).toEqual(["key2", "dial2", "knob3", "knob2", "fader3", "base2"]); // 1.1.1 before 2.1

  // what is done to the new Modules is drawn on them, and on no other
  const before = bench.mirror;
  c.send({ type: "simulate", control: "key", module: "key2", index: 3, down: true });
  c.send({ type: "simulate", control: "knob", module: "knob3", index: 1, clicks: 2 });
  c.send({ type: "simulate", control: "dial", module: "dial2", clicks: -1 });
  c.send({ type: "simulate", control: "fader", module: "fader3", index: 4, at: 80 });
  await seen((m) => (m.modules!.fader3 as any).faders[4].at === 80 && clicksOf(m, "dial2") === -1 && clicksOf(m, "knob3", 1) === 2);
  const m = bench.mirror;
  expect((m.modules!.key2 as any).keys[3].down).toBe(true);
  expect(m.modules!.key.keys[3].down).toBe(false);
  expect([clicksOf(m, "knob3", 1), clicksOf(m, "knob2", 1), clicksOf(m, "knob", 1), clicksOf(m, "dial2"), clicksOf(m, "dial")]).toEqual([2, 0, 0, -1, 0]);
  expect(m.clicks).toMatchObject({ knob: [0, 0, 0], dial: 0 }); // the first Modules' counts are where they always were
  // a Control event copies only its own Module's entry: every other is the object it was, which is how the page knows what to draw again
  for (const n of ["key", "fader", "fader2", "knob", "knob2", "dial", "base", "base2"]) expect(m.modules![n]).toBe(before.modules![n]);
  for (const n of ["key2", "knob3", "dial2", "fader3"]) expect(m.modules![n]).not.toBe(before.modules![n]);
  c.send({ type: "simulate", control: "key", module: "key2", index: 3, down: false });
  await seen((x) => (x.modules!.key2 as any).keys[3].down === false);
});

const SOLID: AppletInfo = {
  applet: "solid", name: "Solid", description: "", settings: {}, builtin: true, example: false,
  places: { keys: { min: 0, max: 15, shape: "any" }, faders: { min: 0, max: 5 }, knobs: { min: 0, max: 3 }, dial: "optional", base: "optional" },
};

test("a pick takes Keys on one Key module at a time, one Dial and one Base, and Faders and Knobs anywhere: it never gets as far as what the Service refuses", async () => {
  const { bench, ask } = await start([ALL, ALL]);
  const solid = bench.mirror.applets.find((a) => a.applet === "solid")!;
  expect(solid.places).toEqual(SOLID.places);
  let pick: Picking = { applet: solid, picked: [] };
  const take = (place: string) => { expect(canTake(bench.mirror, pick, place)).toBe(true); pick = toggle(pick, place); };

  // with no Key picked, any Key module's Keys can be had; with one picked, only that Key module's
  expect(canTake(bench.mirror, pick, "key:0") && canTake(bench.mirror, pick, "key2:0")).toBe(true);
  expect(keyModuleOf(pick)).toBeUndefined();
  take("key2:7");
  expect(keyModuleOf(pick)).toBe("key2");
  expect(canTake(bench.mirror, pick, "key:0")).toBe(false);
  expect(canTake(bench.mirror, pick, "key2:8")).toBe(true);
  take("key2:3");
  // one Dial, one Base, either one
  take("dial2");
  expect(canTake(bench.mirror, pick, "dial")).toBe(false);
  take("base");
  expect(canTake(bench.mirror, pick, "base2")).toBe(false);
  // Faders and Knobs on any Modules, up to the Applet's most
  for (const p of ["fader:4", "fader2:0", "fader2:1", "knob2:0", "knob:2"]) take(p);
  expect(pick.picked).toEqual(["key2:3", "key2:7", "fader:4", "fader2:0", "fader2:1", "knob:2", "knob2:0", "dial2", "base"]); // Place order
  expect(problem(pick)).toBeUndefined();

  // letting the Keys go frees the other Key module again; a Key picked can always be let go
  expect(canTake(bench.mirror, pick, "key2:7")).toBe(true);
  const freed = toggle(toggle(pick, "key2:7"), "key2:3");
  expect(keyModuleOf(freed)).toBeUndefined();
  expect(canTake(bench.mirror, freed, "key:0")).toBe(true);

  // the Service takes what the pick came to
  const placed = await ask({ type: "place", applet: "solid", places: pick.picked });
  expect(placed).toMatchObject({ type: "placement", places: pick.picked, state: "running" });
  // and refuses what the pick would not let a person choose, in the words `problem` has for it
  const two = ["key:0", "key2:1"];
  expect(problem({ applet: solid, picked: two })).toBe("its Keys must all be on one Key module, not on key and key2");
  expect(await ask({ type: "place", applet: "solid", places: two })).toMatchObject({ type: "error", message: "solid cannot go on key:0, key2:1: its Keys must all be on one Key module, not on key and key2" });
  expect(await ask({ type: "place", applet: "solid", places: ["dial"] })).toMatchObject({ type: "placement" }); // `dial` was free: the pick held dial2
  expect((await ask({ type: "place", applet: "solid", places: ["key:1", "base2", "base"] })).type).toBe("error");
  // a Place the new Placement holds is dimmed for the next pick, on whichever Module it is
  const next: Picking = { applet: solid, picked: [] };
  expect(["key2:3", "fader2:0", "knob2:0", "dial2", "base", "dial"].map((p) => canTake(bench.mirror, next, p))).toEqual([false, false, false, false, false, false]);
  expect(["key2:4", "fader2:2", "knob2:1", "base2"].map((p) => canTake(bench.mirror, next, p))).toEqual([true, true, true, true]);
});

test("swap: the two names change hands in the Mirror, and the desk draws each where its Module now is", async () => {
  const { bench, ask, seen } = await start([ALL, ["base", "key", "fader"]]);
  const before = modulesOf(bench.mirror);
  expect(swaps(before, "key2")).toEqual(["key"]);
  expect(swaps(before, "dial")).toEqual([]); // the only Dial module: nothing to swap with
  expect(swaps(before, "base")).toEqual(["base2"]);
  expect(sections(before).map((s) => s.modules)).toEqual([["key", "dial", "knob", "fader", "base"], ["key2", "fader2", "base2"]]);
  const serials = [before.key.serial, before.key2.serial];

  const answer = await ask({ type: "module", module: "key2", swap: "key" });
  expect(answer).toMatchObject({ type: "module" });
  await seen((m) => m.modules!.key.present && m.modules!.key2.present && m.modules!.key.serial === serials[1]);
  const after = modulesOf(bench.mirror);
  expect([after.key.serial, after.key2.serial]).toEqual([serials[1], serials[0]]);
  expect(sections(after).map((s) => s.modules)).toEqual([["key2", "dial", "knob", "fader", "base"], ["key", "fader2", "base2"]]);

  // a swap the Service refuses is answered with its sentence, which the page shows by the button
  expect(await ask({ type: "module", module: "key2", swap: "key9" })).toMatchObject({ type: "error", message: "there is no Module key9" });
});

test("forget: offered only while the Module is out and no Placement lists a Place of it, for the reason the Service would give; then its name is gone from the desk", async () => {
  const { c, bench, ask, seen } = await start([ALL, ["base", "key", "fader"]]);
  const refusal = async () => (await ask({ type: "module", module: "key2", forget: true })).message as string;

  // plugged in
  expect(whyNotForgotten(bench.mirror, "key2")).toBe("the Key module key2 is plugged in: a Module is forgotten only while it is out");
  expect(await refusal()).toBe(whyNotForgotten(bench.mirror, "key2")!);

  // out, but a Placement lists one of its Places
  const placed: PlacementInfo = await ask({ type: "place", applet: "solid", places: ["key2:4", "fader:0"] });
  c.send({ type: "simulate", module: "key2", present: false });
  await seen((m) => m.modules!.key2.present === false);
  expect(whyNotForgotten(bench.mirror, "key2")).toBe(`key2:4 is held by solid (${placed.placement}): remove it before key2 is forgotten`);
  expect(await refusal()).toBe(whyNotForgotten(bench.mirror, "key2")!);
  expect(whyNotForgotten(bench.mirror, "fader")).toStartWith("the Fader module is plugged in"); // each for its own reason
  expect(sections(modulesOf(bench.mirror))[1].modules).toEqual(["key2", "fader2", "base2"]); // absent, and still drawn where it was

  // out, and nothing on it
  await ask({ type: "placement", placement: placed.placement, remove: true });
  expect(whyNotForgotten(bench.mirror, "key2")).toBeUndefined();
  expect(await ask({ type: "module", module: "key2", forget: true })).toMatchObject({ type: "module", module: "key2", forgotten: true });
  expect(bench.mirror.modules!.key2).toBeUndefined();
  expect(bench.mirror.shown.key2).toBeUndefined();
  expect(sections(modulesOf(bench.mirror)).map((s) => s.modules)).toEqual([["key", "dial", "knob", "fader", "base"], ["fader2", "base2"]]);
  expect(swaps(modulesOf(bench.mirror), "key")).toEqual([]);

  // one of the five kind names stays when it is forgotten, with nothing bound to it: it is drawn on the first MasterHub, absent
  c.send({ type: "simulate", module: "fader", present: false });
  await seen((m) => m.modules!.fader.present === false);
  expect(await ask({ type: "module", module: "fader", forget: true })).toMatchObject({ type: "module", module: "fader", present: false, serial: null });
  expect(sections(modulesOf(bench.mirror)).map((s) => s.modules)).toEqual([["key", "dial", "knob", "fader", "base"], ["fader2", "base2"]]);
});

test("the inspector's line says, after a Module's pad, the cells it covers and its turn; one that lies nowhere the table knows says what it always said", () => {
  /** A Module's entry as the Service would give it on that pad of the first MasterHub, its cells and turn from lieOf. */
  const on = (kind: Kind, pad: string, serial: string, present = true): ModuleEntry => {
    const lie = lieOf(kind, pad);
    return { present, kind, hub: "base", pad, cells: lie?.cells ?? null, turn: lie?.turn ?? null, serial } as ModuleEntry;
  };
  const modules: Record<string, ModuleEntry> = {
    base: on("base", "1.4.4", "B"), key: on("key", "3.1", "K"), knob: on("knob", "2.1", "N"), fader: on("fader", "1.2.4", "F", false), dial: on("dial", "5.1", "D"),
  };
  expect(seatLine(modules, "key")).toBe("serial K · MasterHub 1, pad 3.1, columns -2 to 1, rows 1 to 3");
  expect(seatLine(modules, "knob")).toBe(`serial N · MasterHub 1, pad 2.1, columns 2 to 3, rows 2 to 3, ${turnWords(180)}`);
  expect(seatLine(modules, "fader")).toBe("serial F · MasterHub 1, pad 1.2.4, columns 0 to 1, rows 4 to 7, turned a quarter turn anticlockwise · not plugged in");
  expect(seatLine(modules, "dial")).toBe("serial D · MasterHub 1, pad 5.1"); // a pad the table does not hold
  expect(seatLine(modules, "base")).toBe("serial B · MasterHub 1"); // a Base covers its whole face: nothing to say
  // A Service older than the page says nothing of cells, and neither does the inspector.
  const old = structuredClone(modules.key) as Partial<ModuleEntry>;
  delete old.cells;
  delete old.turn;
  expect(seatLine({ key: old as ModuleEntry }, "key")).toBe("serial K · MasterHub 1, pad 3.1");
});

test("what a part of the desk names: a Place on any Module, or a Module by its title", () => {
  expect(selection("key:0")).toEqual({ module: "key", kind: "key", index: 0 });
  expect(selection("key2:14")).toEqual({ module: "key2", kind: "key", index: 14 });
  expect(selection("fader3:4")).toEqual({ module: "fader3", kind: "fader", index: 4 });
  expect(selection("dial2")).toEqual({ module: "dial2", kind: "dial", index: undefined });
  expect(selection("base")).toEqual({ module: "base", kind: "base", index: undefined });
  expect([moduleSel("key"), moduleSel("knob2")]).toEqual(["keymod", "knob2mod"]); // the first Modules' as the page has always had them
  expect(selection("keymod")).toEqual({ module: "key", kind: "key", index: undefined });
  expect(selection("fader12mod")).toEqual({ module: "fader12", kind: "fader", index: undefined });
  for (const sel of ["key:15", "key1:0", "mod", "wheelmod", "", undefined]) expect(selection(sel)).toBeUndefined();
});

test("the hello of sixty Modules lays out as twelve MasterHubs of five", async () => {
  const { bench } = await start(Array.from({ length: 12 }, () => ALL));
  const parts = sections(modulesOf(bench.mirror));
  expect(parts.map((s) => s.hub)).toEqual(["base", ...Array.from({ length: 11 }, (_, i) => `base${i + 2}`)]);
  expect(parts.every((s) => s.modules.length === 5)).toBe(true); // no Roller module among them: none was ever seen
  expect(parts[11]).toEqual({ hub: "base12", modules: ["key12", "dial12", "knob12", "fader12", "base12"] });
  expect(new Set(parts.flatMap((s) => s.modules)).size).toBe(60);
  expect((bench.mirror.modules as Hello["modules"]).key.present).toBe(true);
});

const SIX: Kind[] = [...ALL, "roller"];

test("a MasterHub that never had a Roller module shows none", async () => {
  const { bench } = await start([ALL, ALL]);
  const modules = modulesOf(bench.mirror);
  // the Service lists the kind name all the same, absent, bound to no serial and on no Base: that is a Module never seen
  expect(modules.roller).toMatchObject({ kind: "roller", present: false, serial: null, hub: null });
  for (const s of sections(modules)) expect(s.modules.some((n) => modules[n].kind === "roller")).toBe(false);
  expect(boardOf(modules, sections(modules)[0], 0)?.pieces.some((p) => p.name === "roller")).toBe(false);
  expect(boardOf(modules, sections(modules)[0], 0)?.under).toEqual([]);
  expect(named(modules)).toBe(true); // two MasterHubs: unchanged by the Roller module nothing is bound to
});

test("a Roller module that was seen and is unplugged is drawn absent", async () => {
  const { bench, c, seen, ask } = await start([SIX]);
  expect(sections(modulesOf(bench.mirror))).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader", "roller", "base"] }]);
  c.send({ type: "simulate", module: "roller", present: false });
  await seen((m) => m.modules!.roller.present === false);
  const modules = modulesOf(bench.mirror);
  expect(modules.roller.serial).not.toBeNull(); // it was seen: the Service remembers its serial under its name
  expect(sections(modules)).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader", "roller", "base"] }]);
  expect(boardOf(modules, sections(modules)[0], 0)?.pieces.find((p) => p.name === "roller")).toMatchObject({ present: false, columns: 4, rows: 1, turn: 0 });
  // forgotten, it is a Module never seen again
  expect(await ask({ type: "module", module: "roller", forget: true })).toMatchObject({ type: "module", module: "roller", present: false, serial: null });
  expect(sections(modulesOf(bench.mirror))).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader", "base"] }]);
});

test("a Roller module bound by its port, with no serial number, and unplugged is drawn absent; one never seen is not", async () => {
  const { bench } = await start([SIX]);
  const modules = structuredClone(modulesOf(bench.mirror));
  // bound by its port: no serial number, but a MasterHub and a pad, so it was seen; unplugged, it stays on the desk
  Object.assign(modules.roller, { present: false, serial: null });
  expect(modules.roller.hub).not.toBeNull();
  expect(neverSeen(modules, "roller")).toBe(false);
  expect(sections(modules)).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader", "roller", "base"] }]);
  // never seen: no serial number and no MasterHub
  Object.assign(modules.roller, { hub: null, pad: null });
  expect(neverSeen(modules, "roller")).toBe(true);
  expect(sections(modules)).toEqual([{ hub: "base", modules: ["key", "dial", "knob", "fader", "base"] }]);
});

test("a Roller module with no cells is drawn kind by kind, after the Dial module", async () => {
  const { bench } = await start([SIX]);
  const modules = structuredClone(modulesOf(bench.mirror));
  Object.assign(modules.roller, { cells: null, turn: null });
  expect(sections(modules)[0].modules).toEqual(["key", "dial", "knob", "fader", "roller", "base"]);
  expect(boardOf(modules, sections(modules)[0], 0)).toBeNull(); // no board: the page draws the MasterHub kind by kind
  expect(DESK_KINDS.indexOf("roller")).toBeGreaterThan(DESK_KINDS.indexOf("dial"));
});

test("the desk names a Roller module, and a part of it", () => {
  expect(moduleTitle("roller")).toBe("Roller module");
  expect(selection("roller:1")).toEqual({ module: "roller", kind: "roller", index: 1 });
  expect(selection("roller2:0")).toEqual({ module: "roller2", kind: "roller", index: 0 });
  expect(selection("rollermod")).toEqual({ module: "roller", kind: "roller", index: undefined });
  expect(moduleSel("roller2")).toBe("roller2mod");
  expect(selection("roller:2")).toBeUndefined();
});

test("the inspector's line for a roller", async () => {
  const { bench } = await start([SIX, SIX]);
  let m = bench.mirror;
  expect(rollerLine(m, "roller", 0)).toBe("roller, roller 0: 0 Clicks down, 0 up");
  for (const clicks of [1, 1, -1] as const) m = apply(m, { type: "roller", module: "roller2", index: 1, clicks });
  expect(rollerLine(m, "roller2", 1)).toBe("roller2, roller 1: 2 Clicks down, 1 up");
  expect(rollerLine(m, "roller2", 0)).toBe("roller2, roller 0: 0 Clicks down, 0 up");
  expect(rollerLine(m, "roller", 1)).toBe("roller, roller 1: 0 Clicks down, 0 up"); // the first Roller module's counts are its own
});

test("a selected LED names its Light's part of the desk, and the LED: the inspector builds what it builds for the Light", () => {
  expect(selection("knob:0.2")).toEqual({ module: "knob", kind: "knob", index: 0, led: 2 });
  expect(selection("base.14")).toEqual({ module: "base", kind: "base", index: undefined, led: 14 });
  expect(selection("fader2:3.7")).toEqual({ module: "fader2", kind: "fader", index: 3, led: 7 });
  expect(selection("base2.0")).toEqual({ module: "base2", kind: "base", index: undefined, led: 0 });
  expect(selection("knob:0")!.led).toBeUndefined();
  expect("led" in selection("knob:0")!).toBe(false);
  for (const sel of ["knob:0.3", "fader:0.8", "base.22", "key:0.0", "dial.0", "knob.1"]) expect(selection(sel)).toBeUndefined();
});
