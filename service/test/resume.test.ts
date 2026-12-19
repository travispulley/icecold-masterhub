import { afterEach, expect, test } from "bun:test";
import { TIMINGS, type Timings } from "../src/constants";
import type { Kind, ModuleMessage } from "../src/messages";
import { hex } from "../src/protocol/reports";
import { tickWatch } from "../src/resume";
import { boot, FAST, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

let h: Harness;
// Each harness is stopped and checked once; the tickWatch test boots none.
afterEach(async () => {
  if (!h) return;
  try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; }
});

const KINDS: Kind[] = ["base", "key", "fader", "knob", "dial"];
const SCREENS = ["key", "dial"] as const;
const RED: [number, number, number] = [220, 0, 0], GREEN: [number, number, number] = [0, 200, 0];
const resumedLines = () => h.logs.filter((l) => l.startsWith("resumed after"));
const failedKeyJoins = () => h.logs.filter((l) => l.startsWith("could not join key serial=FAKE-key"));
/** The software-mode SETs a Key or Dial module (a kind, or an id) has received. */
const softwareSets = (kindOrId: string) => h.fake.received(kindOrId).filter((r) => r.type === "set" && ["03 3a 01", "03 49 01"].includes(hex(r.bytes, 3)));
const keySoftwareSets = () => softwareSets("key");
/** The feature reports a Module received, in order: a SET as its first three bytes, a GET as its report id. */
const features = (id: string) => h.fake.received(id).filter((r) => r.type !== "output").map((r) => hex(r.bytes, r.type === "get" ? 1 : 3));
/** The software-mode SETs to each Screen's Module since `at`: one each, none sooner than `settle` after it. */
function expectOneSetEachAfter(at: number, settle: number): void {
  for (const k of SCREENS) {
    const sets = softwareSets(k).filter((r) => r.at > at);
    expect(sets).toHaveLength(1);
    expect(sets[0].at - at).toBeGreaterThanOrEqual(settle - 2);
  }
}

/**
 * Boots with a resume watch the test fires by hand and a kernel time slept it moves on. `watching` is false once the Service
 * has stopped the watch. `sleep(ms)` is what the machine sleeping and waking does: the Key and Dial modules lose their pictures
 * (and drop to hardware mode wakeClearMs later) and the time slept grows by ms; it returns when, and the tick has not reported
 * it yet (`fire` does that).
 */
async function bootWatched(o: { timings?: Partial<Timings>; modules?: Kind[] } = {}) {
  let fire!: (awayMs: number) => void;
  let watching = false, slept = 0;
  h = await boot({
    timings: o.timings, fake: { modules: o.modules }, sleptMs: () => slept,
    resume: (onResume) => { fire = onResume; watching = true; return () => { watching = false; }; },
  });
  await h.joined((o.modules ?? KINDS).length);
  return {
    fire: (awayMs: number) => fire(awayMs),
    watching: () => watching,
    sleep: (ms: number) => { h.fake.suspend(); slept += ms; return performance.now(); },
  };
}

/** The `module` messages a Client gets, oldest first, until each of `kinds` has been announced present `times` times. */
async function untilBack(c: TestClient, kinds = KINDS, times = 1): Promise<ModuleMessage[]> {
  const seen: ModuleMessage[] = [];
  while (kinds.some((k) => seen.filter((m) => m.module === k && m.present).length < times)) seen.push(await c.next((m) => m.type === "module", 2000));
  return seen;
}
const leftThenBack = (seen: ModuleMessage[]) => KINDS.map((k) => seen.filter((m) => m.module === k).map((m) => m.present));
const EACH_LEFT_THEN_BACK = KINDS.map(() => [false, true]);

/** A red Key image in Key slot 3 and a green Dial image, on the Screens. */
async function setPictures(c: TestClient): Promise<void> {
  const [panels, dials] = [h.fake.images("panel").length, h.fake.images("dial").length];
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, GREEN));
  for (let i = 0; i < 2; i++) await c.next((m) => m.type === "image");
  await until(() => h.fake.images("panel").length > panels && h.fake.images("dial").length > dials);
  await h.quiet();
}
async function expectHeldPictures(): Promise<void> {
  expect([h.fake.mode("key"), h.fake.mode("dial")]).toEqual(["software", "software"]);
  expect(near(pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 303 + 36, 1 + 36), RED)).toBe(true); // Key slot 3
  expect(near(pixel(await decodeRgb(h.fake.images("dial").at(-1)!), 120, 120), GREEN)).toBe(true);
}

test("tickWatch reports what the machine slept, and nothing else", () => {
  let slept = 1000, tick = () => {}, every = 0, stopped = false;
  const reports: number[] = [];
  const serviceClock = () => { throw new Error("the watch's own sleptMs is read, not the Service's"); };
  const unwatch = tickWatch({ sleptMs: () => slept, every: (fn, ms) => { tick = fn; every = ms; return () => { stopped = true; }; } })((awayMs) => reports.push(awayMs), serviceClock);
  expect(every).toBe(1000);
  tick();
  tick(); // a tick that came late (a stall): nothing was slept, so nothing to report
  slept += 49; // under SLEPT_MIN_MS
  tick();
  expect(reports).toEqual([]);
  slept += 8000;
  tick();
  tick();
  expect(reports).toEqual([8000]); // once
  slept += 50;
  tick();
  expect(reports).toEqual([8000, 50]);
  unwatch();
  expect(stopped).toBe(true);
});

test("after a resume the Key and Dial modules are in software mode with the held picture again", async () => {
  const w = await bootWatched();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  await c.next((m) => m.type === "light");
  await setPictures(c);

  const resumedAt = w.sleep(8000);
  w.fire(8000);
  expect(leftThenBack(await untilBack(c))).toEqual(EACH_LEFT_THEN_BACK);
  expect(resumedLines()).toEqual(["resumed after 8 s: re-joining"]);
  await expectHeldPictures();
  // The held Lighting went out again: Knob 1's colour among it.
  expect(h.fake.received("knob").some((r) => r.at > resumedAt && hex(r.bytes, 7) === "02 2d 02 01 ff 00 00")).toBe(true);
});

/** The report ids of the GETs a Module (a kind, or an id) has been sent since `from` (an index into what it received), in hex. */
const getsSince = (kindOrId: string, from: number) => h.fake.received(kindOrId).slice(from).filter((r) => r.type === "get").map((r) => r.bytes[0].toString(16));

test("a re-join after a resume sends the Dial no firmware GET: software mode, then only the geometry GET", async () => {
  const w = await bootWatched();
  const c = await h.client();
  const from = h.fake.received("dial").length;
  w.sleep(8000);
  w.fire(8000);
  await untilBack(c);
  expect(getsSince("dial", from)).toEqual(["4b"]);
  const after = h.fake.received("dial").slice(from).filter((r) => r.type !== "output").map((r) => hex(r.bytes, r.type === "get" ? 1 : 3));
  expect(after.slice(0, 2)).toEqual(["03 49 01", "4b"]);
  expect(h.logs.filter((l) => l.startsWith("joined dial "))).toEqual(Array(2).fill("joined dial serial=FAKE-dial firmware=01.00.04.00"));
});

test("a Dial whose first firmware GET came back empty is not sent it again on a re-join after a resume", async () => {
  const w = await bootWatched({ modules: [] });
  const get = h.fake.getFeature.bind(h.fake);
  h.fake.getFeature = async (id, reportId) => {
    const reply = await get(id, reportId);
    if (reportId !== 0x48) return reply;
    const none = new Uint8Array(32);
    none[0] = 0x48; // what hidraw hands back for a GET the Module did not answer
    return none;
  };
  const dial = h.fake.plug("dial");
  await h.joined(1);
  const from = h.fake.received(dial).length;
  w.sleep(8000);
  w.fire(8000);
  await h.joined(2);
  expect(getsSince(dial, from)).toEqual(["4b"]);
  expect(h.logs.filter((l) => l.startsWith("joined dial "))).toEqual(Array(2).fill("joined dial serial=FAKE-dial firmware=unknown"));
  expect(h.logs.filter((l) => l.includes("no firmware version"))).toEqual(["dial serial=FAKE-dial: no firmware version in the reply"]);
});

const failedDialJoins = () => h.logs.filter((l) => l.startsWith("could not join dial serial=FAKE-dial"));

/** Boots with no Module, plugs the Dial with its firmware GET unanswered (the call rejects, as hidraw's does on an ioctl error), and waits for that join to fail. */
async function dialWhoseFirstFirmwareGetFails(o: { timings?: Partial<Timings> } = {}) {
  const w = await bootWatched({ ...o, modules: [] });
  h.fake.noAnswer(0x48);
  const dial = h.fake.plug("dial");
  await until(() => failedDialJoins().length === 1, 2000);
  expect(getsSince(dial, 0)).toEqual(["4b", "48"]);
  return { w, dial, from: h.fake.received(dial).length };
}

test("a Dial whose first firmware GET fails is not sent it again on the re-join after a resume, and ends present", async () => {
  const { w, dial, from } = await dialWhoseFirstFirmwareGetFails();
  h.fake.noAnswer(0x48, false); // it would answer now: it is still not asked
  w.sleep(8000);
  w.fire(8000);
  await until(() => h.logs.some((l) => l.startsWith("joined dial ")), 2000);
  expect(getsSince(dial, from)).toEqual(["4b"]);
  expect(h.fake.mode("dial")).toBe("software");
  expect((await h.client()).hello.modules.dial.present).toBe(true);
  expect(h.logs.filter((l) => l.startsWith("joined dial "))).toEqual(["joined dial serial=FAKE-dial firmware=unknown"]);
  expect(failedDialJoins()).toHaveLength(1);
});

test("a Dial whose first firmware GET fails is not sent it again by a re-join that fails, nor by its retry", async () => {
  const { w, dial, from } = await dialWhoseFirstFirmwareGetFails({ timings: { rejoinRetryMs: 100 } });
  w.sleep(8000);
  h.fake.noAnswer(0x4b); // the re-join fails at its geometry GET, so it is tried again
  w.fire(8000);
  await until(() => failedDialJoins().length === 2, 2000);
  h.fake.noAnswer(0x4b, false);
  await until(() => h.logs.some((l) => l.startsWith("joined dial ")) || failedDialJoins().length === 3, 2000); // joined, or the retry failed too
  expect(getsSince(dial, from)).toEqual(["4b", "4b"]);
  expect(h.fake.mode("dial")).toBe("software");
  expect(h.logs.filter((l) => l.startsWith("joined dial "))).toEqual(["joined dial serial=FAKE-dial firmware=unknown"]);
});

test("a Dial re-join that fails and is tried again sends no firmware GET either", async () => {
  const w = await bootWatched({ timings: { rejoinRetryMs: 100 } });
  const c = await h.client();
  const from = h.fake.received("dial").length;
  w.sleep(8000);
  h.fake.noAnswer(0x4b); // the Dial module's geometry GET
  w.fire(8000);
  await until(() => h.logs.some((l) => l.startsWith("could not join dial serial=FAKE-dial")), 2000);
  h.fake.noAnswer(0x4b, false);
  await c.next((m) => m.type === "module" && m.module === "dial" && m.present, 2000);
  expect(getsSince("dial", from)).toEqual(["4b", "4b"]);
});

test("the real settle after a sleep is 6 s, the project's wait before taking a Module after a hand-back", () => {
  expect(TIMINGS.resumeSettleMs).toBe(6000);
});

test("a resume starts the pass at once: the Base, Fader and Knob modules are back at once, the Key and Dial modules once the wake has settled", async () => {
  const settle = 300;
  const w = await bootWatched({ timings: { resumeSettleMs: settle } });
  const c = await h.client();
  const sleptAt = w.sleep(8000);
  w.fire(8000);
  const seen = await untilBack(c);
  const backAt = (k: Kind) => c.when(seen.find((m) => m.module === k && m.present)!) - sleptAt;
  for (const k of ["base", "fader", "knob"] as const) expect(backAt(k)).toBeLessThan(settle / 2);
  for (const k of SCREENS) expect(backAt(k)).toBeGreaterThanOrEqual(settle);
  expectOneSetEachAfter(sleptAt, settle); // software mode once each, and none sooner than the settle
  expect(resumedLines()).toEqual(["resumed after 8 s: re-joining"]);
});

// The test "a resume during the settle starts it again, with one log line" is gone with the Service-level settle it tested: a
// pass now starts when the tick reports, so there is no settle in the Service to start again. What it protected is covered
// here: a second sleep is settled by awake() in every join, from that sleep ("a sleep during the joins' settle that the tick has
// not reported", "a second sleep while a join waits for the first to settle"), and a second report while a pass runs makes
// one more pass, logged once ("resumes reported while the re-joins run make one more pass, logged once").

test("resumes reported while the re-joins run make one more pass, logged once", async () => {
  const w = await bootWatched({ timings: { softwareModeWaitMs: 100 } }); // the Key and Dial re-joins take a while
  const c = await h.client();
  w.sleep(8000);
  w.fire(8000);
  await until(() => c.inbox.some((m) => m.type === "module" && !m.present)); // the re-joins run
  w.fire(10000); // a report with no sleep behind it, twice: still one more pass
  w.fire(11000);
  const seen = await untilBack(c, KINDS, 2);
  seen.push(...(await c.collect(150)).filter((m) => m.type === "module"));
  expect(leftThenBack(seen)).toEqual(KINDS.map(() => [false, true, false, true]));
  expect(resumedLines()).toEqual(["resumed after 8 s: re-joining", "resumed after 10 s: re-joining"]);
  expect(keySoftwareSets()).toHaveLength(3); // the first join's and one per pass
});

test("a sleep while a re-join waits after its software-mode SET: the join waits for the wake to settle, then starts again", async () => {
  const settle = 50;
  const w = await bootWatched({ timings: { softwareModeWaitMs: 100, resumeSettleMs: settle } });
  const c = await h.client();
  const [keys, dials] = [softwareSets("key").length, softwareSets("dial").length];
  w.sleep(8000);
  w.fire(8000);
  await until(() => softwareSets("key").length > keys && softwareSets("dial").length > dials); // both wait after their SETs
  const sleptAt = w.sleep(9000); // reported to no one: the joins must notice it themselves
  await untilBack(c, [...SCREENS]);
  expectOneSetEachAfter(sleptAt, settle);
  expect(h.logs).toContain("dial serial=FAKE-dial: the machine slept while it was joining, starting again");
  expect([h.fake.mode("key"), h.fake.mode("dial")]).toEqual(["software", "software"]);
});

test("a second sleep while a re-join waits, then reported: the join starts again, and one more pass runs", async () => {
  const w = await bootWatched({ timings: { softwareModeWaitMs: 100 } });
  const c = await h.client();
  await setPictures(c);
  const sets = keySoftwareSets().length;
  w.sleep(8000);
  w.fire(8000);
  await until(() => keySoftwareSets().length > sets); // the re-join's SET has gone out; it waits softwareModeWaitMs
  w.sleep(9000);
  w.fire(9000);
  expect(leftThenBack(await untilBack(c, KINDS, 2))).toEqual(KINDS.map(() => [false, true, false, true]));
  expect(resumedLines()).toEqual(["resumed after 8 s: re-joining", "resumed after 9 s: re-joining"]);
  await expectHeldPictures();
});

test("a sleep during the joins' settle that the tick has not reported: they settle again from it", async () => {
  const settle = 200;
  const w = await bootWatched({ timings: { resumeSettleMs: settle } });
  const c = await h.client();
  w.sleep(8000);
  w.fire(8000);
  await Bun.sleep(150); // the Key and Dial re-joins wait in their settle, with about 50 ms to go
  const sleptAt = w.sleep(9000);
  await untilBack(c);
  expectOneSetEachAfter(sleptAt, settle);
  expect(resumedLines()).toEqual(["resumed after 8 s: re-joining"]);
});

test("a second sleep while a join waits for the first to settle: it settles again, then sends one SET", async () => {
  const settle = 200;
  const w = await bootWatched({ timings: { resumeSettleMs: settle }, modules: [] });
  w.sleep(8000); // nothing joined, nothing told
  const key = h.fake.plug("key"); // its join waits for that sleep to settle
  await Bun.sleep(100);
  const sleptAt = w.sleep(9000);
  await h.joined(1);
  const sets = softwareSets(key);
  expect(sets).toHaveLength(1);
  expect(sets[0].at - sleptAt).toBeGreaterThanOrEqual(settle - 2);
});

test("a join in flight across a sleep sends software mode again, after a settle and before any GET, with no resume reported", async () => {
  const w = await bootWatched({ timings: { softwareModeWaitMs: 100 }, modules: [] });
  const [key, dial] = [h.fake.plug("key"), h.fake.plug("dial")];
  await until(() => softwareSets(key).length > 0 && softwareSets(dial).length > 0); // each has sent its SET and waits
  const sleptAt = w.sleep(8000);
  await h.joined(2);
  expect(features(key).slice(0, 3)).toEqual(["03 3a 01", "03 3a 01", "3b"]);
  expect(features(dial).slice(0, 4)).toEqual(["03 49 01", "03 49 01", "4b", "48"]);
  expectOneSetEachAfter(sleptAt, FAST.resumeSettleMs);
  expect(h.logs).toContain("dial serial=FAKE-dial: the machine slept while it was joining, starting again");
  expect(resumedLines()).toEqual([]);
  expect([h.fake.mode("key"), h.fake.mode("dial")]).toEqual(["software", "software"]);
});

test("a sleep after the settle but before the SET goes out: the join still notices, settles and sends it again", async () => {
  const w = await bootWatched({ timings: { softwareModeWaitMs: 100 }, modules: [] });
  const dial = h.fake.plug("dial"); // its settle finds nothing slept; the SET goes out a moment later
  const sleptAt = w.sleep(8000); // in that moment: the SET lands just after the wake, and the firmware's clear undoes it
  await h.joined(1);
  expect(features(dial).slice(0, 4)).toEqual(["03 49 01", "03 49 01", "4b", "48"]);
  const sets = softwareSets(dial);
  expect(sets[0].at).toBeGreaterThanOrEqual(sleptAt);
  expect(sets[1].at - sleptAt).toBeGreaterThanOrEqual(FAST.resumeSettleMs - 2);
});

test("a sleep just after the Dial's geometry GET: software mode again before its firmware GET", async () => {
  const w = await bootWatched({ modules: [] });
  const get = h.fake.getFeature.bind(h.fake);
  let asleep = false;
  h.fake.getFeature = async (id, reportId) => {
    const reply = await get(id, reportId);
    if (reportId === 0x4b && !asleep) { asleep = true; w.sleep(8000); } // the machine sleeps as the reply comes back
    return reply;
  };
  const dial = h.fake.plug("dial");
  await h.joined(1);
  expect(features(dial).slice(0, 5)).toEqual(["03 49 01", "4b", "03 49 01", "4b", "48"]);
});

test("a sleep during the wait before a retry: the retry waits for the wake to settle before its SET", async () => {
  const settle = 200;
  const w = await bootWatched({ timings: { rejoinRetryMs: 100, resumeSettleMs: settle } });
  const c = await h.client();
  w.sleep(8000);
  h.fake.noAnswer(0x3b); // the Key module's geometry GET
  w.fire(8000);
  await until(() => failedKeyJoins().length > 0, 2000); // the retry waits rejoinRetryMs
  const sleptAt = w.sleep(9000);
  h.fake.noAnswer(0x3b, false);
  await c.next((m) => m.type === "module" && m.module === "key" && m.present, 2000);
  const retry = keySoftwareSets().filter((r) => r.at > sleptAt);
  expect(retry).toHaveLength(1);
  expect(retry[0].at - sleptAt).toBeGreaterThanOrEqual(settle - 2);
});

test("a resume while a plug-in join waits ends with every Module present", async () => {
  // The settle outlasts the join's wait, as the real timings do (6000 and 600).
  const w = await bootWatched({ timings: { softwareModeWaitMs: 100, resumeSettleMs: 200 } });
  const c = await h.client();
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && !m.present);
  h.fake.plug("key"); // its software-mode SET is out; it waits
  w.sleep(8000);
  w.fire(8000);
  await untilBack(c, KINDS.filter((k) => k !== "key"));
  await c.collect(200);
  const { modules } = (await h.client()).hello;
  expect(KINDS.filter((k) => !modules[k].present)).toEqual([]);
  expect([h.fake.mode("key"), h.fake.mode("dial")]).toEqual(["software", "software"]);
});

test("an unplug during a re-join leaves that Module absent and the others present", async () => {
  const w = await bootWatched({ timings: { softwareModeWaitMs: 100 } });
  const c = await h.client();
  const sets = keySoftwareSets().length;
  w.sleep(8000);
  w.fire(8000);
  await until(() => keySoftwareSets().length > sets); // the re-joins wait after their software-mode SETs
  h.fake.unplug("dial");
  const seen = await untilBack(c, KINDS.filter((k) => k !== "dial"));
  seen.push(...(await c.collect(150)).filter((m) => m.type === "module"));
  expect(leftThenBack(seen)).toEqual(KINDS.map((k) => (k === "dial" ? [false] : [false, true])));
  expect(h.logs.filter((l) => l.startsWith("could not join"))).toEqual([]);
  expect((await h.client()).hello.modules.dial.present).toBe(false);
});

test("a re-join that fails is tried once more", async () => {
  const w = await bootWatched({ timings: { rejoinRetryMs: 150 } });
  const c = await h.client();
  w.sleep(8000);
  h.fake.noAnswer(0x3b);
  w.fire(8000);
  await until(() => failedKeyJoins().length > 0);
  const failedAt = performance.now();
  h.fake.noAnswer(0x3b, false);
  await c.next((m) => m.type === "module" && m.module === "key" && m.present, 2000);
  expect(h.fake.mode("key")).toBe("software");
  expect(failedKeyJoins()).toHaveLength(1);
  expect(keySoftwareSets().at(-1)!.at - failedAt).toBeGreaterThan(130); // the retry waited rejoinRetryMs
});

test("a re-join that fails twice is given up, and the next resume is heard", async () => {
  const w = await bootWatched();
  const c = await h.client();
  w.sleep(8000);
  h.fake.noAnswer(0x3b);
  w.fire(8000);
  await until(() => failedKeyJoins().length === 2);
  await Bun.sleep(100); // well past rejoinRetryMs (30): no third try
  expect(failedKeyJoins()).toHaveLength(2);
  expect(keySoftwareSets()).toHaveLength(3); // the first join's and two re-joins'

  h.fake.noAnswer(0x3b, false);
  w.fire(7000);
  await c.next((m) => m.type === "module" && m.module === "key" && m.present, 2000);
  expect(resumedLines()).toEqual(["resumed after 8 s: re-joining", "resumed after 7 s: re-joining"]);
});

test("a join after a plug-in that fails is not tried again", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && !m.present);
  h.fake.noAnswer(0x3b);
  const id = h.fake.plug("key");
  await until(() => failedKeyJoins().length > 0);
  await Bun.sleep(100); // well past rejoinRetryMs (30)
  expect(failedKeyJoins()).toHaveLength(1);
  expect(softwareSets(id)).toHaveLength(1);
});

test("a resume after stop does nothing, and stop ends the watch", async () => {
  const w = await bootWatched();
  expect(w.watching()).toBe(true);
  await h.service.stop();
  expect(w.watching()).toBe(false);
  const logged = h.logs.length;
  w.fire(8000);
  await Bun.sleep(50);
  expect(h.logs.slice(logged)).toEqual([]);
});

test("a stop while the Key and Dial re-joins wait for the wake to settle hands both back, and joins neither", async () => {
  const settle = 300;
  const w = await bootWatched({ timings: { resumeSettleMs: settle } });
  const c = await h.client();
  w.sleep(8000);
  const [keys, dials, logged] = [h.fake.received("key").length, h.fake.received("dial").length, h.logs.length];
  w.fire(8000);
  await until(() => c.inbox.filter((m) => m.type === "module" && !m.present).length === KINDS.length); // the re-joins have begun
  await Bun.sleep(50); // the Key and Dial re-joins wait in their settle
  await h.service.stop();
  await Bun.sleep(settle + 50); // past the end of the settle: no software-mode SET follows
  expect(resumedLines()).toEqual(["resumed after 8 s: re-joining"]);
  expect(h.logs.slice(logged).filter((l) => /^(joined (key|dial)|could not join) /.test(l))).toEqual([]); // the Base, Fader and Knob re-joined at once
  expect(h.fake.received("key").slice(keys).map((r) => hex(r.bytes, 3))).toEqual(["03 3a 00"]); // the hand-back only
  expect(h.fake.received("dial").slice(dials).map((r) => hex(r.bytes, 3))).toEqual(["03 49 00"]);
});

test("a sleep clock that cannot be read does not stop the Service: one log line, and no resume is noticed", async () => {
  let tick = () => {};
  h = await boot({
    sleptMs: () => { throw new Error("no clock here"); },
    resume: tickWatch({ every: (fn) => { tick = fn; return () => {}; } }), // reads the Service's clock
  });
  await h.joined();
  expect(h.logs.filter((l) => l.startsWith("cannot read the sleep clock"))).toEqual(["cannot read the sleep clock: no clock here; resume will not be noticed"]);
  for (let i = 0; i < 3; i++) tick();
  await Bun.sleep(30);
  expect(resumedLines()).toEqual([]);
  expect(h.logs.filter((l) => l.startsWith("left "))).toEqual([]);
});
