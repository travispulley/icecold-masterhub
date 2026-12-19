// The example Applets of set 2 (Marquee, Meter, Catch, Baton and Command), run from the examples folder beside the real built-ins,
// over the WebSocket and the fake MasterHub. What they show is read from the pictures the fake Key and Dial modules received;
// Command's programs are small scripts in a temporary configuration folder's commands/.
import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEY_SLOT_X, KEY_SLOT_Y } from "../src/constants";
import { keyWindow } from "../src/places";
import { boot, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, pixel, solidPng } from "./jpeg-shape";

/** The built-in Applets, as the Service ships them, and the examples. */
const BUILTIN = join(import.meta.dir, "../applets");
const EXAMPLES = join(import.meta.dir, "../examples/applets");
const MINE = ["baton", "catch", "command", "marquee", "meter"];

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

/** A new folder of the test's own, removed after the test. */
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}

/** A Service with the built-ins and the examples, every Module joined, and a Client. */
async function start(configDir?: string): Promise<TestClient> {
  h = await boot({ applets: { builtin: BUILTIN, examples: EXAMPLES }, configDir });
  // On a busy machine a definition can take longer to read than the test timings allow; it is read again, and listed then.
  await until(() => MINE.every((id) => h.logs.findLast((l) => l.startsWith("applets listed: "))!.split(/[ ,]+/).includes(id)), 3000);
  await h.joined();
  return h.client();
}

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], settings?: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...(settings ? { settings } : {}), id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

/** The answer to a `place` that is refused. */
async function refusedPlace(c: TestClient, applet: string, places: string[], settings?: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...(settings ? { settings } : {}), id });
  return c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
}

async function remove(c: TestClient, p: { placement: string }): Promise<void> {
  const id = `w${Math.random()}`;
  c.send({ type: "placement", placement: p.placement, remove: true, id });
  const r = await c.next((x) => (x.type === "placement" || x.type === "error") && x.id === id, 3000);
  if (r.type === "error") throw new Error(`refused: ${r.message}`);
}

type Img = Awaited<ReturnType<typeof decodeRgb>>;
type RGB = [number, number, number];

/** Until the newest picture the fake received for that Screen satisfies `ok`; returns it decoded. */
async function newest(target: "panel" | "dial", ok: (img: Img) => boolean, ms = 3000): Promise<Img> {
  const end = performance.now() + ms;
  let seen: Uint8Array | undefined;
  for (;;) {
    const last = h.fake.images(target).at(-1);
    if (last && last !== seen) {
      seen = last;
      const img = await decodeRgb(last);
      if (ok(img)) return img;
    }
    if (performance.now() > end) throw new Error(`no ${target} picture as wanted within ${ms} ms`);
    await Bun.sleep(5);
  }
}

/** Every Key Screen picture that arrives from now on, until `stop`, decoded in order. */
function record(): { stop: () => Promise<Img[]> } {
  const jpegs: Uint8Array[] = [];
  let next = h.fake.images("panel").length;
  const timer = setInterval(() => { const all = h.fake.images("panel"); for (; next < all.length; next++) jpegs.push(all[next]); }, 2);
  return { stop: async () => { clearInterval(timer); return Promise.all(jpegs.map(decodeRgb)); } };
}

const KEYS = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `key:${from + i}`);
/** The pixel at (x, y) of Key `index`'s slot: where its 72x72 Key picture lies on the Key Screen. */
const at = (img: Img, index: number, x: number, y: number) => pixel(img, KEY_SLOT_X[index % 5] + x, KEY_SLOT_Y[Math.floor(index / 5)] + y);
/** How many pixels of Key `index`'s slot satisfy `ok`. */
function count(img: Img, index: number, ok: (rgb: RGB) => boolean): number {
  let n = 0;
  for (let y = 0; y < 72; y++) for (let x = 0; x < 72; x++) if (ok(at(img, index, x, y))) n++;
  return n;
}
const green = ([r, g, b]: RGB) => g > 150 && r < 110 && b < 110;
const white = ([r, g, b]: RGB) => r > 170 && g > 170 && b > 170;
const red = ([r, g, b]: RGB) => r > 170 && g < 110 && b < 110;
const dark = (rgb: RGB) => Math.max(...rgb) < 40;
/** The body of a Meter's bar in #00ff00: 60 % of the colour. */
const bar = ([r, g, b]: RGB) => g > 60 && r < 50 && b < 50;

/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;
function press(index: number): void { h.fake.input("key", keysDown(index)); h.fake.input("key", keysDown()); }

/** The applet-log lines a Placement has sent that are still in the inbox. */
const linesOf = (c: TestClient, p: { placement: string }) => c.inbox.filter((m: any) => m.type === "applet-log" && m.placement === p.placement).map((m: any) => m.line);

/** Until nothing new reaches the Key Screen for `ms`, then how many pictures it has had. */
async function settled(ms = 150): Promise<number> {
  let n = h.fake.images("panel").length, since = performance.now();
  while (performance.now() - since < ms) {
    await Bun.sleep(10);
    if (h.fake.images("panel").length !== n) { n = h.fake.images("panel").length; since = performance.now(); }
  }
  return n;
}

test("the five are listed as examples, with their names and the Places they take", async () => {
  const c = await start();
  const mine = c.hello.applets.filter((a: any) => MINE.includes(a.applet));
  const example = { builtin: false, example: true };
  expect(mine.map((a: any) => ({ applet: a.applet, name: a.name, places: a.places, builtin: a.builtin, example: a.example }))).toEqual([
    { applet: "baton", name: "Baton", places: { keys: { min: 1, max: 15, shape: "any" } }, ...example },
    { applet: "catch", name: "Catch", places: { keys: { min: 4, max: 15, shape: "any" }, dial: "optional" }, ...example },
    { applet: "command", name: "Command", places: { keys: { min: 1, max: 1 } }, ...example },
    { applet: "marquee", name: "Marquee", places: { keys: { min: 1, max: 15, shape: "block" } }, ...example },
    { applet: "meter", name: "Meter", places: { keys: { min: 1, max: 15, shape: "block" } }, ...example },
  ]);
  for (const a of mine) expect(a.description.length).toBeGreaterThan(20);
  expect(h.logs.filter((l) => MINE.some((id) => l.includes(`/${id}.ts`)))).toEqual([]); // none left out, none replaced
  // A setting that becomes a wait has a max, and the Service holds to it.
  expect((await refusedPlace(c, "meter", ["key:0"], { every: 601 })).message).toBe("setting every must be at most 600");
  expect((await refusedPlace(c, "catch", KEYS(0, 3), { lit: 11 })).message).toBe("setting lit must be at most 10");
  expect((await refusedPlace(c, "command", ["key:0"], { limit: 601 })).message).toBe("setting limit must be at most 600");
  expect((await refusedPlace(c, "baton", ["key:0"], { speed: 0.1 })).message).toBe("setting speed must be at least 0.5");
});

// --- Marquee ---

test("Marquee on the top row draws its text in its colour over black, in its Key windows only, and moves; removed, nothing more is drawn and the hand-set look returns", async () => {
  const c = await start();
  c.image({ type: "image", module: "key", index: 2, id: "i2" }, await solidPng(72, 72, [255, 0, 0]));
  await c.next((m) => m.type === "image" && m.id === "i2");
  await newest("panel", (img) => red(at(img, 2, 36, 36)));
  const p = await place(c, "marquee", KEYS(0, 4), { text: "MMMMMMMMMMMM", colour: "#00ff00", speed: 400 });
  const lit = (img: Img) => [0, 1, 2, 3, 4].reduce((n, i) => n + count(img, i, green), 0);
  const first = await newest("panel", (img) => lit(img) > 2000);
  for (const i of [5, 6, 7, 8, 9]) expect(count(first, i, (rgb) => !dark(rgb))).toBe(0); // the middle row is untouched
  // Drawn over black: the hand-set red Key image beneath Key 2 does not show through.
  expect(count(first, 2, red)).toBeLessThan(10);
  // It moves: 20 px a step at 400 px a second.
  const row = (img: Img) => Array.from({ length: 480 }, (_, x) => (green(pixel(img, x, 40)) ? "1" : "0")).join("");
  await newest("panel", (img) => row(img) !== row(first));
  expect(linesOf(c, p)).toEqual([]);

  await remove(c, p);
  await newest("panel", (img) => lit(img) === 0 && red(at(img, 2, 36, 36)));
  const n = await settled();
  await Bun.sleep(200);
  expect(h.fake.images("panel").length).toBe(n); // its frame ticks ended with it
});

test("Marquee draws text holding <, &, quotes and control characters as text, and logs nothing", async () => {
  const c = await start();
  const p = await place(c, "marquee", KEYS(5, 9), { text: `<svg>&amp;"'</svg>\u0001\u0000 ]]>`, colour: "#00ff00" });
  await newest("panel", (img) => [5, 6, 7, 8, 9].reduce((n, i) => n + count(img, i, green), 0) > 300);
  await Bun.sleep(100);
  expect(linesOf(c, p)).toEqual([]);
  expect(h.logs.filter((l) => l.includes("crashed"))).toEqual([]);
});

/**
 * The left edges of the lit runs along Screen row `y` within the Key windows of `keys`: where a lit pixel follows one that is
 * not, both seen through a window (an edge made by a window's own edge is not the text's).
 */
function leftEdges(img: Img, y: number, keys: number[], lit: (rgb: RGB) => boolean): number[] {
  const seen = (x: number) => keys.some((i) => { const w = keyWindow(i); return x >= w.x && x < w.x + w.width; });
  const out: number[] = [];
  for (let x = 1; x < 480; x++) if (seen(x) && seen(x - 1) && lit(pixel(img, x, y)) && !lit(pixel(img, x - 1, y))) out.push(x);
  return out;
}

test("Marquees side by side with the same text scroll as one line: Keys 0 and 1, and Keys 2 to 4, show the text at one phase; the middle row carries on 480 px along", async () => {
  const c = await start();
  // "I" is one upright bar, then the gap: along a row the text is a bar every `period` px, so where the bars stand says where
  // each Placement thinks the text is. A Marquee that drew in its own Surface's pixels, or on a clock of its own, would put
  // Keys 2 to 4's bars off the lattice of Keys 0 and 1's. At 10 px a second, two Marquees a step apart differ by 1 px at most.
  const settings = { text: "I", colour: "#00ff00", speed: 10 };
  await place(c, "marquee", ["key:0", "key:1"], settings);
  await place(c, "marquee", KEYS(2, 4), settings);
  await place(c, "marquee", KEYS(5, 9), settings); // one Marquee across the middle row, to measure the period by
  const lit = (rgb: RGB) => rgb[1] > 128;
  let a: number[] = [], b: number[] = [], m: number[] = [];
  await newest("panel", (img) => {
    a = leftEdges(img, 40, [0, 1], lit); b = leftEdges(img, 40, [2, 3, 4], lit); m = leftEdges(img, 137, [5, 6, 7, 8, 9], lit);
    return a.length > 0 && b.length > 0 && m.length >= 2;
  }, 4000);
  const gaps = m.slice(1).map((x, i) => x - m[i]);
  const span = m.at(-1)! - m[0], period = span / Math.round(span / Math.min(...gaps));
  expect(period).toBeGreaterThan(100); // the bar and a gap of 104 px
  expect(period).toBeLessThan(160);
  const phase = (x: number) => ((x % period) + period) % period;
  const off = (x: number) => { const d = Math.abs(phase(x) - phase(a[0])); return Math.min(d, period - d); };
  for (const x of [...a, ...b]) expect(off(x), `edges ${a} | ${b}, period ${period}`).toBeLessThanOrEqual(3);
  // The middle row shows the text 480 px further along than the top row: one line read as a page.
  for (const x of m) expect(off(x + 480), `edges ${a} | ${m}, period ${period}`).toBeLessThanOrEqual(4);
});

test("Marquee goes on drawing once the Key module comes back", async () => {
  const c = await start();
  await place(c, "marquee", KEYS(0, 4), { text: "MMMMMMMMMMMM", colour: "#00ff00", speed: 400 });
  await newest("panel", (img) => count(img, 2, green) > 100 || count(img, 3, green) > 100);
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && !m.present);
  h.fake.plug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  const from = h.fake.images("panel").length;
  await until(() => h.fake.images("panel").length >= from + 3, 2000); // it moves again
  expect(h.logs.filter((l) => l.includes("crashed"))).toEqual([]);
});

// --- Meter ---

test("Meter of memory in use on the bottom row: the newest bars stand at the right, from the bottom; its figure is in the top right-hand corner; nothing is drawn between samples", async () => {
  const c = await start();
  const p = await place(c, "meter", KEYS(10, 14), { show: "memory in use", every: 0.1, colour: "#00ff00" });
  // The figure lies in Key 14's window, 8 px in from its top and right edges: x 400 to 472, y 204 to 222.
  const figure = (img: Img) => { let n = 0; for (let y = 204; y < 222; y++) for (let x = 400; x < 472; x++) if (white(pixel(img, x, y))) n++; return n; };
  const img = await newest("panel", (img) => bar(pixel(img, 470, 268)) && figure(img) > 15);
  expect(dark(pixel(img, 40, 268))).toBe(true); // too few samples yet to reach Key 10

  // A sample every 0.3 s: about two pictures in 0.6 s, where frame ticks would send dozens (FAST ticks every 5 ms).
  await remove(c, p);
  await place(c, "meter", KEYS(10, 14), { show: "memory in use", every: 0.3, colour: "#00ff00" });
  await newest("panel", (img) => bar(pixel(img, 470, 268)));
  const from = h.fake.images("panel").length;
  await Bun.sleep(600);
  expect(h.fake.images("panel").length - from).toBeLessThanOrEqual(3);
  expect(h.fake.images("panel").length - from).toBeGreaterThanOrEqual(1);
});

test("Meter shows processor use and the load average with their figures, logs nothing, and once removed draws nothing more", async () => {
  const c = await start();
  const cpu = await place(c, "meter", ["key:0"], { show: "processor use", every: 0.1 });
  const load = await place(c, "meter", ["key:4"], { show: "load average", every: 0.1 });
  await newest("panel", (img) => count(img, 0, white) > 15 && count(img, 4, white) > 15);
  await Bun.sleep(200);
  expect([...linesOf(c, cpu), ...linesOf(c, load)]).toEqual([]);
  await remove(c, cpu);
  await remove(c, load);
  await newest("panel", (img) => count(img, 0, (rgb) => !dark(rgb)) === 0 && count(img, 4, (rgb) => !dark(rgb)) === 0);
  const n = await settled();
  await Bun.sleep(300);
  expect(h.fake.images("panel").length).toBe(n); // its timer ended with it
  expect(h.logs.filter((l) => l.includes("crashed"))).toEqual([]);
});

// --- Catch ---

/** The Keys whose slot shows the lit disc: the colour at its centre. */
const litOf = (img: Img, keys: number[]) => keys.filter((i) => green(at(img, i, 36, 36)));
/** The board: a faint ring, 24 px from the centre, and nothing at the centre. */
const board = (img: Img, i: number) => at(img, i, 60, 36)[1] > 70 && dark(at(img, i, 36, 36));

test("Catch: a press starts a round; the lit Key, pressed, lights another; a press on a Key not lit ends it, every Key shows the score and that Key shows it in red; the Dial keeps score", async () => {
  const c = await start();
  const keys = [0, 1, 2, 3];
  const p = await place(c, "catch", [...keys.map((k) => `key:${k}`), "dial"], { colour: "#00ff00", lit: 3 });
  const rest = await newest("dial", (img) => [...img.data].some((v) => v > 120)); // "press a Key"
  await newest("panel", (img) => keys.every((k) => count(img, k, (rgb) => !dark(rgb)) === 0)); // the hand-set look, until a press
  press(2);
  let img = await newest("panel", (img) => litOf(img, keys).length === 1 && keys.filter((k) => !litOf(img, keys).includes(k)).every((k) => board(img, k)));
  let lit = litOf(img, keys)[0];
  for (let caught = 1; caught <= 3; caught++) {
    const dials = h.fake.images("dial").length;
    press(lit);
    img = await newest("panel", (img) => { const l = litOf(img, keys); return l.length === 1 && l[0] !== lit; }); // never the same Key twice running
    lit = litOf(img, keys)[0];
    await until(() => h.fake.images("dial").length > dials); // the score, as it goes up
  }
  const wrong = keys.find((k) => k !== lit)!;
  press(wrong);
  img = await newest("panel", (img) => keys.every((k) => count(img, k, (rgb) => white(rgb) || red(rgb)) > 30) && count(img, wrong, red) > 30);
  for (const k of keys.filter((k) => k !== wrong)) expect(count(img, k, red)).toBeLessThan(5);
  const over = await decodeRgb(h.fake.images("dial").at(-1)!);
  expect(Buffer.compare(Buffer.from(over.data), Buffer.from(rest.data))).not.toBe(0);
  expect(linesOf(c, p)).toEqual([]);
});

test("Catch: a lit Key left alone ends the round in red; a press at once is let go, and one after a moment starts afresh", async () => {
  const c = await start();
  const keys = [5, 6, 7, 8];
  await place(c, "catch", keys.map((k) => `key:${k}`), { colour: "#00ff00", lit: 0.3 });
  await Bun.sleep(300); // started and listening: it draws its pictures first, and a press before then is not heard
  press(5);
  const img = await newest("panel", (img) => litOf(img, keys).length === 1);
  const missed = litOf(img, keys)[0];
  const over = await newest("panel", (img) => count(img, missed, red) > 30 && keys.every((k) => k === missed || count(img, k, white) > 30));
  press(missed); // at once: the score stays
  await Bun.sleep(200);
  const still = await decodeRgb(h.fake.images("panel").at(-1)!);
  expect(count(still, missed, red)).toBeGreaterThan(30);
  expect(Buffer.compare(Buffer.from(still.data), Buffer.from(over.data))).toBe(0);
  await Bun.sleep(700); // past the moment after a round in which presses are let go
  press(missed);
  await newest("panel", (img) => keys.every((k) => count(img, k, red) === 0 && count(img, k, white) === 0) && keys.filter((k) => board(img, k)).length >= 3);
});

test("Catch: the Key module going away mid-round ends the round quietly, and the hand-set look is back when it returns; removed, its Keys and the Dial are clear", async () => {
  const c = await start();
  const keys = [10, 11, 12, 13];
  const p = await place(c, "catch", [...keys.map((k) => `key:${k}`), "dial"], { colour: "#00ff00", lit: 5 });
  await newest("dial", (img) => [...img.data].some((v) => v > 120)); // started and listening: "press a Key"
  press(10);
  await newest("panel", (img) => litOf(img, keys).length === 1);
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && !m.present);
  h.fake.plug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  await newest("panel", (img) => keys.every((k) => count(img, k, (rgb) => !dark(rgb)) === 0));
  // A new round, then the Placement is removed mid-round: everything it showed goes.
  press(11);
  await newest("panel", (img) => litOf(img, keys).length === 1);
  await remove(c, p);
  await newest("panel", (img) => keys.every((k) => count(img, k, (rgb) => !dark(rgb)) === 0));
  await newest("dial", (img) => [...img.data].every((v) => v < 40));
  await Bun.sleep(300);
  expect(h.logs.filter((l) => l.includes("crashed"))).toEqual([]);
});

// --- Baton ---

/** The Keys whose slot shows the dot: the colour at its centre. */
const dotsOf = (img: Img, keys: number[]) => keys.filter((i) => green(at(img, i, 36, 36)));

test("Baton: two Placements hand the dot across and back, never two dots at once; a faint bar marks each edge the dot can cross", async () => {
  const c = await start();
  const settings = { colour: "#00ff00", speed: 10 };
  // Every picture from the start, in order: where the dot is in each, until it has crossed both ways (a round trip, 0 to 3 and
  // back, is six steps of 100 ms, after the second the first Baton waits before making the dot).
  const held: number[] = [], most: number[] = [];
  let next = h.fake.images("panel").length, last: Img | undefined;
  const moves = () => held.slice(1).map((k, i) => `${held[i]}>${k}`);
  await place(c, "baton", ["key:0", "key:1"], settings);
  await place(c, "baton", ["key:2", "key:3"], settings);
  const end = performance.now() + 5000;
  while (!(moves().includes("1>2") && moves().includes("2>1")) && performance.now() < end) {
    const all = h.fake.images("panel");
    for (; next < all.length; next++) {
      last = await decodeRgb(all[next]);
      const d = dotsOf(last, [0, 1, 2, 3]);
      most.push(d.length);
      if (d.length === 1 && d[0] !== held.at(-1)) held.push(d[0]);
    }
    await Bun.sleep(5);
  }
  expect(Math.max(...most), `dots per picture ${most.join("")}; held ${held.join(" ")}`).toBe(1); // never two dots at once
  expect(moves(), held.join(" ")).toContain("1>2"); // handed from the first Placement to the second
  expect(moves(), held.join(" ")).toContain("2>1"); // and back
  expect(moves().every((m) => ["0>1", "1>0", "1>2", "2>1", "2>3", "3>2"].includes(m)), held.join(" ")).toBe(true); // one Key at a time
  // The bars: on Key 1's right and Key 2's left, where the two meet; none on the outer edges, where the dot turns back.
  last = await decodeRgb(h.fake.images("panel").at(-1)!);
  expect(at(last, 1, 70, 36)[1]).toBeGreaterThan(60);
  expect(at(last, 2, 1, 36)[1]).toBeGreaterThan(60);
  expect(at(last, 0, 1, 36)[1]).toBeLessThan(40);
  expect(at(last, 3, 70, 36)[1]).toBeLessThan(40);
});

test("Baton: removing the Placement that holds the dot leaves one dot, not none or two; a Baton placed later makes none of its own", async () => {
  const c = await start();
  const settings = { colour: "#00ff00", speed: 2 };
  const first = await place(c, "baton", ["key:0", "key:1"], settings);
  const second = await place(c, "baton", ["key:2", "key:3"], settings);
  const img = await newest("panel", (img) => dotsOf(img, [0, 1, 2, 3]).length === 1, 3000);
  const [holder, other] = dotsOf(img, [0, 1, 2, 3])[0] < 2 ? [first, second] : [second, first];
  const [holderKeys, otherKeys] = holder === first ? [[0, 1], [2, 3]] : [[2, 3], [0, 1]];
  const recording = record();
  await remove(c, holder);
  // Within a second or so of the last beat of the one removed, the other makes a dot of its own.
  await newest("panel", (img) => dotsOf(img, otherKeys).length === 1 && dotsOf(img, holderKeys).length === 0, 3000);
  await place(c, "baton", ["key:4"], settings);
  await Bun.sleep(1500); // past the time a new Baton waits before making a dot
  const pictures = await recording.stop();
  const where = pictures.map((img) => dotsOf(img, [0, 1, 2, 3, 4]).join("+") || "-").join(" ");
  for (const img of pictures) expect(dotsOf(img, [0, 1, 2, 3, 4]).length, `removed ${holderKeys}; dots: ${where}`).toBeLessThanOrEqual(1);
  for (const img of pictures) expect(dotsOf(img, holderKeys).length).toBe(0);
  await newest("panel", (img) => dotsOf(img, [0, 1, 2, 3, 4]).length === 1, 1000); // and still one
  expect(h.logs.filter((l) => l.includes("crashed"))).toEqual([]);
});

test("Baton: removed, its Keys show the hand-set look and nothing more is drawn", async () => {
  const c = await start();
  const one = await place(c, "baton", ["key:5", "key:6"], { colour: "#00ff00", speed: 20 });
  const two = await place(c, "baton", ["key:7"], { colour: "#00ff00", speed: 20 });
  await newest("panel", (img) => dotsOf(img, [5, 6, 7]).length === 1, 3000);
  await remove(c, one);
  await remove(c, two);
  await newest("panel", (img) => [5, 6, 7].every((k) => count(img, k, (rgb) => !dark(rgb)) === 0));
  const n = await settled();
  await Bun.sleep(300);
  expect(h.fake.images("panel").length).toBe(n);
});

// --- Command ---

/** A configuration folder whose commands/ holds these scripts, each executable. */
async function configWith(scripts: Record<string, string> = {}): Promise<string> {
  const dir = await tempDir();
  await mkdir(join(dir, "commands"));
  for (const [name, text] of Object.entries(scripts)) await executable(join(dir, "commands", name), text);
  return dir;
}

async function executable(path: string, text: string): Promise<void> {
  await writeFile(path, text);
  await chmod(path, 0o755);
}

/** The ring round a Command Key, 3 px in from its slot's left edge. */
const ring = (img: Img, index: number) => at(img, index, 3, 36);
const amber = ([r, g, b]: RGB) => r > 170 && g > 110 && g < 210 && b < 90;
/** The Key at rest: its label, and no ring. */
const ready = (img: Img, index: number) => dark(ring(img, index)) && count(img, index, white) > 20;
const lines = async (path: string) => (await readFile(path, "utf8").catch(() => "")).split("\n").filter(Boolean).length;

/** How many running processes have `name` in their command line. */
async function processesNamed(name: string): Promise<number> {
  const p = Bun.spawn(["pgrep", "-f", name], { stdout: "pipe", stderr: "ignore" });
  const out = await new Response(p.stdout).text();
  await p.exited;
  return out.split("\n").filter(Boolean).length;
}

/** Polls `cond` every 10 ms until it holds; throws on timeout. */
async function untilAsync(cond: () => Promise<boolean>, ms: number, what: string): Promise<void> {
  const end = performance.now() + ms;
  while (!(await cond())) {
    if (performance.now() > end) throw new Error(`not within ${ms} ms: ${what}`);
    await Bun.sleep(10);
  }
}

test("Command shows its label; each press runs its program once and shows a green tick, then the label again; a program that exits 1 shows a red cross", async () => {
  const runs = join(await tempDir(), "runs");
  const config = await configWith({ mark: `#!/bin/sh\necho run >> '${runs}'\n`, fail: "#!/bin/sh\nexit 1\n" });
  const c = await start(config);
  const p = await place(c, "command", ["key:7"], { command: "mark", label: "Go" });
  const q = await place(c, "command", ["key:8"], { command: "fail" });
  await newest("panel", (img) => ready(img, 7) && ready(img, 8)); // "fail" is its own label
  press(7);
  await untilAsync(async () => (await lines(runs)) === 1, 2000, "one run");
  await newest("panel", (img) => green(ring(img, 7)));
  await newest("panel", (img) => ready(img, 7), 2500); // the mark goes after a moment
  press(7);
  await untilAsync(async () => (await lines(runs)) === 2, 2000, "a second run");
  press(7);
  await untilAsync(async () => (await lines(runs)) === 3, 2000, "a third run");
  press(8);
  await newest("panel", (img) => red(ring(img, 8)));
  await Bun.sleep(100);
  expect(await lines(runs)).toBe(3);
  expect([...linesOf(c, p), ...linesOf(c, q)]).toEqual([]);
});

test("Command lets presses go while its program runs: three quick presses run a slow program once, with an amber ring meanwhile", async () => {
  const runs = join(await tempDir(), "runs");
  const config = await configWith({ slow: `#!/bin/sh\necho run >> '${runs}'\nsleep 0.5\n` });
  const c = await start(config);
  await place(c, "command", ["key:7"], { command: "slow", label: "Slow" });
  await newest("panel", (img) => ready(img, 7));
  press(7);
  await newest("panel", (img) => amber(ring(img, 7)));
  press(7); press(7);
  await newest("panel", (img) => green(ring(img, 7)), 2000);
  expect(await lines(runs)).toBe(1);
  expect(c.inbox.filter((m: any) => m.type === "applet-log")).toEqual([]);
});

test("Command kills a program still running at its limit, with its child, says so once and shows red; a removal kills a running one", async () => {
  const name = `hang-${process.pid}-${Date.now()}`;
  // Never ends, nor does the child of its own it starts, which carries this file's name too.
  const config = await configWith({ [name]: `#!/bin/sh\nif [ "$1" = child ]; then while :; do sleep 1; done; fi\n"$0" child\n` });
  const c = await start(config);
  const p = await place(c, "command", ["key:7"], { command: name, label: "Hang", limit: 1 });
  await newest("panel", (img) => ready(img, 7));
  const pressed = performance.now();
  press(7);
  await untilAsync(async () => (await processesNamed(name)) >= 2, 2000, "the program and its child running");
  const line = await c.next((m) => m.type === "applet-log" && m.placement === p.placement, 3000);
  expect(line.line).toBe(`command "${name}" did not end within 1 s: killed`);
  expect(performance.now() - pressed).toBeGreaterThan(900);
  await untilAsync(async () => (await processesNamed(name)) === 0, 300, "no process of that name left");
  await newest("panel", (img) => red(ring(img, 7)));

  const q = await place(c, "command", ["key:9"], { command: name, label: "Hang", limit: 30 });
  await newest("panel", (img) => ready(img, 9));
  press(9);
  await untilAsync(async () => (await processesNamed(name)) >= 2, 2000, "the program and its child running");
  await remove(c, q);
  await untilAsync(async () => (await processesNamed(name)) === 0, 500, "no process of that name left after the removal");
  await newest("panel", (img) => count(img, 9, (rgb) => !dark(rgb)) === 0);
  expect(linesOf(c, q)).toEqual([]);
});

test("no setting makes Command run a program outside commands/: a path, .., an empty name are refused; an unknown name and a file that is not executable run nothing and show red", async () => {
  const config = await configWith();
  const ran = join(config, "ran");
  await executable(join(config, "escape"), `#!/bin/sh\ntouch '${ran}'\n`);
  await writeFile(join(config, "commands", "plain"), `#!/bin/sh\ntouch '${ran}'\n`); // not executable
  const c = await start(config);
  const byName = (command: string) => `command ${JSON.stringify(command)} refused: a command is named by a file in commands/, in letters, digits, ".", "_" and "-" only`;
  const tries: [number, string, string][] = [
    [0, "/bin/true", byName("/bin/true")], [1, "../escape", byName("../escape")], [2, join(config, "escape"), byName(join(config, "escape"))],
    [3, "..", byName("..")], [4, "escape\n", byName("escape\n")], [5, "", `no command is named: name an executable file in ${join(config, "commands")}`],
    // `timeout` is handed the file's whole path, so a name beginning with - is a file looked for in commands/, never an option.
    [6, "--version", `command "--version": there is no executable file ${join(config, "commands", "--version")}`],
    [10, "nope", `command "nope": there is no executable file ${join(config, "commands", "nope")}`],
    [11, "plain", `command "plain": there is no executable file ${join(config, "commands", "plain")}`],
  ];
  const placed = await Promise.all(tries.map(([key, command]) => place(c, "command", [`key:${key}`], { command })));
  await Bun.sleep(200);
  for (const [key] of tries) press(key);
  await newest("panel", (img) => [6, 10, 11].every((k) => red(ring(img, k)))); // pressed, and nothing to run
  await Bun.sleep(200);
  for (const [i, [key, , line]] of tries.entries()) {
    expect(linesOf(c, placed[i])).toEqual([line]);
    expect(placed[i].state).toBe("running");
    if (key < 6) expect(count(await decodeRgb(h.fake.images("panel").at(-1)!), key, (rgb) => !dark(rgb))).toBe(0); // refused: it shows nothing
  }
  expect(existsSync(ran)).toBe(false);
  // Without a configuration folder there is nothing to run at all.
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  const d = await start();
  const none = await place(d, "command", ["key:0"], { command: "mark" });
  await Bun.sleep(200);
  expect(linesOf(d, none)).toEqual([`command "mark" cannot be found: the Service has no configuration folder`]);
});

test("Command asks a running program to end before it kills it: one that tidies up on SIGTERM gets to, and one that ignores it is killed all the same", async () => {
  const stamp = `${process.pid}-${Date.now()}`, tidy = `tidy-${stamp}`, deaf = `deaf-${stamp}`;
  const tidied = join(await tempDir(), "tidied");
  const config = await configWith({
    [tidy]: `#!/bin/sh\ntrap 'echo tidied > "${tidied}"; exit 0' TERM\nwhile :; do sleep 0.05; done\n`,
    [deaf]: `#!/bin/sh\ntrap '' TERM\nwhile :; do sleep 0.05; done\n`,
  });
  const c = await start(config);
  const p = await place(c, "command", ["key:7"], { command: tidy, label: "Tidy", limit: 30 });
  const q = await place(c, "command", ["key:8"], { command: deaf, label: "Deaf", limit: 30 });
  await newest("panel", (img) => ready(img, 7) && ready(img, 8));
  press(7);
  press(8);
  await untilAsync(async () => (await processesNamed(tidy)) >= 1 && (await processesNamed(deaf)) >= 1, 2000, "both programs running");
  await remove(c, p);
  await untilAsync(async () => (await lines(tidied)) === 1, 1000, "the program tidied up on SIGTERM");
  await untilAsync(async () => (await processesNamed(tidy)) === 0, 1000, "the tidy program gone");
  await remove(c, q);
  await untilAsync(async () => (await processesNamed(deaf)) === 0, 1000, "the program that ignores SIGTERM killed");
});
