// Applets that go wrong, over the WebSocket and the fake MasterHub: one that crashes is logged, cleared and restarted with a
// growing wait until five crashes make it `failed`; one stuck in a loop is terminated while Control events keep flowing; one
// that logs in a loop is held to 20 lines a second. Nothing a misbehaving Applet does reaches another Placement or a Client.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyWindow } from "../src/places";
import { boot, FAST, FIXTURE_APPLETS, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel } from "./jpeg-shape";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0], BLUE: RGB = [0, 0, 255], BLACK: RGB = [0, 0, 0];
const centre = (index: number): [number, number] => { const w = keyWindow(index); return [w.x + Math.floor(w.width / 2), w.y + Math.floor(w.height / 2)]; };
/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;

// An Applet of Travis's own that logs a 600-character line and 999 more in a loop on each press.
let own: string;
beforeAll(() => {
  own = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  writeFileSync(join(own, "chatty.ts"), `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Chatty", places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    ctx.keys[0].on("down", () => {
      ctx.log("x".repeat(600));
      for (let i = 1; i < 1000; i++) ctx.log(\`line \${i}\`);
    });
  },
});
`);
  // And one that, on a press of its first Key, posts in a loop for a second: a clear of that Key, or its Surface's picture.
  writeFileSync(join(own, "spin.ts"), `import { defineApplet, draw } from "masterhub";
export default defineApplet({
  name: "Spin", places: { keys: { min: 1, max: 15 } },
  settings: { posts: { type: "choice", label: "Posts", options: ["clear", "surface"], default: "clear" } },
  start(ctx) {
    const s = ctx.surface!, px = draw.solid("#00ff00", s.width, s.height);
    ctx.keys[0].on("down", () => {
      const t = performance.now();
      while (performance.now() - t < 1000) ctx.settings.posts === "surface" ? s.show(px) : ctx.keys[0].clear();
      ctx.log("looped for a second");
    });
    ctx.log("started");
  },
});
`);
});
afterAll(() => rmSync(own, { recursive: true, force: true }));

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], settings?: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...(settings ? { settings } : {}), id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

/** Sends a `placement` change with an id and returns the writer's echo of it, or the error. */
async function change(c: TestClient, placement: string, what: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "placement", placement, ...what, id });
  return c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
}

const at = async (jpeg: Uint8Array, [x, y]: [number, number]) => pixel(await decodeRgb(jpeg), x, y);

/** Until the newest picture the fake Key module received shows `rgb` in Key `index`'s window. */
async function keyShows(index: number, rgb: RGB, ms = 2000): Promise<void> {
  const end = performance.now() + ms;
  let seen: Uint8Array | undefined;
  for (;;) {
    const last = h.fake.images("panel").at(-1);
    if (last && last !== seen) {
      seen = last;
      if (near(await at(last, centre(index)), rgb)) return;
    }
    if (performance.now() > end) throw new Error(`Key ${index} does not show ${rgb} within ${ms} ms`);
    await Bun.sleep(5);
  }
}

/** The next line that Placement logs for which `pred` holds. */
const logged = (c: TestClient, placement: string, pred: (line: string) => boolean, ms = 2000) =>
  c.next((m) => m.type === "applet-log" && m.placement === placement && pred(m.line), ms);

/**
 * For 200 ms, a Key 2 press or release every 10 ms, with the Keys in `held` kept down; resolves to how long each took to
 * reach the Client as a `key` event, from its report reaching the Service.
 */
async function key2Presses(c: TestClient, held: number[] = []): Promise<number[]> {
  const sent: number[] = [];
  for (let i = 0; i < 20; i++) {
    h.fake.input("key", keysDown(...held, ...(i % 2 === 0 ? [2] : [])));
    sent.push(performance.now());
    await Bun.sleep(10);
  }
  const took: number[] = [];
  for (const [i, t] of sent.entries()) {
    const m = await c.next((m) => m.type === "key" && m.index === 2);
    expect(m.down).toBe(i % 2 === 0);
    took.push(c.when(m) - t);
  }
  return took;
}

test("crash beside solid: logged and cleared, restarted at growing gaps, failed after five; solid stays red; a restart runs it again", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  await place(c, "solid", ["key:2"]);
  await keyShows(2, RED);
  const from = h.fake.images("panel").length - 1; // the first picture with solid in it
  const p = await place(c, "crash", ["key:1"], { after: 30 });
  const thrown = "crash: thrown 30 ms after the start";

  const failed = await c.next((m) => m.type === "placement" && m.placement === p.placement && m.state === "failed", 3000);
  expect(failed).toEqual({ ...p, id: undefined, state: "failed", error: thrown, type: "placement" });
  const rest = await c.collect(200); // no sixth start in the 200 ms after it is failed
  const lines = rest.filter((m) => m.type === "applet-log" && m.placement === p.placement);
  expect(lines.map((m) => m.line)).toEqual([
    "started", `crashed: ${thrown}`, "restarts in 10 ms",
    "started", `crashed: ${thrown}`, "restarts in 20 ms",
    "started", `crashed: ${thrown}`, "restarts in 40 ms",
    "started", `crashed: ${thrown}`, "restarts in 80 ms",
    "started", `crashed: ${thrown}`, "failed: 5 crashes within 2 s; it stays stopped until its files change or it is restarted",
  ]);
  // Each restart came no sooner than its wait after the crash: 10, 20, 40, 80 ms.
  const starts = lines.filter((m) => m.line === "started"), crashes = lines.filter((m) => m.line.startsWith("crashed:"));
  for (let i = 0; i < 4; i++) expect(c.when(starts[i + 1]) - c.when(crashes[i])).toBeGreaterThanOrEqual(FAST.appletBackoffMs * 2 ** i - 1);
  expect(c.when(starts[4])).toBeLessThan(c.when(failed));
  // Between crashes the Placement stayed `running`, with the error.
  expect(rest.filter((m) => m.type === "placement" && m.placement === p.placement)).toContainEqual({ ...p, id: undefined, type: "placement", state: "running", error: thrown });
  expect(h.logs.filter((l) => l.startsWith(`applet ${p.placement} (crash) crashed: `))).toEqual(Array(5).fill(`applet ${p.placement} (crash) crashed: ${thrown}`));

  // Crash showed blue on Key 1 and was cleared each time, and through it all solid's window stayed red.
  const pictures = await Promise.all(h.fake.images("panel").slice(from).map((j) => decodeRgb(j)));
  expect(pictures.some((px) => near(pixel(px, ...centre(1)), BLUE))).toBe(true);
  expect(near(pixel(pictures.at(-1)!, ...centre(1)), BLACK)).toBe(true);
  for (const px of pictures) expect(near(pixel(px, ...centre(2)), RED)).toBe(true);

  expect(await change(c, p.placement, { restart: true })).toMatchObject({ placement: p.placement, state: "running", error: null });
  await logged(c, p.placement, (l) => l === "started");
});

test("stuck on a press: every Key 2 event reaches the Client within 20 ms, and it is terminated as stuck within appletStuckMs + 100 ms", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "stuck", ["key:1"], { at: "press" });
  await logged(c, p.placement, (l) => l === "started");
  const t0 = performance.now();
  h.fake.input("key", keysDown(1)); // it loops from here
  const took = await key2Presses(c, [1]);
  expect(took.filter((ms) => ms >= 20)).toEqual([]);
  const crashed = await logged(c, p.placement, (l) => l.startsWith("crashed: stuck"), 1000);
  expect(c.when(crashed) - t0).toBeLessThan(FAST.appletStuckMs + 100);
  expect(h.logs.some((l) => l.startsWith(`applet ${p.placement} (stuck) crashed: stuck`))).toBe(true);
  await logged(c, p.placement, (l) => l === "started"); // restarted, and running again until the next press
});

test("stuck at its start: Key events keep flowing, and it is terminated as stuck within appletStuckMs + 100 ms", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const t0 = performance.now();
  const p = await place(c, "stuck", ["key:1"], { at: "start" });
  const took = await key2Presses(c);
  expect(took.filter((ms) => ms >= 20)).toEqual([]);
  const crashed = await logged(c, p.placement, (l) => l.startsWith("crashed: stuck"), 1000);
  expect(c.when(crashed) - t0).toBeLessThan(FAST.appletStuckMs + 100);
  expect(h.logs.some((l) => l.startsWith(`applet ${p.placement} (stuck) crashed: stuck`))).toBe(true);
});

test("the Service stops within handBackWaitMs + 200 ms while a Worker is stuck", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "stuck", ["key:1"], { at: "press" });
  await logged(c, p.placement, (l) => l === "started");
  h.fake.input("key", keysDown(1));
  await c.next((m) => m.type === "key" && m.index === 1);
  await Bun.sleep(30); // looping now, and not yet found stuck
  const t0 = performance.now();
  await h.service.stop();
  expect(performance.now() - t0).toBeLessThan(FAST.handBackWaitMs + 200);
  expect(h.logs.some((l) => l.includes("crashed: stuck"))).toBe(false);
});

test("an Applet posting in a loop is ended as `crashed: flooding` well inside appletStuckMs, and a Key press for count beside it arrives within 50 ms after; flood beside them runs on", async () => {
  // A ping window of 100 ms (stuck still at 300): a loop of Surface pictures posts its 2000 in about 20 ms, which FAST's 20 ms window would not see.
  const timings = { appletPingMs: 100 };
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own }, timings });
  await h.joined();
  const c = await h.client();
  const flood = await place(c, "flood", ["key:12", "key:13", "base", "fader:0"]), count = await place(c, "count", ["key:7"]);
  for (const [posts, key] of [["clear", 0], ["surface", 1]] as const) {
    const spin = await place(c, "spin", [`key:${key}`], { posts });
    await logged(c, spin.placement, (l) => l === "started");
    const t0 = performance.now();
    h.fake.input("key", keysDown(key)); // it loops from here
    const crashed = await logged(c, spin.placement, (l) => l.startsWith("crashed: "), 1000);
    expect(crashed.line).toBe(`crashed: flooding: more than 2000 messages within ${timings.appletPingMs} ms`);
    expect(c.when(crashed) - t0).toBeLessThan(FAST.appletStuckMs / 3);
    expect(await logged(c, spin.placement, () => true)).toMatchObject({ line: `restarts in ${FAST.appletBackoffMs} ms` });
    const t1 = performance.now();
    h.fake.input("key", keysDown(7));
    const counted = await logged(c, count.placement, (l) => l.startsWith("count "));
    expect(c.when(counted) - t1).toBeLessThan(50);
    h.fake.input("key", keysDown());
    await logged(c, spin.placement, (l) => l === "started"); // started again, and waiting for the next press
  }
  // flood, a new colour and a new picture every millisecond, was never taken for flooding.
  await Bun.sleep(200);
  expect(h.logs.filter((l) => l.startsWith(`applet ${flood.placement} (flood)`))).toEqual([]);
  expect((await h.client()).hello.placements.find((p) => p.placement === flood.placement)).toMatchObject({ state: "running", error: null });
});

test("an Applet logging 1000 lines in a loop is held to 20 a second, the long line cut, and another Placement's Key event still arrives within 20 ms", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  const chatty = await place(c, "chatty", ["key:0"]), count = await place(c, "count", ["key:7"]);
  h.fake.input("key", keysDown(0));
  const t0 = performance.now();
  h.fake.input("key", keysDown(0, 7));
  const counted = await logged(c, count.placement, (l) => l === "count 1");
  expect(c.when(counted) - t0).toBeLessThan(20);
  const dropped = await logged(c, chatty.placement, (l) => l.endsWith("dropped"), 2000);
  expect(dropped.line).toBe("980 lines dropped");
  const lines = [...c.inbox, dropped].filter((m) => m.type === "applet-log" && m.placement === chatty.placement && c.when(m) - t0 < 1100);
  expect(lines.map((m) => m.line)).toEqual(["x".repeat(500), ...Array.from({ length: 19 }, (_, i) => `line ${i + 1}`), "980 lines dropped"]);
  expect(h.logs.filter((l) => l.startsWith(`applet ${chatty.placement} (chatty): `))).toHaveLength(21);
});
