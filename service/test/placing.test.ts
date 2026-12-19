// Placing over the WebSocket: a Client places, changes, restarts and removes Applets, and the fake MasterHub shows them. The
// Applets are the fixtures (`solid`, `count`, `flood`), plus a few written into temporary folders outside the repo.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyWindow, surfaceRect } from "../src/places";
import { boot, FIXTURE_APPLETS, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0], GREEN: RGB = [0, 255, 0], BLUE: RGB = [0, 0, 255], YELLOW: RGB = [255, 255, 0], BLACK: RGB = [0, 0, 0];
const centre = (index: number): [number, number] => { const w = keyWindow(index); return [w.x + Math.floor(w.width / 2), w.y + Math.floor(w.height / 2)]; };
/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;

// Applets of Travis's own, outside the repo: one whose definition takes a while to read, and one that throws on a press.
let slow: string, own: string;
beforeAll(() => {
  slow = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  writeFileSync(join(slow, "slow.ts"), `import { defineApplet } from "masterhub";
await Bun.sleep(300);
export default defineApplet({ name: "Slow", places: { keys: { min: 1, max: 1 } }, start() {} });
`);
  own = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  writeFileSync(join(own, "throws.ts"), `import { defineApplet, draw } from "masterhub";
export default defineApplet({
  name: "Throws", places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    ctx.keys[0].show(draw.solid("#0000ff", 72, 72));
    ctx.keys[0].on("down", () => { throw new Error("it broke"); });
  },
});
`);
});
afterAll(() => { for (const d of [slow, own]) rmSync(d, { recursive: true, force: true }); });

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

/** The colour at a point of a picture the fake received. */
const at = async (jpeg: Uint8Array, x: number, y: number) => pixel(await decodeRgb(jpeg), x, y);

/** Until the newest picture the fake Key module (or Dial) received shows `rgb` at that point; returns that picture. */
async function shows(target: "panel" | "dial", [x, y]: [number, number], rgb: RGB, ms = 2000): Promise<Uint8Array> {
  const end = performance.now() + ms;
  let seen: Uint8Array | undefined;
  for (;;) {
    const last = h.fake.images(target).at(-1);
    if (last && last !== seen) {
      seen = last;
      if (near(await at(last, x, y), rgb)) return last;
    }
    if (performance.now() > end) throw new Error(`the ${target} does not show ${rgb} at ${x},${y} within ${ms} ms`);
    await Bun.sleep(5);
  }
}
const keyShows = (index: number, rgb: RGB, ms?: number) => shows("panel", centre(index), rgb, ms);

/** Until that Placement logs that line. */
const said = (c: TestClient, placement: string, line: string, ms = 2000) =>
  c.next((m) => m.type === "applet-log" && m.placement === placement && m.line === line, ms);
/** What reaches the Client in `ms`, but the lines Applets log (solid says `started` whenever it starts). */
const quietFor = async (c: TestClient, ms: number) => (await c.collect(ms)).filter((m) => m.type !== "applet-log");

test("hello lists the Applets: solid with what it says of itself", async () => {
  h = await boot();
  const c = await h.client();
  expect(c.hello.applets.map((a) => a.applet)).toEqual(["count", "crash", "echo", "flood", "solid", "stuck"]);
  expect(c.hello.applets.find((a) => a.applet === "solid")).toMatchObject({
    name: "Solid", builtin: true, places: { keys: { min: 0, max: 15, shape: "any" }, dial: "optional", base: "optional" },
    settings: { colour: { type: "colour", label: "Colour", default: "#ff0000" } },
  });
  expect(c.hello.placements).toEqual([]);
  expect(h.logs).toContain("applets listed: count, crash, echo, flood, solid, stuck");
});

test("solid placed on key:7 is echoed running to every Client, id only to the writer, and shows red in Key 7's window only", async () => {
  h = await boot();
  await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "place", applet: "solid", places: ["key:7"], id: "p1" });
  const mine = await a.next((m) => m.type === "placement");
  const theirs = await b.next((m) => m.type === "placement");
  const info = { type: "placement", placement: expect.stringMatching(/^[0-9a-f]{8}$/), applet: "solid", places: ["key:7"], settings: {}, pinned: false, state: "running", error: null };
  expect(mine).toEqual({ ...info, id: "p1" });
  expect(theirs).toEqual(info);
  expect(theirs.placement).toBe(mine.placement);
  const picture = await keyShows(7, RED);
  expect(near(await at(picture, ...centre(8)), BLACK)).toBe(true);
  expect(near(await at(picture, ...centre(6)), BLACK)).toBe(true);
});

test("a hand-set Key 7 image written while solid shows there changes /image/key/7 and not the device; after remove the device shows it", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"]);
  await keyShows(7, RED);
  await h.quiet();
  const pictures = h.fake.images("panel").length;
  c.image({ type: "image", module: "key", index: 7, id: "i1" }, await solidPng(72, 72, BLUE));
  const echo = await c.next((m) => m.type === "image");
  expect(echo.url).toStartWith("/image/key/7?r=");
  const handSet = await decodeRgb(new Uint8Array(await (await h.http(echo.url)).arrayBuffer()));
  expect(near(pixel(handSet, 36, 36), BLUE)).toBe(true);
  await until(() => h.fake.images("panel").length > pictures); // composed again, with the image beneath
  expect(near(await at(h.fake.images("panel").at(-1)!, ...centre(7)), RED)).toBe(true);

  expect(await change(c, p.placement, { remove: true })).toEqual({ type: "placement", placement: p.placement, removed: true, id: expect.any(String) });
  await keyShows(7, BLUE);
});

test("solid on the Base: `shown` with its red Light, the Base turns red; after remove `shown` with null, and it is white again", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["base"]);
  const told = await c.next((m) => m.type === "shown" && m.place === "base");
  expect(told).toEqual({ type: "shown", place: "base", light: { colour: "#ff0000", brightness: 10, effect: "static" } });
  await until(() => h.fake.lights("base")[0].colour === "#ff0000");
  await change(c, p.placement, { remove: true });
  expect(await c.next((m) => m.type === "shown" && m.place === "base")).toEqual({ type: "shown", place: "base", light: null });
  await until(() => h.fake.lights("base")[0].colour === "#ffffff");
});

test("a held Place is refused, to the writer only, naming its holder", async () => {
  h = await boot();
  await h.joined(); // no `module` message can land in the quiet window below
  const [a, b] = [await h.client(), await h.client()];
  const p = await place(a, "solid", ["key:7"]);
  await b.next((m) => m.type === "placement");
  await b.next((m) => m.type === "history"); // placing is an undo step
  a.send({ type: "place", applet: "count", places: ["key:6", "key:7"], id: "w2" });
  const err = await a.next((m) => m.type === "error");
  expect(err).toEqual({ type: "error", code: "bad-value", message: `key:7 is held by solid (${p.placement})`, id: "w2" });
  expect(await quietFor(b, 50)).toEqual([]);
  expect((await h.client()).hello.placements.map((x) => x.placement)).toEqual([p.placement]);
});

for (const [why, write, message] of [
  ["a Place there is not", { applet: "solid", places: ["key:99"] }, "key:99 is not a Place"],
  ["an unknown Applet", { applet: "nothing", places: ["key:1"] }, "there is no Applet nothing"],
  ["a setting of the wrong type", { applet: "solid", places: ["key:1"], settings: { colour: 5 } }, "setting colour must be a colour, #rrggbb"],
  ["an unknown setting", { applet: "solid", places: ["key:1"], settings: { shade: "#ff0000" } }, "there is no setting shade"],
  ["Places that do not fit the Applet", { applet: "count", places: ["base"] }, "count cannot go on base: it takes 1 to 15 Keys, got 0"],
  ["no Places", { applet: "solid", places: [] }, "places must be a list of Places, such as [\"key:3\"]"],
  ["a Place twice", { applet: "solid", places: ["key:1", "key:1"] }, "key:1 is listed twice"],
] as const) {
  test(`place with ${why}: bad-value to the writer only, and nothing is echoed or shown`, async () => {
    h = await boot();
    await h.joined();
    const [a, b] = [await h.client(), await h.client()];
    await h.quiet();
    const sent = h.fake.received("key").length;
    a.send({ type: "place", ...write, id: "e1" });
    expect(await a.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message, id: "e1" });
    expect(await b.collect(80)).toEqual([]);
    expect(h.fake.received("key").length).toBe(sent);
    expect((await h.client()).hello.placements).toEqual([]);
  });
}

test("placement changes that are refused: an unknown Placement, two changes at once, Places taken or that do not fit", async () => {
  h = await boot();
  await h.joined(); // as above
  const [a, b] = [await h.client(), await h.client()];
  const s = await place(a, "solid", ["key:7"]);
  const n = await place(a, "count", ["key:1"]);
  await said(b, s.placement, "started");
  await b.collect(30);
  const refused = async (placement: string, what: object, message: string) => {
    expect(await change(a, placement, what)).toEqual({ type: "error", code: "bad-value", message, id: expect.any(String) });
  };
  await refused("nope", { remove: true }, "there is no Placement nope");
  await refused(s.placement, { remove: true, restart: true }, "a placement message takes exactly one of settings, places, pinned, restart or remove");
  await refused(s.placement, {}, "a placement message takes exactly one of settings, places, pinned, restart or remove");
  await refused(s.placement, { restart: false }, "restart must be true");
  await refused(s.placement, { remove: true, history: true }, "history is false or left out");
  await refused(s.placement, { settings: {}, history: "no" }, "history is false or left out");
  a.send({ type: "place", applet: "solid", places: ["key:9"], history: null, id: "h" });
  expect(await a.next((m) => m.id === "h")).toEqual({ type: "error", code: "bad-value", message: "history is false or left out", id: "h" });
  await refused(s.placement, { places: ["key:1"] }, `key:1 is held by count (${n.placement})`);
  await refused(n.placement, { places: ["dial"] }, "count cannot go on dial: it takes 1 to 15 Keys, got 0");
  await refused(n.placement, { settings: { colour: "#ff0000" } }, "there is no setting colour");
  expect(await quietFor(b, 50)).toEqual([]);
});

test("a Key 7 press reaches the Client and turns the window green within 50 ms of the report", async () => {
  h = await boot({ timings: { frameMs: 33 } });
  await h.joined();
  const c = await h.client();
  await place(c, "solid", ["key:7"], { pressed: "#00ff00" });
  await keyShows(7, RED);
  await h.quiet();
  const pictures = h.fake.images("panel").length, reports = h.fake.received("key").length;
  const t0 = performance.now();
  h.fake.input("key", keysDown(7));
  expect(await c.next((m) => m.type === "key")).toEqual({ type: "key", module: "key", index: 7, down: true });
  await keyShows(7, GREEN);
  expect(near(await at(h.fake.images("panel")[pictures], ...centre(7)), GREEN)).toBe(true); // the first picture after the press
  const done = h.fake.received("key").slice(reports).find((r) => r.type === "output" && r.bytes[7] === 1)!; // its last chunk
  expect(done.at - t0).toBeLessThan(50);
});

test("new settings restart it: the device shows the new colour", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"]);
  await said(c, p.placement, "started");
  await keyShows(7, RED);
  const echo = await change(c, p.placement, { settings: { colour: "#0000ff" } });
  expect(echo).toMatchObject({ type: "placement", placement: p.placement, settings: { colour: "#0000ff" }, state: "running", error: null });
  await keyShows(7, BLUE);
  await said(c, p.placement, "started"); // a new Worker
});

test("new places move it", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"]);
  await keyShows(7, RED);
  expect(await change(c, p.placement, { places: ["key:8"] })).toMatchObject({ placement: p.placement, places: ["key:8"], state: "running" });
  const picture = await keyShows(8, RED);
  expect(near(await at(picture, ...centre(7)), BLACK)).toBe(true);
  c.send({ type: "place", applet: "count", places: ["key:7"], id: "w9" }); // key:7 is free again
  expect((await c.next((m) => m.id === "w9")).type).toBe("placement");
});

test("placed while the Key module is away, solid shows at its join, before `module present: true`", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && !m.present);
  const p = await place(c, "solid", ["key:3"]);
  await said(c, p.placement, "started"); // it has shown its picture
  const id = h.fake.plug("key");
  const present = await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  const first = h.fake.images("panel")[0];
  expect(near(await at(first, ...centre(3)), RED)).toBe(true);
  const done = h.fake.received(id).find((r) => r.type === "output" && r.bytes[7] === 1)!; // the last chunk of the first picture
  expect(done.at).toBeLessThan(c.when(present));
});

test("Review Focus 3: new settings while its Key is held down: the new Worker is told the Key is down, and hears the release", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"], { pressed: "#00ff00" });
  await keyShows(7, RED);
  h.fake.input("key", keysDown(7));
  await keyShows(7, GREEN);
  await change(c, p.placement, { settings: { colour: "#0000ff", pressed: "#ffff00" } });
  await keyShows(7, YELLOW);
  h.fake.input("key", keysDown());
  await keyShows(7, BLUE);
});

test("Review Focus 3: count restarted while its Key is held down counts the next press once", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "count", ["key:1"]);
  h.fake.input("key", keysDown(1));
  await said(c, p.placement, "count 1");
  expect(await change(c, p.placement, { restart: true })).toMatchObject({ placement: p.placement, state: "running", error: null });
  await said(c, p.placement, "stopped"); // the old Worker
  h.fake.input("key", keysDown());
  h.fake.input("key", keysDown(1));
  await said(c, p.placement, "count 1");
  const after = await c.collect(100);
  expect(after.filter((m) => m.type === "applet-log" && m.line.startsWith("count"))).toEqual([]);
});

test("the Key module unplugged and plugged back: count hears present false, then true", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "count", ["key:1"]);
  h.fake.unplug("key");
  h.fake.plug("key");
  await said(c, p.placement, "present key true");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  await c.collect(30);
  expect(h.logs.filter((l) => l.includes("present key"))).toEqual([`applet ${p.placement} (count): present key false`, `applet ${p.placement} (count): present key true`]);
});

test("flood on the five Fader Lights at the real Lighting interval never goes past the rate", async () => {
  h = await boot({ timings: { lightIntervalMs: 110 } });
  await h.joined();
  const c = await h.client();
  await h.quiet(150);
  const before = h.fake.received("fader").length;
  const p = await place(c, "flood", ["fader:0", "fader:1", "fader:2", "fader:3", "fader:4"]);
  await Bun.sleep(300);
  await change(c, p.placement, { remove: true });
  expect(h.fake.received("fader").length - before).toBeGreaterThanOrEqual(2); // it did flood; the fake referees the rate
  await until(() => h.fake.lights("fader").every((l) => l.colour === "#ffffff")); // the hand-set Lights again
});

test("a second Client's hello has the Placement and what shows on the Base", async () => {
  h = await boot();
  await h.joined();
  const a = await h.client();
  const p = await place(a, "solid", ["base"]);
  await a.next((m) => m.type === "shown" && m.place === "base");
  const { hello } = await h.client();
  expect(hello.placements).toEqual([{ placement: p.placement, applet: "solid", places: ["base"], settings: {}, pinned: false, state: "running", error: null }]);
  expect(hello.shown.lights).toEqual([{ place: "base", light: { colour: "#ff0000", brightness: 10, effect: "static" } }]);
  expect(hello.modules.base.light.colour).toBe("#ffffff"); // the hand-set look is unchanged
});

test("solid as a Surface over Keys 6 and 7: each window shows its own half of the picture, the gap between them nothing", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  // One picture across the Surface, red on the left half and blue on the right. Shown per Key instead, both Keys would be red.
  await place(c, "solid", ["key:6", "key:7"], { mode: "surface", right: "#0000ff" });
  const w6 = keyWindow(6), w7 = keyWindow(7), s = surfaceRect([6, 7]);
  const split = s.x + Math.ceil(s.width / 2); // the picture's first blue column, on the Screen
  expect(split).toBeGreaterThan(w6.x + w6.width); // it falls in the gap, so each window lies in one half
  expect(split).toBeLessThanOrEqual(w7.x);
  const picture = await keyShows(7, BLUE);
  const y = centre(6)[1], gap = Math.floor((w6.x + w6.width + w7.x) / 2);
  for (const x of [w6.x + 2, centre(6)[0], w6.x + w6.width - 3]) expect(near(await at(picture, x, y), RED)).toBe(true);
  for (const x of [w7.x + 2, centre(7)[0], w7.x + w7.width - 3]) expect(near(await at(picture, x, y), BLUE)).toBe(true);
  expect(near(await at(picture, gap, y), BLACK)).toBe(true); // between the windows of Keys 6 and 7: in the Surface, shown nowhere
  expect(near(await at(picture, ...centre(8)), BLACK)).toBe(true);
  expect(near(await at(picture, ...centre(5)), BLACK)).toBe(true);
});

test("solid on the Dial shows red on the Dial Screen; removed, black again", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["dial"]);
  await shows("dial", [120, 120], RED);
  await shows("dial", [0, 239], RED);
  await change(c, p.placement, { remove: true });
  await shows("dial", [120, 120], BLACK);
});

test("a Dial picture of the wrong size is dropped with one applet-log line, and the Dial stays black", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  await h.quiet();
  const pictures = h.fake.images("dial").length;
  const p = await place(c, "flood", ["dial"], { bad: true });
  const line = await c.next((m) => m.type === "applet-log" && m.placement === p.placement);
  expect(line.line).toBe("dropped a picture for the Dial: a picture of 72x72, 20736 bytes, is not 240x240 RGB or RGBA (further messages with this fault are dropped without a word)");
  expect((await c.collect(100)).filter((m) => m.type === "applet-log")).toEqual([]); // flood sends one every millisecond
  expect(h.fake.images("dial").length).toBe(pictures); // nothing new was composed for the Dial
  expect((await h.client()).hello.placements[0]).toMatchObject({ placement: p.placement, state: "running" });
});

test("a Placement whose Worker crashes is echoed running with the error, is cleared, and runs again; a restart clears the error", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own }, timings: { appletBackoffMs: 300, appletBackoffMaxMs: 300 } });
  await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const p = await place(a, "throws", ["key:2"]);
  await keyShows(2, BLUE);
  h.fake.input("key", keysDown(2));
  const crashed = { type: "placement", placement: p.placement, applet: "throws", places: ["key:2"], settings: {}, pinned: false, state: "running", error: "it broke" };
  expect(await a.next((m) => m.type === "placement" && m.error !== null)).toEqual(crashed); // told by the host: no id
  expect(await b.next((m) => m.type === "placement" && m.error !== null)).toEqual(crashed);
  await keyShows(2, BLACK);
  await keyShows(2, BLUE); // restarted after appletBackoffMs
  expect(await change(a, p.placement, { restart: true })).toMatchObject({ placement: p.placement, state: "running", error: null });
  await keyShows(2, BLUE);
});

test("a place sent before the Applets are listed waits for the list, and is not refused", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own: slow }, listed: false, timings: { appletStuckMs: 2000 } }); // slow takes 300 ms to read
  const c = await h.client();
  expect(c.hello.applets).toEqual([]); // the hello waits for nothing
  c.send({ type: "place", applet: "solid", places: ["key:7"], id: "early" });
  const list = await c.next((m) => m.type === "applets" || m.type === "placement" || m.type === "error", 3000);
  expect(list.type).toBe("applets");
  expect(list.applets.map((a: any) => a.applet)).toEqual(["count", "crash", "echo", "flood", "slow", "solid", "stuck"]);
  expect(await c.next((m) => m.type === "placement" || m.type === "error")).toMatchObject({ type: "placement", applet: "solid", state: "running", id: "early" });
  expect(h.logs).toContain("applets listed: count, crash, echo, flood, slow, solid, stuck");
});
