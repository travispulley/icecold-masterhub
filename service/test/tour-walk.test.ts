// The Tour walked against the real Service, the real built-ins and the real examples, through the same code the Bench uses
// (bench/tour.ts, its Mirror kept by bench/mirror.ts). Every Placement of every Stop must be accepted and running, going Back
// must work, and ending the Tour must put back the Arrangement in force before it, the Pinned ones Pinned. If an example
// changes its Places or its settings, this is the test that fails.
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlacementInfo, ServerMessage } from "../src/messages";
import { apply, initial, type Mirror } from "../bench/mirror";
import { Answers, remember, same, STOPS, Tour, unfit, type TourWrite } from "../bench/tour";
import { boot, until, type Harness, type TestClient } from "./harness";

const BUILTIN = join(import.meta.dir, "../applets");
const EXAMPLES = join(import.meta.dir, "../examples/applets");
const LISTED = ["picture", "signal", "preset-dial", "drift", "ripple", "baton", "beacon", "catch", "chase", "clock", "command", "level", "marquee", "meter", "mixer", "preset-keys", "tally", "timer"];

let h: Harness | undefined;
let dir: string | undefined;
let pump: ReturnType<typeof setInterval> | undefined;
afterEach(async () => {
  clearInterval(pump);
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  }
});

/**
 * A Service with the built-ins and the examples and a configuration folder of its own, every Applet listed, and the Tour on a
 * Client as the Bench runs it: every message goes to the Mirror, then to the answers awaited, then to the Tour. `seen` keeps
 * every message for the test's own writes; `ask` sends one with an id and waits for the message that answers it.
 */
async function start() {
  dir = await mkdtemp(join(tmpdir(), "mh-tour-"));
  // A Worker on a busy machine can take longer to start than the test timings' 300 ms: the real 5 s keeps the walk steady.
  h = await boot({ applets: { builtin: BUILTIN, examples: EXAMPLES }, configDir: dir, timings: { appletStuckMs: 5000 } });
  await until(() => LISTED.every((id) => h!.logs.findLast((l) => l.startsWith("applets listed: "))!.split(/[ ,]+/).includes(id)), 5000);
  await h.joined();
  const c: TestClient = await h.client();
  let m: Mirror = apply(initial(), c.hello);
  const seen: ServerMessage[] = [];
  const answers = new Answers();
  let n = 0;
  const tour = new Tour({
    mirror: () => m,
    write: (msg: TourWrite) => { const id = `t${++n}`; c.send({ ...msg, id }); return answers.wait(id, 5000); },
  });
  pump = setInterval(() => {
    for (const msg of c.inbox.splice(0)) {
      const gone = msg.type === "placement" && "removed" in msg ? m.placements.find((p) => p.placement === msg.placement) : undefined;
      m = apply(m, msg);
      seen.push(msg);
      answers.heard(msg);
      tour.heard(msg, gone);
    }
  }, 2);
  let w = 0;
  const ask = async (msg: object, answer: (x: any) => boolean = () => true): Promise<any> => {
    const id = `w${++w}`;
    c.send({ ...msg, id });
    let got: any;
    await until(() => (got = seen.find((x: any) => x.id === id && (x.type === "error" || answer(x)))) !== undefined, 3000);
    if (got.type === "error") throw new Error(`refused: ${got.message}`);
    return got;
  };
  return { tour, mirror: () => m, ask };
}

/** The Tour's own Placements in force now. */
const ours = (m: Mirror, tour: Tour) => m.placements.filter((p) => tour.state!.made.includes(p.placement));

/** Every Placement the Stop makes is in force as the Stop makes it, the Tour's, running, with no error; no Place twice. */
function arranged(m: Mirror, tour: Tour, n: number): void {
  const stop = STOPS[n];
  const places = stop.placements.flatMap((p) => p.places);
  expect(new Set(places).size).toBe(places.length);
  const mine = ours(m, tour);
  for (const tp of stop.placements) {
    const p = mine.find((x) => same(x, tp));
    expect({ stop: stop.title, applet: tp.applet, state: p?.state, error: p?.error }).toEqual({ stop: stop.title, applet: tp.applet, state: "running", error: null });
  }
  expect(mine.length).toBe(stop.placements.length); // nothing of an earlier Stop is left
}

/** How long a Stop is left before its Placements are looked at again: a Worker starts well within it. */
const SETTLE_MS = 300;

const crashes = () => h!.logs.filter((l) => / crashed: /.test(l));

test("every Stop, forwards and back, is placed and running on the real Applets, and the end puts back the Arrangement from before", async () => {
  const { tour, mirror, ask } = await start();
  // An Arrangement of the person's: unpinned with settings, and a Pinned one.
  await ask({ type: "place", applet: "clock", places: ["key:10", "key:11", "key:12", "key:13", "key:14"], settings: { colour: "#ff0000" } }, (x) => x.type === "placement");
  await ask({ type: "place", applet: "level", places: ["fader:0", "fader:1"], settings: { low: "#000000" } }, (x) => x.type === "placement");
  await ask({ type: "place", applet: "preset-dial", places: ["dial"], pinned: true }, (x) => x.type === "placement");
  const before = remember(mirror().placements);
  const beforeIds = mirror().placements.map((p) => p.placement);
  expect(before.map((p) => [p.applet, p.pinned])).toEqual([["preset-dial", true], ["clock", false], ["level", false]]);
  const steps = mirror().history.steps;
  expect(steps!.map((s) => s.text)).toEqual(["Placed Clock on Key 10 +4", "Placed Level on Fader 0 +1"]); // the person's own two

  // every Placement of every Stop fits its Applet as the Service lists it, the LEDs' Stop's among them
  for (const stop of STOPS) for (const tp of stop.placements) expect({ stop: stop.title, applet: tp.applet, unfit: unfit(mirror().applets, tp) }).toEqual({ stop: stop.title, applet: tp.applet, unfit: undefined });
  expect(STOPS.at(-2)!.title).toBe("Every LED its own");

  await tour.begin();
  expect(tour.asking).toEqual(before); // asked first, nothing done
  expect(mirror().placements.length).toBe(3);
  await tour.start();
  expect(tour.problems).toEqual([]);
  expect(mirror().placements.some((p) => beforeIds.includes(p.placement))).toBe(false);
  arranged(mirror(), tour, 0);

  for (let n = 1; n < STOPS.length; n++) {
    await tour.go(n);
    expect({ stop: STOPS[n].title, problems: tour.problems }).toEqual({ stop: STOPS[n].title, problems: [] });
    arranged(mirror(), tour, n);
    // Long enough for a Placement whose start throws with the Stop's settings to have crashed, which says so in its echo
    await Bun.sleep(SETTLE_MS);
    arranged(mirror(), tour, n);
    expect(crashes()).toEqual([]);
  }
  // The last Stops' Signal ran its check in the test's configuration folder: the Placements really started, not only placed
  await until(() => h!.logs.some((l) => /\(signal\): check "flag": there is no executable file /.test(l)), 5000);
  for (let n = STOPS.length - 2; n >= 0; n--) {
    await tour.go(n);
    expect({ stop: STOPS[n].title, problems: tour.problems }).toEqual({ stop: STOPS[n].title, problems: [] });
    arranged(mirror(), tour, n);
  }

  await tour.end();
  expect(tour.ended).toMatchObject({ back: 3, of: 3, problems: [], left: [] });
  expect(remember(mirror().placements)).toEqual(before);
  expect(mirror().history).toMatchObject({ undo: 2, redo: 0, at: 2, steps }); // nothing the Tour did, at any Stop or at its end, is an undo step
  expect(mirror().placements.every((p) => p.state === "running" && !beforeIds.includes(p.placement))).toBe(true);
  expect(mirror().placements.find((p) => p.applet === "preset-dial")!.pinned).toBe(true);
  expect(crashes()).toEqual([]);
}, 60_000);

test("the person in the middle of a Stop: a Placement removed, Presets saved and loaded, a Place taken; the Tour neither trips nor touches theirs", async () => {
  const { tour, mirror, ask } = await start();
  await tour.begin(); // the fake MasterHub starts with nothing placed: no question
  expect(tour.asking).toBeUndefined();
  const placementsAt = (title: string) => STOPS.findIndex((s) => s.title === title);

  // Placements working together: the person removes one Baton; Next goes on without it.
  await tour.go(placementsAt("Placements working together"));
  const baton = ours(mirror(), tour).find((p) => p.applet === "baton")!;
  await ask({ type: "placement", placement: baton.placement, remove: true }, (x) => x.type === "placement");
  await until(() => !mirror().placements.some((p) => p.placement === baton.placement));

  // Presets: save one, change the Marquee, save another, load the first: the Marquee comes back with its first text.
  const presets = placementsAt("Presets");
  await tour.go(presets);
  expect(tour.problems).toEqual([]);
  arranged(mirror(), tour, presets);
  const marquee = (): PlacementInfo => mirror().placements.find((p) => p.applet === "marquee")!;
  const first = marquee();
  await ask({ type: "preset", slot: 2, action: "save", name: "One" }, (x) => x.type === "preset");
  await ask({ type: "placement", placement: first.placement, settings: { text: "Two" } }, (x) => x.type === "placement");
  await ask({ type: "preset", slot: 3, action: "save", name: "Two" }, (x) => x.type === "preset");
  await ask({ type: "preset", slot: 2, action: "load" }, (x) => x.type === "history");
  await until(() => marquee()?.settings.text === first.settings.text);
  expect(mirror().placements.filter((p) => p.pinned).map((p) => p.applet).sort()).toEqual(["preset-dial", "preset-keys"]); // the Pins stayed

  // A Place the next Stop wants, taken by the person: that one Placement is refused in the Service's words, the rest placed.
  const theirs = await ask({ type: "place", applet: "signal", places: ["base"] }, (x) => x.type === "placement");
  const programs = placementsAt("Programs of your own");
  await tour.go(programs);
  expect(tour.problems).toEqual([`Signal on the Base: base is held by signal (${theirs.placement})`]);
  expect(ours(mirror(), tour).map((p) => p.applet)).toEqual(["command"]);
  expect(mirror().placements.some((p) => p.placement === theirs.placement)).toBe(true); // theirs, untouched

  // Freed, Try again places what is missing.
  await ask({ type: "placement", placement: theirs.placement, remove: true }, (x) => x.type === "placement");
  await until(() => !mirror().placements.some((p) => p.placement === theirs.placement));
  await tour.go(programs);
  expect(tour.problems).toEqual([]);
  arranged(mirror(), tour, programs);

  await tour.end();
  expect(tour.ended).toMatchObject({ back: 0, of: 0, problems: [], presets: [2, 3] });
  expect(mirror().placements).toEqual([]);
  expect(crashes()).toEqual([]);
}, 60_000);
