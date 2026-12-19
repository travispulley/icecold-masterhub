// The Shown layer on its own: a real MasterHub beneath it, a recording stand-in for the Output queue above it. And the one
// signal the layer takes from the real Output queue: that it lost a Module's pending work.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { FAST, recordingOutput, until, type RecordingOutput } from "./harness";
import { decodeRgb, near, pixel } from "./jpeg-shape";
import { MasterHub } from "../src/masterhub";
import type { Kind } from "../src/messages";
import { createOutput } from "../src/output";
import type { Transport } from "../src/transport/types";
import { composeKey, fromRgb, type Fitted, type Pixels } from "../src/pictures";
import { keyWindow, surfaceRect, type Rect } from "../src/places";
import { createShown, type Shown, type ShownMessage } from "../src/shown";

type RGB = [number, number, number];
const RED: RGB = [220, 0, 0], GREEN: RGB = [0, 200, 0], BLUE: RGB = [0, 0, 220], BLACK: RGB = [0, 0, 0];

let hub: MasterHub, out: RecordingOutput, shown: Shown, logs: string[], told: ShownMessage[];
beforeEach(() => {
  hub = new MasterHub();
  out = recordingOutput();
  logs = []; told = [];
  shown = createShown({ hub, output: out, timings: FAST, log: (l) => logs.push(l), tell: (m) => told.push(m) });
});
afterEach(() => shown.stop());

/** Pixels of one colour; with `alpha`, RGBA. */
function solid(width: number, height: number, rgb: RGB, alpha?: number): Pixels {
  const ch = alpha === undefined ? 3 : 4, data = new Uint8Array(width * height * ch);
  for (let i = 0; i < width * height; i++) { data.set(rgb, i * ch); if (alpha !== undefined) data[i * ch + 3] = alpha; }
  return { data, width, height };
}
const fitted = (rgb: RGB, width: number, height: number): Promise<Fitted> => fromRgb(solid(width, height, rgb).data, width, height);
const centre = (r: Rect): [number, number] => [r.x + Math.floor(r.width / 2), r.y + Math.floor(r.height / 2)];
const lightsTold = () => told.filter((m) => "place" in m);
const screensTold = (kind: "key" | "dial") => told.filter((m): m is Extract<ShownMessage, { module: string }> => "module" in m && m.module === kind);
const sent = (kind: "key" | "dial") => out.pictures.filter((p) => p.kind === kind);

/** Until a picture past the `before`-th has gone to that Screen and none has followed for 30 ms; the last one, decoded. */
async function pictureAfter(kind: "key" | "dial", before: number) {
  await until(() => sent(kind).length > before);
  await until(() => performance.now() - sent(kind).at(-1)!.at >= 30);
  return decodeRgb(sent(kind).at(-1)!.jpeg);
}
const at = (img: Awaited<ReturnType<typeof pictureAfter>>, [x, y]: [number, number]) => pixel(img, x, y);

test("an Applet's Light shows over the hand-set Light; only what differs is queued, the Effect first", () => {
  shown.setLight("p1", "base", { colour: "#ffaa00", effect: "breathing" });
  expect(out.lights).toEqual([
    { kind: "base", index: 0, prop: "effect", value: "breathing" },
    { kind: "base", index: 0, prop: "colour", value: "#ffaa00" },
  ]);
  expect(shown.lightAt("base", 0)).toEqual({ colour: "#ffaa00", brightness: 10, effect: "breathing" });
  expect(told).toEqual([{ type: "shown", place: "base", light: { colour: "#ffaa00", brightness: 10, effect: "breathing" } }]);
  expect(shown.lights()).toEqual([{ place: "base", light: { colour: "#ffaa00", brightness: 10, effect: "breathing" } }]);

  out.lights.length = 0; told.length = 0;
  hub.applyLight({ type: "light", module: "base", brightness: 30 });
  shown.handLight("base", 0);
  expect(out.lights).toEqual([{ kind: "base", index: 0, prop: "brightness", value: 30 }]);
  expect(told).toEqual([{ type: "shown", place: "base", light: { colour: "#ffaa00", brightness: 30, effect: "breathing" } }]);

  out.lights.length = 0; told.length = 0;
  shown.setLight("p1", "base", null);
  expect(out.lights).toEqual([
    { kind: "base", index: 0, prop: "effect", value: "static" },
    { kind: "base", index: 0, prop: "colour", value: "#ffffff" },
  ]);
  expect(shown.lightAt("base", 0)).toEqual({ colour: "#ffffff", brightness: 30, effect: "static" });
  expect(told).toEqual([{ type: "shown", place: "base", light: null }]);
  expect(shown.lights()).toEqual([]);
});

test("a hand-set change to what an Applet's Light covers queues nothing, and shows once the Applet lets go", () => {
  shown.setLight("p1", "fader:2", { colour: "#ffaa00" });
  out.lights.length = 0; told.length = 0;
  hub.applyLight({ type: "light", module: "fader", index: 2, colour: "#00ff00" });
  shown.handLight("fader", 2);
  expect(out.lights).toEqual([]);
  expect(told).toEqual([]);
  shown.setLight("p1", "fader:2", null);
  expect(out.lights).toEqual([{ kind: "fader", index: 2, prop: "colour", value: "#00ff00" }]);
});

test("a hand-set change passed `again` queues those properties even where unchanged, but not over an Applet's own", () => {
  shown.setLight("p1", "fader:2", { colour: "#ffaa00" });
  out.lights.length = 0; told.length = 0;
  hub.applyLight({ type: "light", module: "fader", colour: "#ffffff", brightness: 30 }); // every Fader: colour as held, brightness new
  for (let i = 0; i < 5; i++) shown.handLight("fader", i, ["brightness", "colour"]);
  expect(out.lights.filter((l) => l.prop === "brightness").map((l) => l.index)).toEqual([0, 1, 2, 3, 4]);
  expect(out.lights.filter((l) => l.prop === "colour")).toEqual([0, 1, 3, 4].map((index) => ({ kind: "fader", index, prop: "colour", value: "#ffffff" })));
  expect(out.lights.filter((l) => l.prop === "effect")).toEqual([]);
});

test("a Module that joins gets every property of every Light that shows on it", async () => {
  shown.setLight("p1", "fader:2", { colour: "#ffaa00" });
  out.lights.length = 0;
  await shown.restore("fader");
  expect(out.lights).toHaveLength(15);
  expect(out.lights.slice(6, 9)).toEqual([
    { kind: "fader", index: 2, prop: "effect", value: "static" },
    { kind: "fader", index: 2, prop: "brightness", value: 10 },
    { kind: "fader", index: 2, prop: "colour", value: "#ffaa00" },
  ]);
});

test("a Key picture is laid on its Key slot exactly as a hand-set Key image with no nudge, and on no other Key", async () => {
  // Every pixel different, so one taken from the wrong place shows.
  const data = new Uint8Array(72 * 72 * 3);
  for (let y = 0; y < 72; y++) for (let x = 0; x < 72; x++) data.set([x * 3, y * 3, 128], (y * 72 + x) * 3);
  shown.setKey("p1", "key", 7, { data, width: 72, height: 72 });
  await pictureAfter("key", 0);
  const keys: (Fitted | null)[] = Array(15).fill(null);
  keys[7] = await fromRgb(data, 72, 72);
  expect(shown.jpeg("key")).toEqual(await composeKey(null, keys, null, Array(15).fill(null)));

  shown.setKey("p1", "key", 7, solid(72, 72, RED));
  const img = await pictureAfter("key", sent("key").length);
  expect(near(at(img, centre(keyWindow(7))), RED)).toBe(true);
  expect(near(at(img, centre(keyWindow(6))), BLACK)).toBe(true);
  expect(near(at(img, centre(keyWindow(8))), BLACK)).toBe(true);
});

test("a Surface picture shows in its Key windows and not in the gap between them", async () => {
  const rect = surfaceRect([6, 7]);
  expect(rect).toEqual({ x: 101, y: 97, width: 179, height: 78 });
  shown.setSurface("p1", "key", [6, 7], solid(179, 78, BLUE));
  let img = await pictureAfter("key", 0);
  const y = centre(rect)[1];
  expect(near(at(img, centre(keyWindow(6))), BLUE)).toBe(true);
  expect(near(at(img, centre(keyWindow(7))), BLUE)).toBe(true);
  expect(near(at(img, [keyWindow(6).x + 2, y]), BLUE)).toBe(true);
  expect(near(at(img, [keyWindow(7).x + keyWindow(7).width - 3, y]), BLUE)).toBe(true);
  expect(near(at(img, [190, y]), BLACK)).toBe(true); // the 19 void columns between Keys 6 and 7 (181 to 199) lie in the Surface but show nothing
  expect(near(at(img, [289, y]), BLACK)).toBe(true); // between Keys 7 and 8, outside it
  expect(near(at(img, centre(keyWindow(8))), BLACK)).toBe(true);

  // Each Key shows its own part of the Surface: red on the left half, blue on the right.
  const split = solid(179, 78, BLUE);
  for (let row = 0; row < 78; row++) for (let x = 0; x < 90; x++) split.data.set(RED, (row * 179 + x) * 3);
  shown.setSurface("p1", "key", [6, 7], split);
  img = await pictureAfter("key", sent("key").length);
  expect(near(at(img, centre(keyWindow(6))), RED)).toBe(true);
  expect(near(at(img, centre(keyWindow(7))), BLUE)).toBe(true);

  // A Key picture set after the Surface wins on its Key; clearing it leaves that Key to the hand-set look.
  shown.setKey("p1", "key", 7, solid(72, 72, GREEN));
  img = await pictureAfter("key", sent("key").length);
  expect(near(at(img, centre(keyWindow(6))), RED)).toBe(true);
  expect(near(at(img, centre(keyWindow(7))), GREEN)).toBe(true);
  shown.setKey("p1", "key", 7, null);
  img = await pictureAfter("key", sent("key").length);
  expect(near(at(img, centre(keyWindow(6))), RED)).toBe(true);
  expect(near(at(img, centre(keyWindow(7))), BLACK)).toBe(true);
});

test("RGBA is blended over what lies beneath: half-transparent white over a hand-set red Key reads pink", async () => {
  hub.applyImage({ type: "image", module: "key", index: 7 }, await fitted(RED, 72, 72));
  shown.handPicture("key");
  let img = await pictureAfter("key", 0);
  expect(near(at(img, centre(keyWindow(7))), RED)).toBe(true);
  shown.setKey("p1", "key", 7, solid(72, 72, [255, 255, 255], 128));
  img = await pictureAfter("key", sent("key").length);
  expect(near(at(img, centre(keyWindow(7))), [238, 128, 128], 24)).toBe(true);
});

test("the Dial shows the Applet's picture, else the hand-set Dial image, else black", async () => {
  shown.setDial("p1", "dial", solid(240, 240, RED));
  expect(near(pixel(await pictureAfter("dial", 0), 120, 120), RED)).toBe(true);
  hub.applyImage({ type: "image", module: "dial" }, await fitted(BLUE, 240, 240));
  shown.handPicture("dial");
  expect(near(pixel(await pictureAfter("dial", sent("dial").length), 120, 120), RED)).toBe(true);
  shown.setDial("p1", "dial", null);
  expect(near(pixel(await pictureAfter("dial", sent("dial").length), 120, 120), BLUE)).toBe(true);
  hub.applyImage({ type: "image", module: "dial" }, null);
  shown.handPicture("dial");
  expect(near(pixel(await pictureAfter("dial", sent("dial").length), 120, 120), BLACK)).toBe(true);
});

test("clear takes away everything a Placement showed, and only that: every pixel and Light returns to the hand-set look", async () => {
  hub.applyImage({ type: "image", module: "key", panel: true }, await fitted(GREEN, 480, 272));
  hub.applyImage({ type: "image", module: "key", index: 3 }, await fitted(RED, 72, 72));
  hub.applyImage({ type: "image", module: "dial" }, await fitted(BLUE, 240, 240));
  shown.handPicture("key"); shown.handPicture("dial");
  shown.setKey("p1", "key", 3, solid(72, 72, BLUE));
  shown.setSurface("p1", "key", [0, 1], solid(surfaceRect([0, 1]).width, surfaceRect([0, 1]).height, RED, 200));
  shown.setDial("p1", "dial", solid(240, 240, RED));
  shown.setLight("p1", "base", { colour: "#ff0000" });
  shown.setLight("p1", "fader:2", { effect: "strobe", brightness: 80 });
  shown.setKey("p2", "key", 12, solid(72, 72, RED));
  shown.setLight("p2", "knob:0", { colour: "#0000ff" });
  await pictureAfter("key", 0); await pictureAfter("dial", 0);

  told.length = 0;
  const [keyBefore, dialBefore] = [sent("key").length, sent("dial").length];
  shown.clear("p1");
  let img = await pictureAfter("key", keyBefore);
  await pictureAfter("dial", dialBefore);
  expect(near(at(img, centre(keyWindow(3))), RED)).toBe(true);
  expect(near(at(img, centre(keyWindow(0))), GREEN)).toBe(true);
  expect(near(at(img, centre(keyWindow(12))), RED)).toBe(true); // p2's, still shown
  expect(shown.jpeg("dial")).toEqual(hub.dialImage("dial")!.jpeg);
  expect(shown.lightAt("base", 0)).toEqual(hub.lights("base")[0]);
  expect(shown.lightAt("fader", 2)).toEqual(hub.lights("fader")[2]);
  expect(told).toContainEqual({ type: "shown", place: "base", light: null });
  expect(told).toContainEqual({ type: "shown", place: "fader:2", light: null });
  expect(shown.lights()).toEqual([{ place: "knob:0", light: { colour: "#0000ff", brightness: 4, effect: "off" } }]);

  shown.clear("p2");
  img = await pictureAfter("key", sent("key").length);
  const { panel, keys } = hub.keyLayers("key");
  expect(shown.jpeg("key")).toEqual(await composeKey(panel, keys, null, Array(15).fill(null)));
  expect(shown.lightAt("knob", 0)).toEqual(hub.lights("knob")[0]);
  expect(shown.lights()).toEqual([]);
});

test("100 Key pictures in one turn make at most 2 pictures, the last one showing the last colour", async () => {
  for (let i = 0; i < 100; i++) shown.setKey("p1", "key", 7, solid(72, 72, i === 99 ? GREEN : i % 2 ? RED : BLUE));
  const img = await pictureAfter("key", 0);
  await Bun.sleep(5 * FAST.frameMs);
  expect(sent("key").length).toBeLessThanOrEqual(2);
  expect(near(at(img, centre(keyWindow(7))), GREEN)).toBe(true);
});

test("pixels of the wrong size are refused: one log line until a picture fits, and nothing changes", async () => {
  const r = shown.revision("key");
  for (let i = 0; i < 50; i++) shown.setKey("p1", "key", 7, { data: new Uint8Array(10), width: 72, height: 72 });
  await Bun.sleep(5 * FAST.frameMs);
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("p1");
  expect(sent("key")).toHaveLength(0);
  expect(shown.revision("key")).toBe(r);
  expect(shown.jpeg("key")).toBeNull();

  shown.setKey("p1", "key", 7, solid(72, 72, RED));
  await pictureAfter("key", 0);
  shown.setSurface("p1", "key", [6, 7], solid(72, 72, RED)); // a Surface of two Keys is 187x88
  shown.setDial("p1", "dial", solid(72, 72, RED, 255));
  expect(logs).toHaveLength(2);
});

test("a Screen is told at most once per shownTellMs, the told number grows, and the last picture is always told", async () => {
  const start = performance.now();
  for (let i = 0; performance.now() - start < 15; i++) {
    shown.setKey("p1", "key", 7, solid(72, 72, i % 2 ? RED : BLUE));
    await Bun.sleep(1);
  }
  const tells = screensTold("key");
  expect(tells.length).toBeLessThanOrEqual(2);
  await until(() => sent("key").length > 0 && performance.now() - sent("key").at(-1)!.at >= 3 * FAST.shownTellMs);
  const all = screensTold("key");
  expect(all.length).toBeGreaterThanOrEqual(2);
  for (let i = 1; i < all.length; i++) expect(all[i].r).toBeGreaterThan(all[i - 1].r);
  expect(all.at(-1)!.r).toBe(shown.revision("key"));
  expect(shown.jpeg("key")).toEqual(sent("key").at(-1)!.jpeg);
});

test("a picture goes to the Output only while its Module is attached; a join queues the brightness and the picture", async () => {
  out.present.delete("key");
  shown.setKey("p1", "key", 7, solid(72, 72, RED));
  await until(() => shown.jpeg("key") !== null);
  await Bun.sleep(3 * FAST.frameMs);
  expect(sent("key")).toHaveLength(0);
  out.present.add("key");
  await shown.restore("key");
  expect(out.levels).toEqual([{ kind: "key", level: 40 }]);
  expect(sent("key").map((p) => p.jpeg)).toEqual([shown.jpeg("key")!]);

  hub.applyScreen({ type: "screen", module: "dial", brightness: 70 });
  shown.handBrightness("dial");
  expect(out.levels.at(-1)).toEqual({ kind: "dial", level: 70 });
  await shown.restore("dial"); // nothing composed for the Dial yet: it is composed now, black
  expect(near(pixel(await decodeRgb(sent("dial").at(-1)!.jpeg), 120, 120), BLACK)).toBe(true);
});

test("lights() lists the Lights where an Applet shows in the order of PLACES", () => {
  shown.setLight("p1", "base", { colour: "#ff0000" });
  shown.setLight("p1", "knob:2", { colour: "#00ff00" });
  shown.setLight("p2", "fader:1", { colour: "#0000ff" });
  expect(shown.lights().map((l) => l.place)).toEqual(["fader:1", "knob:2", "base"]);
});

test("once the Output has lost what was queued for a Module, the next showing of each of its Lights queues all of it", () => {
  shown.setLight("p1", "base", { colour: "#ff0000" });
  hub.applyLight({ type: "light", module: "fader", index: 3, colour: "#00ff00" });
  shown.handLight("fader", 3);
  out.lights.length = 0;
  shown.lost("base");
  shown.setLight("p1", "base", { colour: "#ff0000" }); // the same again
  shown.handLight("fader", 3); // another Module's Light, not lost: nothing differs
  expect(out.lights).toEqual([
    { kind: "base", index: 0, prop: "effect", value: "static" },
    { kind: "base", index: 0, prop: "brightness", value: 10 },
    { kind: "base", index: 0, prop: "colour", value: "#ff0000" },
  ]);
  out.lights.length = 0;
  shown.handLight("base", 0); // known again
  expect(out.lights).toEqual([]);
});

test("the Output says it lost a Module's pending Lighting after a failed write and after a value the reports refuse", async () => {
  let failing = 1;
  const transport = { write: async () => { if (failing-- > 0) throw new Error("the kernel refused it"); } } as unknown as Transport;
  const lost: string[] = [];
  const output = createOutput(transport, FAST, (l) => logs.push(l), (kind) => lost.push(kind));
  output.attach("base", "base-1");
  output.light("base", 0, "colour", "#ff0000");
  await until(() => lost.length === 1);
  expect(logs).toEqual(["write to base failed: the kernel refused it"]);
  output.light("base", 0, "brightness", 1000);
  await until(() => lost.length === 2);
  expect(logs[1]).toStartWith("Lighting for base refused:");
  expect(lost).toEqual(["base", "base"]);
  await output.stop();
});

test("a compose that fails is tried again frameMs later, with one log line until a compose succeeds", async () => {
  const broken: Fitted = { ...(await fitted(GREEN, 480, 272)), rgb: new Uint8Array(10) }; // too short to encode
  hub.applyImage({ type: "image", module: "key", panel: true }, broken);
  shown.handPicture("key");
  await Bun.sleep(10 * FAST.frameMs);
  const failed = () => logs.filter((l) => l.startsWith("composing the key Screen failed"));
  expect(failed()).toHaveLength(1);
  expect(sent("key")).toHaveLength(0);
  broken.rgb = solid(480, 272, GREEN).data; // mended, and nothing tells the layer
  const img = await pictureAfter("key", 0);
  expect(near(at(img, [240, 136]), GREEN)).toBe(true);
  broken.rgb = new Uint8Array(10);
  shown.handPicture("key");
  await until(() => failed().length === 2); // failing again after a success is logged again
});

test("after stop no compose starts", async () => {
  shown.setKey("p1", "key", 7, solid(72, 72, RED));
  await shown.stop();
  shown.setKey("p1", "key", 8, solid(72, 72, RED));
  await Bun.sleep(5 * FAST.frameMs);
  expect(sent("key")).toHaveLength(0);
  expect(shown.jpeg("key")).toBeNull();
});
