// Going several steps at once: `undo` and `redo` take `steps`, done as one action in its turn: one set of echoes for what
// differs between the state in force and the state reached, then one `history`. Asked for more than there are, it is refused
// whole and nothing moves.
import { afterEach, expect, test } from "bun:test";
import { boot, until, type Harness, type TestClient } from "./harness";
import { solidPng } from "./jpeg-shape";

let h: Harness;
afterEach(async () => {
  if (!h) return;
  try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; }
});

const RED: [number, number, number] = [220, 0, 0];
const when = expect.any(Number);
const isHistory = (m: any) => m.type === "history";
const nextHistory = (c: TestClient) => c.next(isHistory, 3000);
const knob1 = { type: "light", module: "knob", index: 1, brightness: 4, effect: "off" };
const colour = (c: string) => ({ type: "light", module: "knob", index: 1, colour: c });
const refused = (message: string, id?: string) => ({ type: "error", code: "bad-value", message, ...(id === undefined ? {} : { id }) });

/** Knob 1's colour set to each of these in turn, one step each; both Clients' inboxes are emptied once the last is told. */
async function coloured(clients: TestClient[], ...colours: string[]): Promise<void> {
  for (const c of colours) clients[0].send(colour(c));
  for (const c of clients) { await c.next((m) => isHistory(m) && m.undo === colours.length); c.inbox.splice(0); }
}
const THREE = ["#ff0000", "#00ff00", "#0000ff"];
const STEPS = [
  { text: "Knob 1 Light: colour", from: "#ffffff", to: "#ff0000", when },
  { text: "Knob 1 Light: colour", from: "#ff0000", to: "#00ff00", when },
  { text: "Knob 1 Light: colour", from: "#00ff00", to: "#0000ff", when },
];

test("undo with steps goes that many steps as one action: one echo for what differs, then one history", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  await coloured([a, b], ...THREE);
  a.send({ type: "undo", steps: 3, id: "j1" });
  expect(await a.next()).toEqual({ ...knob1, colour: "#ffffff", id: "j1" });
  expect(await a.next()).toEqual({ type: "history", undo: 0, redo: 3, at: 0, steps: STEPS, id: "j1" });
  expect(await b.next()).toEqual({ ...knob1, colour: "#ffffff" });
  expect(await b.next()).toEqual({ type: "history", undo: 0, redo: 3, at: 0, steps: STEPS });
  for (const c of [a, b]) expect(await c.collect(30)).toEqual([]); // the states between were never applied
  await until(() => h.fake.lights("knob")[1].colour === "#ffffff");

  b.send({ type: "redo", steps: 2 });
  for (const c of [a, b]) {
    expect(await c.next()).toEqual({ ...knob1, colour: "#00ff00" });
    expect(await c.next()).toEqual({ type: "history", undo: 2, redo: 1, at: 2, steps: STEPS });
    expect(await c.collect(30)).toEqual([]);
  }
  await until(() => h.fake.lights("knob")[1].colour === "#00ff00");
  expect((await h.client()).hello.history).toEqual({ undo: 2, redo: 1, at: 2, steps: STEPS });
});

test("only what differs between the two ends is echoed", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send(colour("#ff0000"));
  a.send({ type: "screen", module: "key", brightness: 60 });
  a.send(colour("#ffffff"));
  for (const c of [a, b]) { await c.next((m) => isHistory(m) && m.undo === 3); c.inbox.splice(0); }
  a.send({ type: "undo", steps: 3 });
  for (const c of [a, b]) {
    expect(await c.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "black" }); // Knob 1 is white at both ends: no `light`
    expect(await c.next()).toMatchObject({ type: "history", undo: 0, redo: 3, at: 0 });
    expect(await c.collect(30)).toEqual([]);
  }
});

test("a plain undo, and one with steps 1, go one step and are answered as before", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  await coloured([a, b], ...THREE);
  a.send({ type: "undo" });
  for (const c of [a, b]) {
    expect(await c.next()).toEqual({ ...knob1, colour: "#00ff00" });
    expect(await c.next()).toEqual({ type: "history", undo: 2, redo: 1, at: 2, steps: STEPS });
  }
  a.send({ type: "undo", steps: 1, id: "u" });
  expect(await a.next()).toEqual({ ...knob1, colour: "#ff0000", id: "u" });
  expect(await a.next()).toEqual({ type: "history", undo: 1, redo: 2, at: 1, steps: STEPS, id: "u" });
  expect(await b.next()).toEqual({ ...knob1, colour: "#ff0000" });
  expect(await b.next()).toEqual({ type: "history", undo: 1, redo: 2, at: 1, steps: STEPS });
  a.send({ type: "redo" });
  for (const c of [a, b]) {
    expect(await c.next()).toEqual({ ...knob1, colour: "#00ff00" });
    expect(await c.next()).toEqual({ type: "history", undo: 2, redo: 1, at: 2, steps: STEPS });
    expect(await c.collect(30)).toEqual([]);
  }
});

test("steps that is no whole number, 1 or more, is bad-value at once; more steps than there are is refused whole, and nothing moves", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  /** A plain undo still goes exactly one step, to that colour, and is put back. */
  const oneStep = async (to: string, undo: number) => {
    a.send({ type: "undo" });
    expect(await a.next()).toEqual({ ...knob1, colour: to });
    expect(await a.next()).toMatchObject({ type: "history", undo: undo - 1, redo: 1 });
    a.send({ type: "redo" });
    expect(await a.next((m) => isHistory(m))).toMatchObject({ undo, redo: 0 });
    a.inbox.splice(0); b.inbox.splice(0);
  };

  a.send({ type: "undo", steps: 2, id: "n" }); // with none: as a plain undo says it, whatever `steps` says
  expect(await a.next()).toEqual(refused("nothing to undo", "n"));
  a.send({ type: "redo", steps: 2 });
  expect(await a.next()).toEqual(refused("nothing to redo"));

  await coloured([a, b], "#ff0000");
  a.send({ type: "undo", steps: 2, id: "one" });
  expect(await a.next()).toEqual(refused("there is only 1 step to undo", "one"));
  await oneStep("#ffffff", 1);

  await coloured([a, b], "#ff0000", "#00ff00", "#0000ff"); // the first changes nothing: three steps in all
  for (const type of ["undo", "redo"]) {
    for (const steps of [0, -1, 1.5, "2", null, true]) {
      a.send({ type, steps, id: "bad" });
      expect(await a.next()).toEqual(refused("steps must be a whole number, 1 or more", "bad"));
    }
  }
  a.send({ type: "undo", steps: 4, id: "four" });
  expect(await a.next()).toEqual(refused("there are only 3 steps to undo", "four"));
  a.send({ type: "undo", steps: 2 });
  await a.next((m) => isHistory(m) && m.redo === 2);
  a.send({ type: "redo", steps: 3, id: "r3" });
  expect(await a.next((m) => m.type === "error")).toEqual(refused("there are only 2 steps to redo", "r3"));
  a.send({ type: "redo", steps: 2 });
  await a.next((m) => isHistory(m) && m.redo === 0);
  await b.next((m) => isHistory(m) && m.redo === 0);
  a.inbox.splice(0);
  expect((await b.collect(30)).filter((m) => m.type === "error")).toEqual([]); // every refusal went to its sender only
  expect((await h.client()).hello.modules.knob.knobs[1].light.colour).toBe("#0000ff"); // nothing moved but what was put back
  await oneStep("#00ff00", 3);
});

test("a jump that no longer fits when its turn comes is refused whole: after another Client's write, and past the 100-step limit", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  await coloured([a, b], ...THREE);
  a.send({ type: "undo", steps: 2 });
  for (const c of [a, b]) { await c.next((m) => isHistory(m) && m.redo === 2); c.inbox.splice(0); }
  b.send({ type: "light", module: "knob", index: 1, brightness: 30 }); // the undone rows go
  for (const c of [a, b]) { await c.next((m) => isHistory(m) && m.redo === 0); c.inbox.splice(0); }
  a.send({ type: "redo", steps: 2, id: "r" });
  expect(await a.next()).toEqual(refused("nothing to redo", "r"));
  expect(await a.collect(30)).toEqual([]);
  expect(await b.collect(10)).toEqual([]);
  expect((await h.client()).hello.modules.knob.knobs[1].light).toEqual({ colour: "#ff0000", brightness: 30, effect: "off" }); // as b left it

  // The limit: 101 steps made, so the first has been dropped, and the oldest state there is is the one after the first write.
  for (const brightness of [...Array.from({ length: 100 }, (_, i) => i + 1), 50]) a.send({ type: "screen", module: "dial", brightness });
  const full = await a.next((m) => isHistory(m) && m.steps.at(-2)?.text === "Dial module Screen: brightness 100", 5000); // the last of the 101
  expect(full).toMatchObject({ undo: 100, redo: 0, at: 100 });
  expect([full.steps[0].text, full.steps.at(-1).text]).toEqual(["Dial module Screen: brightness 2", "Dial module Screen: brightness 50"]); // the first write's step is gone
  a.inbox.splice(0);
  a.send({ type: "undo", steps: 101, id: "far" });
  expect(await a.next()).toEqual(refused("there are only 100 steps to undo", "far"));
  a.send({ type: "undo", steps: 100, id: "all" });
  expect(await a.next()).toEqual({ type: "screen", module: "dial", brightness: 1, id: "all" }); // not the default 40
  expect(await a.next()).toMatchObject({ type: "history", undo: 0, redo: 100, at: 0, id: "all" });
  expect(await a.collect(30)).toEqual([]);
});

test("a jump across a Placement placed and removed never starts it; one the end state holds comes back once, under its own id", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "place", applet: "solid", places: ["key:3"], id: "p" });
  const P = (await a.next((m) => m.type === "placement" && m.id === "p", 3000)).placement;
  a.send(colour("#ff0000"));
  a.send({ type: "placement", placement: P, remove: true });
  for (const c of [a, b]) await c.next((m) => isHistory(m) && m.undo === 3);
  await h.quiet(100);
  await a.collect(60);
  for (const c of [a, b]) c.inbox.splice(0);
  const starts = h.logs.length;

  /** Everything both Clients got for one jump, `shown` messages too: the same to each, in the same order. */
  const jump = async (w: object): Promise<any[]> => {
    a.send(w);
    for (const c of [a, b]) await c.next(isHistory, 3000);
    await h.quiet(100);
    await Bun.sleep(60);
    const [toA, toB] = [a.inbox.splice(0), b.inbox.splice(0)];
    expect(toB.filter((m) => m.type !== "shown")).toEqual(toA.filter((m) => m.type !== "shown"));
    return toA as any[];
  };
  const placements = (ms: any[]) => ms.filter((m) => m.type === "placement");
  const lights = (ms: any[]) => ms.filter((m) => m.type === "light");
  const keyShown = (ms: any[]) => ms.filter((m) => m.type === "shown" && (m.module === "key" || m.place?.startsWith("key")));

  let got = await jump({ type: "undo", steps: 3 }); // from removed, over placed, to before it was placed
  expect(lights(got)).toEqual([{ ...knob1, colour: "#ffffff" }]);
  expect(placements(got)).toEqual([]);
  expect(keyShown(got)).toEqual([]); // the Placement between the two ends was never started
  expect(h.logs.slice(starts).filter((l) => l.includes(P))).toEqual([]);

  got = await jump({ type: "redo", steps: 2 }); // to placed, and the Knob red
  expect(lights(got)).toEqual([{ ...knob1, colour: "#ff0000" }]);
  expect(placements(got)).toMatchObject([{ type: "placement", placement: P, applet: "solid", places: ["key:3"] }]);
  expect(placements(got)[0].removed).toBeUndefined();

  got = await jump({ type: "redo" });
  expect(placements(got)).toEqual([{ type: "placement", placement: P, removed: true }]);
  expect(lights(got)).toEqual([]);

  got = await jump({ type: "undo", steps: 2 }); // back to placed, the Knob white
  expect(placements(got)).toMatchObject([{ type: "placement", placement: P, applet: "solid", places: ["key:3"] }]);
  expect(placements(got)[0].removed).toBeUndefined();
  expect(lights(got)).toEqual([{ ...knob1, colour: "#ffffff" }]);
  expect((await h.client()).hello.history).toMatchObject({ undo: 1, redo: 2, at: 1, steps: [{ text: "Placed Solid on Key 3" }, { text: "Knob 1 Light: colour" }, { text: "Removed Solid from Key 3" }] });
});

test("a jump and a write sent straight after it, behind a picture still being fitted, land in arrival order", async () => {
  h = await boot(); await h.joined();
  const [b, c] = [await h.client(), await h.client()];
  await coloured([c], "#ff0000", "#00ff00");
  b.image({ type: "image", module: "dial" }, await solidPng(3000, 3000, RED)); // large: still being fitted when the jump arrives
  b.send("not json");
  expect((await b.next((m) => m.type === "error")).code).toBe("bad-message"); // refused at once: the picture went first
  c.send({ type: "undo", steps: 2 }); // b's picture and the green
  c.send(colour("#0000ff"));
  const got = [];
  for (let i = 0; i < 7; i++) got.push(await c.next(undefined, 3000));
  const summary = (m: any) => (m.type === "history" ? `history ${m.undo} ${m.redo}` : m.type === "image" ? `image ${m.module}${m.url === null ? " black" : ""}` : `${m.type} ${m.colour}`);
  expect(got.map(summary)).toEqual(["image dial", "history 3 0", "light #ff0000", "image dial black", "history 1 2", "light #0000ff", "history 2 0"]);
  expect(await c.collect(30)).toEqual([]);
});

// ---------- look steps leave the Placements in force as they are ----------

/** Sends a write with an id and waits for its `placement` echo; an error fails the test. */
async function arrange(c: TestClient, w: object): Promise<any> {
  const id = `a${Math.random()}`;
  c.send({ ...w, id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`refused: ${m.message}`);
  return m;
}
/** What a Client that connects now is told: the Placements as `applet@place`, by id; Knob 1's colour; the Key Screen's brightness; the steps in force and all of them. */
async function now(): Promise<{ placements: Record<string, string>; colour: string; screen: number; at: number; steps: string[] }> {
  const hello = (await h.client()).hello as any;
  return {
    placements: Object.fromEntries(hello.placements.map((p: any) => [p.placement, `${p.applet}@${p.places.join(",")}`])),
    colour: hello.modules.knob.knobs[1].light.colour, screen: hello.modules.key.screen.brightness, at: hello.history.at, steps: hello.history.steps.map((s: any) => s.text),
  };
}
/** An undo or redo, answered; the `placement` messages it caused, which a move across look steps alone never has. */
async function move(c: TestClient, type: "undo" | "redo", steps?: number): Promise<any[]> {
  const id = `m${Math.random()}`;
  c.send({ type, ...(steps === undefined ? {} : { steps }), id });
  await c.next((m) => isHistory(m) && m.id === id, 3000);
  return c.inbox.splice(0).filter((m: any) => m.type === "placement");
}
const unrecorded = { history: false };

test("an undo or a redo across look steps alone puts back the look and leaves the Placements in force as they are, by one step and by a jump, whatever was arranged with history false in between", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  // As the Tour does: a Stop's Placement, then the person's two look steps, then another Stop's in its place.
  const stop2 = await arrange(c, { type: "place", applet: "solid", places: ["key:3"], ...unrecorded });
  c.send(colour("#00c8ff"));
  await nextHistory(c);
  c.send({ type: "screen", module: "key", brightness: 61 });
  await nextHistory(c);
  await arrange(c, { type: "placement", placement: stop2.placement, remove: true, ...unrecorded });
  const stop4 = await arrange(c, { type: "place", applet: "solid", places: ["key:7", "key:8"], ...unrecorded });
  const at4 = { [stop4.placement]: "solid@key:7,key:8" };
  c.inbox.splice(0);

  // One step back, then one more; then forward by a jump; then back by a jump: the look only, each time.
  expect(await move(c, "undo")).toEqual([]);
  expect(await now()).toMatchObject({ placements: at4, colour: "#00c8ff", screen: 40, at: 1 });
  expect(await move(c, "undo")).toEqual([]);
  expect(await now()).toMatchObject({ placements: at4, colour: "#ffffff", screen: 40, at: 0 });
  expect(await move(c, "redo", 2)).toEqual([]);
  expect(await now()).toMatchObject({ placements: at4, colour: "#00c8ff", screen: 61, at: 2 });
  expect(await move(c, "undo", 2)).toEqual([]);
  expect(await now()).toMatchObject({ placements: at4, colour: "#ffffff", screen: 40, at: 0 });

  // The Tour ends while both steps are undone: its Placement goes and the person's own comes back, unrecorded. The undone
  // steps are still there, and a redo of them brings no Arrangement of an earlier moment back with it.
  await arrange(c, { type: "placement", placement: stop4.placement, remove: true, ...unrecorded });
  const own = await arrange(c, { type: "place", applet: "solid", places: ["key:0"], ...unrecorded });
  const after = { [own.placement]: "solid@key:0" };
  c.inbox.splice(0);
  expect(await move(c, "redo")).toEqual([]);
  expect(await now()).toMatchObject({ placements: after, colour: "#00c8ff", screen: 40, at: 1 });
  expect(await move(c, "redo")).toEqual([]);
  expect(await now()).toMatchObject({ placements: after, colour: "#00c8ff", screen: 61, at: 2 });
  expect(await move(c, "undo", 2)).toEqual([]);
  expect(await now()).toEqual({ placements: after, colour: "#ffffff", screen: 40, at: 0, steps: ["Knob 1 Light: colour", "Key module Screen: brightness 61"] });
  expect(await move(c, "redo", 2)).toEqual([]);
  expect(await now()).toMatchObject({ placements: after, colour: "#00c8ff", screen: 61, at: 2 });
});

test("an undo or a redo that crosses an Arrangement step puts back the Placements of that step's moment, the same by one step at a time and by a jump; the look steps around it still leave them", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const stop = await arrange(c, { type: "place", applet: "solid", places: ["key:3"], ...unrecorded }); // unrecorded, before everything
  c.send(colour("#111111")); // a look step
  await nextHistory(c);
  const hand = await arrange(c, { type: "place", applet: "solid", places: ["key:5"] }); // an Arrangement step, by hand
  await nextHistory(c);
  const late = await arrange(c, { type: "place", applet: "solid", places: ["key:9"], ...unrecorded }); // unrecorded, after it
  c.send({ type: "screen", module: "key", brightness: 61 }); // a look step
  await nextHistory(c);
  c.inbox.splice(0);
  const [S, H, L] = [{ [stop.placement]: "solid@key:3" }, { [hand.placement]: "solid@key:5" }, { [late.placement]: "solid@key:9" }];
  const steps = ["Knob 1 Light: colour", "Placed Solid on Key 5", "Key module Screen: brightness 61"];
  const all = { placements: { ...S, ...H, ...L }, colour: "#111111", screen: 61, at: 3, steps };

  // One step at a time. The look step: nothing of the Arrangement. The Arrangement step: the state of the moment before it,
  // whole, so what was arranged since without a step goes with it. The look step under it: nothing again.
  expect(await move(c, "undo")).toEqual([]);
  expect(await now()).toEqual({ ...all, screen: 40, at: 2 });
  expect((await move(c, "undo")).map((m) => [m.placement, m.removed]).sort()).toEqual([[hand.placement, true], [late.placement, true]].sort());
  expect(await now()).toEqual({ ...all, placements: S, screen: 40, at: 1 });
  expect(await move(c, "undo")).toEqual([]);
  const start = { ...all, placements: S, colour: "#ffffff", screen: 40, at: 0 };
  expect(await now()).toEqual(start);
  // Forward: the look step, then the Arrangement step, which puts back what was in force when it was undone, then the look step.
  expect(await move(c, "redo")).toEqual([]);
  expect((await move(c, "redo")).map((m) => m.placement).sort()).toEqual([hand.placement, late.placement].sort());
  expect(await now()).toEqual({ ...all, screen: 40, at: 2 });
  expect(await move(c, "redo")).toEqual([]);
  expect(await now()).toEqual(all);

  // The same by jumps, each way: the same states at the ends.
  expect((await move(c, "undo", 3)).length).toBe(2);
  expect(await now()).toEqual(start);
  expect((await move(c, "redo", 3)).length).toBe(2);
  expect(await now()).toEqual(all);
  expect((await move(c, "undo", 2)).length).toBe(2);
  expect(await now()).toEqual({ ...all, placements: S, screen: 40, at: 1 });
  expect((await move(c, "redo", 2)).length).toBe(2);
  expect(await now()).toEqual(all);
});

test("a Preset load is an Arrangement step, though the Preset it loads holds the same Placements: an undo across it puts back the Placements of its moment", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "preset", slot: 0, action: "save", name: "Night" });
  await c.next((m) => m.type === "preset");
  c.send(colour("#111111"));
  await nextHistory(c);
  const stop = await arrange(c, { type: "place", applet: "solid", places: ["key:3"], ...unrecorded });
  c.send({ type: "preset", slot: 0, action: "load" }); // takes the Placement away and the colour back
  await nextHistory(c);
  expect(await now()).toMatchObject({ placements: {}, colour: "#ffffff", steps: ["Knob 1 Light: colour", "Loaded Preset Night"] });
  c.inbox.splice(0);
  expect((await move(c, "undo")).map((m) => m.placement)).toEqual([stop.placement]);
  expect(await now()).toMatchObject({ placements: { [stop.placement]: "solid@key:3" }, colour: "#111111", at: 1 });
});

test("a Key module's void is a look step with its own words: undone and redone by one step and by a jump, with the Placements left as they are", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const placed = await arrange(c, { type: "place", applet: "solid", places: ["key:3"], ...unrecorded });
  const screen = async () => { const s = ((await h.client()).hello as any).modules.key.screen; return [s.brightness, s.void]; };
  c.send({ type: "screen", module: "key", void: "shown" });
  expect((await nextHistory(c)).steps).toEqual([{ text: "Key module Screen: void shown", when }]);
  c.send({ type: "screen", module: "key", brightness: 60, void: "black" });
  expect((await nextHistory(c)).steps.at(-1)).toEqual({ text: "Key module Screen: brightness 60, void black", when });
  c.send({ type: "screen", module: "key", brightness: 60, void: "shown" }); // both carried, one changed
  expect((await nextHistory(c)).steps.at(-1)).toEqual({ text: "Key module Screen: void shown", when });
  // a gesture: the brightness dragged, then the void set under the same gesture, is one row that says both
  c.send({ type: "screen", module: "key", brightness: 70, gesture: "g" });
  expect((await nextHistory(c)).steps.at(-1)).toEqual({ text: "Key module Screen: brightness 70", when });
  c.send({ type: "screen", module: "key", void: "black", gesture: "g" });
  const told = await nextHistory(c);
  expect(told).toMatchObject({ undo: 4, redo: 0 });
  expect(told.steps.at(-1)).toEqual({ text: "Key module Screen: brightness 70, void black", when });
  c.send({ type: "screen", module: "key", void: "black", id: "same" }); // changes nothing: echoed, no step
  expect(await c.next((m) => m.id === "same", 3000)).toEqual({ type: "screen", module: "key", brightness: 70, void: "black", id: "same" });
  c.inbox.splice(0);

  c.send({ type: "undo", id: "u" });
  expect(await c.next((m) => m.type === "screen", 3000)).toEqual({ type: "screen", module: "key", brightness: 60, void: "shown", id: "u" });
  expect(await c.next(isHistory, 3000)).toMatchObject({ undo: 3, redo: 1, id: "u" });
  expect(await move(c, "undo")).toEqual([]);
  expect(await screen()).toEqual([60, "black"]);
  expect(await move(c, "undo", 2)).toEqual([]);
  expect(await screen()).toEqual([40, "black"]);
  expect(await move(c, "redo")).toEqual([]);
  expect(await screen()).toEqual([40, "shown"]);
  expect(await move(c, "redo", 3)).toEqual([]);
  expect(await screen()).toEqual([70, "black"]);
  const end = await now();
  expect(end.placements).toEqual({ [placed.placement]: "solid@key:3" });
  expect(end.steps).toEqual(["Key module Screen: void shown", "Key module Screen: brightness 60, void black", "Key module Screen: void shown", "Key module Screen: brightness 70, void black"]);
});
