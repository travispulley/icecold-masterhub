// The nudge: how far one Key's hand-set Key image is moved from its Key slot. Written and echoed as `nudge`, told in `hello`
// with each Key's window, an undo step, and read by nothing but the laying of the hand-set image.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, FIXTURE_APPLETS, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0], BLUE: RGB = [0, 0, 255], BLACK: RGB = [0, 0, 0];
const counts = (undo: number, redo: number) => ({ type: "history" as const, undo, redo });
const isNudge = (m: any) => m.type === "nudge";

// An Applet of a person's own, outside the repo, that shows an RGB (three bytes a pixel) picture on its one Key: the fixture
// `solid` shows RGBA ones with every pixel opaque, as the kit makes them. Both are opaque, and cover the Key's window.
let own: string;
beforeAll(() => {
  own = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  writeFileSync(join(own, "rgb.ts"), `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Rgb", places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    const data = new Uint8Array(72 * 72 * 3);
    for (let i = 0; i < 72 * 72; i++) data[i * 3 + 2] = 255;
    ctx.keys[0].show({ data, width: 72, height: 72 });
  },
});
`);
});
afterAll(() => rmSync(own, { recursive: true, force: true }));

/** Until `/shown/key` has each of these colours at its pixel, to within 24 a channel; the last picture read is in the failure. */
async function shows(...want: [number, number, RGB][]): Promise<void> {
  const end = performance.now() + 3000;
  let got: RGB[] = [];
  for (;;) {
    const res = await h.http("/shown/key");
    if (res.status === 200) {
      const img = await decodeRgb(new Uint8Array(await res.arrayBuffer()));
      got = want.map(([x, y]) => pixel(img, x, y));
      if (want.every(([, , rgb], i) => near(got[i], rgb, 24))) return;
    }
    if (performance.now() > end) throw new Error(`/shown/key: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    await Bun.sleep(10);
  }
}

/** Sends a nudge and returns the writer's echo. */
async function nudge(c: TestClient, index: number, x: number, y: number, more: object = {}): Promise<any> {
  c.send({ type: "nudge", module: "key", index, x, y, ...more });
  return c.next(isNudge);
}

const nudgeOf = async (index: number) => (await h.client()).hello.modules.key.keys[index].nudge;

test("hello says each Key's window and nudge, and the canvas's size", async () => {
  h = await boot(); await h.joined();
  const { hello } = await h.client();
  expect(hello.modules.key.keys[7]).toEqual({ down: false, image: null, window: { x: 200, y: 97, width: 80, height: 78 }, nudge: { x: 0, y: 0 } });
  expect(hello.modules.key.keys[14].window).toEqual({ x: 399, y: 196, width: 81, height: 76 });
  expect(hello.modules.key.keys).toHaveLength(15);
  expect(hello.modules.key.screen).toEqual({ brightness: 40, void: "black", panel: null, width: 480, height: 272, probe: null });
  expect(hello.modules.dial.screen).toEqual({ brightness: 40, image: null }); // the Dial's is as it was
});

test("a nudge is echoed to every Client, the id on the writer's copy only; hello holds it; a `shown` follows", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "nudge", module: "key", index: 7, x: 2, y: -1, id: "c20" });
  expect(await a.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 2, y: -1, id: "c20" });
  expect(await b.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 2, y: -1 });
  expect(await a.next()).toMatchObject(counts(1, 0));
  expect(await a.next((m) => m.type === "shown" && m.module === "key")).toEqual({ type: "shown", module: "key", r: expect.any(Number) });
  const { hello } = await h.client();
  expect(hello.modules.key.keys[7].nudge).toEqual({ x: 2, y: -1 });
  expect(hello.modules.key.keys.filter((k) => k.nudge.x !== 0 || k.nudge.y !== 0)).toHaveLength(1);
});

test("a nudge of 5, 5 moves the hand-set Key image 5 px each way, with black where it was; 0, 0 puts it back", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image");
  await shows([206, 104, RED], [272, 170, RED]);
  await nudge(c, 7, 5, 5);
  await shows([212, 110, RED], [276, 170, RED], [204, 102, BLACK]);
  await nudge(c, 7, 0, 0);
  await shows([206, 104, RED], [277, 171, BLACK]);
});

for (const [why, write, message] of [
  ["the Dial", { module: "dial" }, "module must be the name of a Key module"],
  ["a Fader module", { module: "fader" }, "module must be the name of a Key module"],
  ["no module", { module: undefined }, "module must be the name of a Key module"],
  ["a Key module there is not", { module: "key5" }, "there is no Module key5"],
  ["Key 15", { index: 15 }, "there is no Key 15"],
  ["Key -1", { index: -1 }, "there is no Key -1"],
  ["x of 6", { x: 6 }, "a nudge is whole pixels from -5 to 5 each way"],
  ["y of -6", { y: -6 }, "a nudge is whole pixels from -5 to 5 each way"],
  ["x of 1.5", { x: 1.5 }, "a nudge is whole pixels from -5 to 5 each way"],
  ["x as text", { x: "2" }, "a nudge is whole pixels from -5 to 5 each way"],
  ["no y", { y: undefined }, "a nudge is whole pixels from -5 to 5 each way"],
  ["a gesture that is not text", { gesture: 4 }, "gesture must be a string of at most 64 characters"],
] as [string, object, string][]) {
  test(`a nudge with ${why}: bad-value to the writer only, and nothing changes`, async () => {
    h = await boot(); await h.joined();
    const [a, b] = [await h.client(), await h.client()];
    a.send({ type: "nudge", module: "key", index: 7, x: 1, y: 1, ...write, id: "e1" });
    expect(await a.next()).toEqual({ type: "error", code: "bad-value", message, id: "e1" });
    expect(await a.collect(30)).toEqual([]);
    expect(await b.collect(10)).toEqual([]);
    const { hello } = await h.client();
    expect(hello.modules.key.keys.every((k) => k.nudge.x === 0 && k.nudge.y === 0)).toBe(true);
    expect(hello.history).toMatchObject({ undo: 0, redo: 0 });
  });
}

test("the errors of a nudge are checked in order: the module, then the Key, then the nudge", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "nudge", module: "dial", index: 15, x: 6, y: 0 });
  expect((await c.next()).message).toBe("module must be the name of a Key module");
  c.send({ type: "nudge", module: "key", index: 15, x: 6, y: 0 });
  expect((await c.next()).message).toBe("there is no Key 15");
  c.send({ type: "nudge", module: "key", index: 1.5, x: 6, y: 0 });
  expect((await c.next()).message).toBe("there is no Key 1.5");
});

test("one nudge is one undo step: undo echoes the old nudge and the picture moves back; redo puts it again", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  expect(await a.next((m) => m.type === "history")).toMatchObject(counts(1, 0));
  await nudge(a, 7, 5, 5);
  expect(await a.next((m) => m.type === "history")).toMatchObject(counts(2, 0));
  await shows([204, 102, BLACK], [276, 170, RED]);
  a.inbox.splice(0); b.inbox.splice(0);

  a.send({ type: "undo", id: "u" });
  expect(await a.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 0, y: 0, id: "u" });
  expect(await a.next()).toMatchObject({ ...counts(1, 1), id: "u" });
  expect(await b.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 0, y: 0 });
  await shows([206, 104, RED], [277, 171, BLACK]);
  expect(await nudgeOf(7)).toEqual({ x: 0, y: 0 });

  a.send({ type: "redo" });
  expect(await a.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 5, y: 5 });
  expect(await a.next()).toMatchObject(counts(2, 0));
  await shows([204, 102, BLACK], [276, 170, RED]);
  expect(await nudgeOf(7)).toEqual({ x: 5, y: 5 });
});

test("a run of nudges with one gesture is one undo step, and a write in it that changes nothing is echoed and is no step", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const got: any[] = [];
  for (const x of [1, 2, 2, 3]) {
    c.send({ type: "nudge", module: "key", index: 7, x, y: 0, gesture: "g4" });
    got.push(await c.next(isNudge)); // each is echoed, the third too
  }
  expect(got).toEqual([1, 2, 2, 3].map((x) => ({ type: "nudge", module: "key", index: 7, x, y: 0 }))); // the gesture is not echoed
  const rest = await c.collect(30);
  expect(rest.every((m) => m.type === "history")).toBe(true);
  expect(rest.map((m) => [m.undo, m.redo, m.steps.length])).toEqual([[1, 0, 1], [1, 0, 1], [1, 0, 1]]); // one step, told with each nudge that changed it: `history.undo` did not rise again
  c.send({ type: "undo" });
  expect(await c.next()).toEqual({ type: "nudge", module: "key", index: 7, x: 0, y: 0 });
  expect(await c.next()).toMatchObject(counts(0, 1));
});

test("a nudge that changes nothing is echoed and makes no undo step", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "nudge", module: "key", index: 3, x: 0, y: 0, id: "n" });
  expect(await c.next()).toEqual({ type: "nudge", module: "key", index: 3, x: 0, y: 0, id: "n" });
  expect(await c.collect(30)).toEqual([]);
});

test("a nudge on a Key with no image is held, and stays when the image is set, replaced and cleared", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  expect(await nudge(c, 7, -3, 4)).toEqual({ type: "nudge", module: "key", index: 7, x: -3, y: 4 });
  expect(await nudgeOf(7)).toEqual({ x: -3, y: 4 });
  for (const bytes of [await solidPng(72, 72, RED), await solidPng(72, 72, BLUE), new Uint8Array(0)]) {
    c.image({ type: "image", module: "key", index: 7 }, bytes);
    await c.next((m) => m.type === "image");
    expect(await nudgeOf(7)).toEqual({ x: -3, y: 4 });
  }
  expect((await c.collect(30)).filter(isNudge)).toEqual([]); // an image write echoes no nudge
});

test("an Applet's opaque picture on a nudged Key lies on the slot, un-nudged, and none of the hand-set image shows round it; with it gone the hand-set image is where the nudge put it", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } }); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image");
  await nudge(c, 7, 5, 5);
  await shows([212, 110, RED], [204, 102, BLACK]);

  c.send({ type: "place", applet: "rgb", places: ["key:7"], id: "p" });
  const placed = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === "p", 3000);
  expect(placed.type).toBe("placement");
  await shows([206, 104, BLUE], [271, 169, BLUE], [277, 171, BLACK]); // on the slot, with black round it in the window

  // An RGBA Applet picture with no see-through pixel is not moved either, and it covers the window just the same.
  c.send({ type: "placement", placement: placed.placement, remove: true });
  await c.next((m) => m.type === "placement" && m.removed);
  await shows([212, 110, RED], [204, 102, BLACK], [276, 170, RED]);
  c.send({ type: "place", applet: "solid", places: ["key:7"], settings: { colour: "#0000ff" }, id: "q" });
  expect((await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === "q", 3000)).type).toBe("placement");
  await shows([206, 104, BLUE], [271, 169, BLUE], [277, 171, BLACK], [277, 120, BLACK], [278, 106, BLACK]); // the rim right of the slot, where the nudged image lay
  expect(await nudgeOf(7)).toEqual({ x: 5, y: 5 }); // and the nudge is as it was
});

test("a nudge on a second Key module is that Module's own", async () => {
  h = await boot({ fake: { modules: ["base", "key", "key"] } }); await h.joined(3);
  const c = await h.client();
  c.send({ type: "nudge", module: "key2", index: 0, x: -5, y: 5 });
  expect(await c.next()).toEqual({ type: "nudge", module: "key2", index: 0, x: -5, y: 5 });
  const { hello } = await h.client();
  expect((hello.modules.key2 as typeof hello.modules.key).keys[0].nudge).toEqual({ x: -5, y: 5 });
  expect(hello.modules.key.keys[0].nudge).toEqual({ x: 0, y: 0 });
});
