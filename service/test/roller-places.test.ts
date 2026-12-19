// The rollers of a Roller module are Places: `roller:0` and `roller:1`. An Applet that asks for rollers is placed on them,
// hears their turns and their Module coming and going, and is refused a roller Place it did not ask for. The Service runs on
// the simulated MasterHub with a Roller module, whose allowed reports are none: a stray write to it is a violation, which the
// check after each test fails on.
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { checkDefinition } from "../src/applets/definitions";
import type { Kind } from "../src/messages";
import { byPlace, fits, parsePlace, PLACES, placesOf } from "../src/places";
import { boot, until, type Harness, type TestClient } from "./harness";

let h: Harness;
afterEach(async () => {
  if (!h) return;
  const done = h;
  h = undefined as unknown as Harness;
  await done.stop();
  expect(done.fake.violations).toEqual([]);
});

const SIX: Kind[] = ["base", "key", "fader", "knob", "dial", "roller"];
const APPLETS = { builtin: join(import.meta.dir, "fixtures/applets-roller") };

async function withRoller(): Promise<void> {
  h = await boot({ applets: APPLETS, fake: { modules: SIX } });
  await h.joined(6);
}

/** Places an Applet and resolves to the answer to it: a `placement` message or an `error`. */
async function place(c: TestClient, applet: string, places: string[]): Promise<any> {
  const id = `p${Math.random()}`;
  c.send({ type: "place", applet, places, settings: {}, id });
  return c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 5000);
}
/** Until an Applet has said `text` (of one Placement, if named). The lines stay in the inbox, for `said`: nothing here takes them. */
const heard = (c: TestClient, text: string, placement?: string) =>
  until(() => c.inbox.some((m) => m.type === "applet-log" && m.line === text && (placement === undefined || m.placement === placement)), 5000);
/** What an Applet has said so far that its Placement says: the lines of `applet-log` messages in `c`'s inbox. */
const said = (c: TestClient, placement: string) => c.inbox.filter((m) => m.type === "applet-log" && m.placement === placement).map((m: any) => m.line as string);

test("the rollers of the first Roller module are Places", () => {
  expect(parsePlace("roller:0")).toEqual({ name: "roller:0", module: "roller", kind: "roller", index: 0 });
  expect(parsePlace("roller:1")).toEqual({ name: "roller:1", module: "roller", kind: "roller", index: 1 });
  expect(parsePlace("roller2:1")).toEqual({ name: "roller2:1", module: "roller2", kind: "roller", index: 1 });
  for (const no of ["roller:2", "roller", "roller2", "roller2:2", "roller:-1", "roller:01", "roller1:0"]) expect(parsePlace(no)).toBeUndefined();
  expect(placesOf("roller2")).toEqual(["roller2:0", "roller2:1"]);
  expect(PLACES).toHaveLength(27);
  expect(PLACES.slice(-2)).toEqual(["roller:0", "roller:1"]);
  expect(PLACES.slice(23, 25)).toEqual(["dial", "base"]); // the rollers come after the Base, as the last kind
  for (const p of PLACES) expect(parsePlace(p)?.name).toBe(p);
  expect(["roller2:0", "roller:1", "base", "roller:0", "dial", "knob:2"].sort(byPlace)).toEqual(["knob:2", "dial", "base", "roller:0", "roller:1", "roller2:0"]);
});

test("fits counts rollers as it counts Knobs: no spec for them takes none", () => {
  expect(fits({ rollers: { min: 2, max: 2 } }, ["roller:0", "roller:1"])).toBeUndefined();
  expect(fits({ rollers: { min: 1, max: 2 } }, ["roller2:1", "roller:0"])).toBeUndefined(); // rollers may come from several Modules
  expect(fits({ rollers: { min: 1, max: 1 } }, ["roller:0", "roller:1"])).toBe("it takes exactly 1 Roller, got 2");
  expect(fits({ rollers: { min: 2, max: 2 } }, ["roller:0"])).toBe("it takes exactly 2 Rollers, got 1");
  expect(fits({ rollers: { min: 1, max: 2 }, base: true }, ["base"])).toBe("it takes 1 to 2 Rollers, got 0");
  expect(fits({ knobs: { min: 1, max: 3 } }, ["knob:0", "roller:0"])).toBe("it takes no Rollers, got 1"); // as a Knob is refused where there are none:
  expect(fits({ keys: { min: 1, max: 1 } }, ["key:0", "knob:0"])).toBe("it takes no Knobs, got 1");
  expect(fits({ rollers: { min: 0, max: 2 } }, ["roller:1"])).toBeUndefined();
});

test("an Applet's definition may ask for rollers, and the sentences listing what places may hold name them", () => {
  expect(checkDefinition({ name: "R", places: { rollers: { min: 1, max: 2 } } })).toMatchObject({ places: { rollers: { min: 1, max: 2 } } });
  expect(checkDefinition({ name: "R", places: { rollers: { min: 3, max: 3 } } })).toBe("places.rollers asks for at least 3, and there are 2");
  expect(checkDefinition({ name: "R", places: { rollers: { min: 2, max: 1 } } })).toBe("places.rollers must be { min, max }, whole numbers with min no more than max");
  expect(checkDefinition({ name: "R", places: { rollers: { min: 0, max: 0 } } })).toBe("places allows no Place: give at least one of keys, faders, knobs, rollers, dial, base or leds");
  expect(checkDefinition({ name: "R", places: { wheels: { min: 1, max: 1 } } })).toBe("places.wheels is not a kind of Place: they are keys, faders, knobs, rollers, dial, base and leds");
});

test("an Applet that asks for rollers is placed on them and hears their turns", async () => {
  await withRoller();
  const c = await h.client();
  const p = await place(c, "rolls", ["roller:0", "roller:1"]);
  expect(p).toMatchObject({ type: "placement", places: ["roller:0", "roller:1"], state: "running" });
  await heard(c, 'rollers [{"module":"roller","index":0,"present":true},{"module":"roller","index":1,"present":true}]');
  h.hand.turnRoller(0, 2);
  h.hand.turnRoller(1, -1);
  await heard(c, "roller:1 turn -1");
  expect(said(c, p.placement).filter((l) => l.includes(" turn "))).toEqual(["roller:0 turn 1", "roller:0 turn 1", "roller:1 turn -1"]);
});

test("an Applet hears a roller's Module come and go", async () => {
  await withRoller();
  const c = await h.client();
  const p = await place(c, "rolls", ["roller:0", "roller:1"]);
  await heard(c, "rollers " + JSON.stringify([0, 1].map((index) => ({ module: "roller", index, present: true }))));
  h.fake.unplug("roller");
  await heard(c, "present roller false");
  h.fake.plug("roller");
  await heard(c, "present roller true");
  h.hand.turnRoller(1, 1); // and it hears the Module again
  await heard(c, "roller:1 turn 1");
  expect(said(c, p.placement).filter((l) => l.startsWith("present "))).toEqual(["present roller false", "present roller true"]); // one line each, for two rollers
});

test("an Applet that lists no rollers is refused a roller Place", async () => {
  await withRoller();
  const c = await h.client();
  // A Knob Applet on a Roller module's roller alone is short of its Knobs first; with a Knob it is refused the roller as a Knob is refused where there are none.
  expect((await place(c, "knobby", ["roller:0"])).message).toBe("knobby cannot go on roller:0: it takes 1 to 3 Knobs, got 0");
  expect((await place(c, "knobby", ["knob:0", "roller:0"])).message).toBe("knobby cannot go on knob:0, roller:0: it takes no Rollers, got 1");
  expect((await place(c, "knobby", ["knob:0", "roller:0", "roller:1"])).message).toBe("knobby cannot go on knob:0, roller:0, roller:1: it takes no Rollers, got 2");
  expect(c.inbox.filter((m) => m.type === "placement")).toEqual([]);
});

test("a roller Place is refused to an Applet that asks for too few or too many", async () => {
  await withRoller();
  const c = await h.client();
  expect((await place(c, "roll", ["roller:0", "roller:1"])).message).toBe("roll cannot go on roller:0, roller:1: it takes exactly 1 Roller, got 2");
  expect((await place(c, "rolls", ["roller:0"])).message).toBe("rolls cannot go on roller:0: it takes exactly 2 Rollers, got 1");
  expect((await place(c, "rolls", ["knob:0"])).message).toBe("rolls cannot go on knob:0: it takes no Knobs, got 1");
  expect((await place(c, "roll", ["roller:2"])).message).toBe("roller:2 is not a Place");
  expect((await place(c, "roll", ["roller3:0"])).message).toBe("there is no Module roller3");
  expect(await place(c, "roll", ["roller:1"])).toMatchObject({ type: "placement", state: "running" });
});

test("a Light or a picture on a roller Place is a fault of the Applet, and nothing reaches the Roller module", async () => {
  await withRoller();
  const c = await h.client();
  const light = await place(c, "badroll", ["roller:0"]), picture = await place(c, "badpic", ["roller:1"]);
  expect([light.state, picture.state]).toEqual(["running", "running"]);
  await heard(c, "asked", light.placement);
  await heard(c, "asked", picture.placement);
  h.hand.turnRoller(0, 1); // each went on running, and still hears its roller
  h.hand.turnRoller(1, -1);
  await heard(c, "turn 1", light.placement);
  await heard(c, "turn -1", picture.placement);
  const fault = "(further messages with this fault are dropped without a word)";
  expect(said(c, light.placement).filter((l) => l.includes("dropped"))).toEqual([`dropped a Light for roller:0, which has no Light ${fault}`]);
  expect(said(c, picture.placement).filter((l) => l.includes("dropped"))).toEqual([`dropped a picture for key:0, which this Placement does not hold ${fault}`]);
  // The firmware-version read at its one join is all the Roller module has been sent.
  expect(h.fake.receivedAll().filter((m) => m.kind === "roller").flatMap((m) => m.log).map((m) => `${m.type} ${m.bytes[0].toString(16)}`)).toEqual(["get 2e"]);
  expect(h.fake.violations).toEqual([]);
});

test("two Applets can hold one roller each", async () => {
  await withRoller();
  const c = await h.client();
  const a = await place(c, "roll", ["roller:0"]), b = await place(c, "roll", ["roller:1"]);
  expect([a.state, b.state]).toEqual(["running", "running"]);
  expect((await place(c, "roll", ["roller:1"])).type).toBe("error"); // a roller is held by one Placement
  await heard(c, "roller roller:0", a.placement);
  await heard(c, "roller roller:1", b.placement);
  h.hand.turnRoller(0, 2);
  h.hand.turnRoller(1, -3);
  await heard(c, "roller:1 turn -1", b.placement);
  await until(() => said(c, a.placement).filter((l) => l.includes(" turn ")).length >= 2 && said(c, b.placement).filter((l) => l.includes(" turn ")).length >= 3);
  expect(said(c, a.placement).filter((l) => l.includes(" turn "))).toEqual(["roller:0 turn 1", "roller:0 turn 1"]);
  expect(said(c, b.placement).filter((l) => l.includes(" turn "))).toEqual(["roller:1 turn -1", "roller:1 turn -1", "roller:1 turn -1"]);
});

test("a roller's turn reaches only the roller listeners, never a Knob's or the Dial's, and theirs never reach a roller's", async () => {
  await withRoller();
  const c = await h.client();
  // One Applet holds roller 0, Knob 0 and the Dial; a roller event has the Knob's index and the Dial's shape, and is neither.
  const p = await place(c, "mixed", ["knob:0", "roller:0", "dial"]);
  expect(p).toMatchObject({ type: "placement", state: "running" });
  await heard(c, "started");
  h.hand.turnRoller(0, 1);
  h.hand.turnRoller(1, 1); // not held
  h.hand.turnKnob(0, -1);
  h.hand.turnDial(1);
  await heard(c, "dial turn 1");
  await until(() => said(c, p.placement).length >= 3);
  expect(said(c, p.placement).filter((l) => l !== "started")).toEqual(["roller:0 turn 1", "knob:0 turn -1", "dial turn 1"]);
});

test("a roller's turns reach every Client whether or not an Applet holds it", async () => {
  await withRoller();
  const c = await h.client(), d = await h.client();
  h.hand.turnRoller(1, -2);
  expect(await c.collect(60)).toEqual(Array(2).fill({ type: "roller", module: "roller", index: 1, clicks: -1 }));
  expect(await d.collect(60)).toEqual(Array(2).fill({ type: "roller", module: "roller", index: 1, clicks: -1 }));
  const p = await place(c, "roll", ["roller:1"]);
  await heard(c, "roller roller:1", p.placement);
  h.hand.turnRoller(1, 1);
  h.hand.turnRoller(0, 1); // held by none
  await heard(c, "roller:1 turn 1", p.placement);
  const got = (x: TestClient) => x.inbox.filter((m) => m.type === "roller");
  await until(() => got(d).length >= 2);
  expect(got(d)).toEqual([{ type: "roller", module: "roller", index: 1, clicks: 1 }, { type: "roller", module: "roller", index: 0, clicks: 1 }]);
});
