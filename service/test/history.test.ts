import { afterEach, expect, test } from "bun:test";
import { boot, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";
import { History } from "../src/history";

let h: Harness;
// Each harness is stopped and checked once; the History tests at the end boot none.
afterEach(async () => {
  if (!h) return;
  try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; }
});

const RED: [number, number, number] = [220, 0, 0], GREEN: [number, number, number] = [0, 200, 0], BLACK: [number, number, number] = [0, 0, 0];
const counts = (undo: number, redo: number) => ({ type: "history" as const, undo, redo });
/** The counts of every `history` among these messages, in order, as `undo redo`, with repeats dropped: a gesture tells its step again with each write that changes it. */
const toldCounts = (ms: any[]) => ms.filter((m) => m.type === "history").map((m) => `${m.undo} ${m.redo}`).filter((x, i, all) => x !== all[i - 1]);
const nextHistory = (c: TestClient) => c.next((m) => m.type === "history");
const knob1 = { type: "light", module: "knob", index: 1, brightness: 4, effect: "off" };

/** Key 3's slot (column 3, row 0) on the Key Screen the fake shows, once a picture newer than the `before`-th has arrived. */
async function key3After(before: number): Promise<[number, number, number]> {
  await until(() => h.fake.images("panel").length > before);
  await h.quiet();
  return pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 303 + 36, 1 + 36);
}

test("undo and redo walk the writes, echoed to every Client with a history count", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  a.send({ type: "light", module: "knob", index: 1, colour: "#00ff00" });
  for (const c of [a, b]) {
    expect(await c.next()).toEqual({ ...knob1, colour: "#ff0000" });
    expect(await c.next()).toMatchObject(counts(1, 0));
    expect(await c.next()).toEqual({ ...knob1, colour: "#00ff00" });
    expect(await c.next()).toMatchObject(counts(2, 0));
  }
  b.send({ type: "undo", id: "u1" });
  expect(await a.next()).toEqual({ ...knob1, colour: "#ff0000" });
  expect(await b.next()).toEqual({ ...knob1, colour: "#ff0000", id: "u1" });
  expect(await a.next()).toMatchObject(counts(1, 1));
  expect(await b.next()).toMatchObject({ ...counts(1, 1), id: "u1" }); // the sender's copy carries its id
  await until(() => h.fake.lights("knob")[1].colour === "#ff0000");
  a.send({ type: "redo" });
  for (const c of [a, b]) {
    expect(await c.next()).toEqual({ ...knob1, colour: "#00ff00" });
    expect(await c.next()).toMatchObject(counts(2, 0));
  }
  await until(() => h.fake.lights("knob")[1].colour === "#00ff00");
});

test("an undo that changes nothing is still answered: history, with the id on the sender's copy", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "light", module: "knob", index: 1, colour: "#ff0000", gesture: "g" });
  a.send({ type: "light", module: "knob", index: 1, colour: "#ffffff", gesture: "g" }); // one step, back where it began
  await a.next((m) => m.type === "light" && m.colour === "#ffffff");
  await b.next((m) => m.type === "light" && m.colour === "#ffffff");
  expect(toldCounts(a.inbox.splice(0))).toEqual(["1 0"]);
  b.inbox.splice(0);
  a.send({ type: "undo", id: "u2" });
  expect(await a.next()).toMatchObject({ ...counts(0, 1), id: "u2" }); // nothing to echo
  expect(await b.next()).toMatchObject(counts(0, 1));
  expect(await a.collect(30)).toEqual([]);
});

test("a write sent after an undo waits for it, even behind another Client's picture", async () => {
  h = await boot(); await h.joined();
  const [b, c] = [await h.client(), await h.client()];
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000", gesture: "g" });
  expect(await nextHistory(c)).toMatchObject(counts(1, 0));
  c.inbox.splice(0);
  await queueDialPicture(b);
  c.send({ type: "undo" }); // undoes b's picture, which arrived first
  c.send({ type: "light", module: "knob", index: 1, colour: "#0000ff", gesture: "g" }); // after an undo: a new step
  const got = [];
  for (let i = 0; i < 6; i++) got.push(await c.next(undefined, 3000));
  expect(got.map(summary)).toEqual(["image dial", "history 2 0", "image dial black", "history 1 1", "light #0000ff", "history 2 0"]);
  c.send({ type: "undo" });
  expect(await c.next()).toEqual({ ...knob1, colour: "#ff0000" });
});

test("two queued undos and a write after them land in arrival order", async () => {
  h = await boot(); await h.joined();
  const [b, c] = [await h.client(), await h.client()];
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  c.send({ type: "light", module: "knob", index: 1, colour: "#00ff00" });
  expect(await nextHistory(c)).toMatchObject(counts(1, 0));
  expect(await nextHistory(c)).toMatchObject(counts(2, 0));
  c.inbox.splice(0);
  await queueDialPicture(b);
  c.send({ type: "undo" }); // b's picture
  c.send({ type: "undo" }); // the green
  c.send({ type: "light", module: "knob", index: 1, colour: "#0000ff" });
  const got = [];
  for (let i = 0; i < 8; i++) got.push(await c.next(undefined, 3000));
  expect(got.map(summary)).toEqual(["image dial", "history 3 0", "image dial black", "history 2 1", "light #ff0000", "history 1 2", "light #0000ff", "history 2 0"]);
  c.send({ type: "undo" });
  expect(await c.next()).toEqual({ ...knob1, colour: "#ff0000" });
});

/** A large Dial picture from `b`, queued for fitting: b's next message is refused at once, so its error proves the picture went first. */
async function queueDialPicture(b: TestClient): Promise<void> {
  b.image({ type: "image", module: "dial" }, await solidPng(3000, 3000, RED));
  b.send("not json");
  expect((await b.next((m) => m.type === "error")).code).toBe("bad-message");
}

/** A message in a few words, for checking order. */
function summary(m: any): string {
  if (m.type === "history") return `history ${m.undo} ${m.redo}`;
  if (m.type === "image") return `image ${m.module}${m.url === null ? " black" : ""}`;
  return `${m.type} ${m.colour}`;
}

test("writes with one gesture are one step; a new gesture is a new step", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  for (const brightness of [50, 51, 52, 53, 54]) c.send({ type: "screen", module: "key", brightness, gesture: "g1" });
  for (const brightness of [60, 61, 62]) c.send({ type: "screen", module: "key", brightness, gesture: "g2" });
  await c.next((m) => m.type === "screen" && m.brightness === 62);
  expect(toldCounts(await c.collect(30))).toEqual(["1 0", "2 0"]); // one `history` for each write, the counts as they were
  c.send({ type: "undo" });
  expect(await c.next()).toEqual({ type: "screen", module: "key", brightness: 54, void: "black" }); // the value before g2
  expect(await c.next()).toMatchObject(counts(1, 1));
  await until(() => h.fake.brightness("key") === 54);
  c.send({ type: "undo" });
  expect(await c.next()).toEqual({ type: "screen", module: "key", brightness: 40, void: "black" });
  expect(await c.next()).toMatchObject(counts(0, 2));
});

test("a gesture after an undo, or after another Client's write, starts a new step", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const base = (colour: string, brightness: number) => ({ type: "light", module: "base", colour, brightness, effect: "static" });
  a.send({ type: "light", module: "base", colour: "#000001" });
  expect(await nextHistory(a)).toMatchObject(counts(1, 0));
  a.send({ type: "light", module: "base", colour: "#000002", gesture: "g" });
  expect(await nextHistory(a)).toMatchObject(counts(2, 0));
  b.send({ type: "undo" }); // anyone's undo ends the gesture
  expect(await nextHistory(a)).toMatchObject(counts(1, 1));
  a.send({ type: "light", module: "base", colour: "#000003", gesture: "g" }); // the same gesture, after an undo
  expect(await nextHistory(a)).toMatchObject(counts(2, 0));
  b.send({ type: "light", module: "base", brightness: 50, gesture: "g" }); // another Client, even with the same gesture
  expect(await nextHistory(a)).toMatchObject(counts(3, 0));
  a.send({ type: "light", module: "base", colour: "#000004", gesture: "g" }); // the same gesture, after another Client's write
  expect(await nextHistory(a)).toMatchObject(counts(4, 0));
  a.inbox.splice(0);
  for (const want of [base("#000003", 50), base("#000003", 10), base("#000001", 10)]) {
    a.send({ type: "undo" });
    expect(await a.next((m) => m.type === "light")).toEqual(want);
  }
  expect(await a.next((m) => m.type === "history" && m.undo === 1)).toMatchObject(counts(1, 3));
});

test("a write that changes nothing is no step", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  expect(await nextHistory(c)).toMatchObject(counts(1, 0));
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000", id: "again" }); // the same colour twice
  c.send({ type: "light", module: "fader", brightness: 10 }); // every Fader's Light is at 10 already
  c.send({ type: "screen", module: "dial", brightness: 40 }); // the default
  c.image({ type: "image", module: "key", index: 3, id: "clear" }, new Uint8Array()); // a black Key cleared
  expect(await c.next((m) => m.id === "again")).toEqual({ ...knob1, colour: "#ff0000", id: "again" }); // still echoed
  expect(await c.next((m) => m.id === "clear")).toEqual({ type: "image", module: "key", index: 3, url: null, id: "clear" });
  expect((await c.collect(50)).filter((m) => m.type === "history")).toEqual([]);
  expect((await h.client()).hello.history).toMatchObject({ undo: 1, redo: 0 });
  // A gesture whose first write changes nothing still gets its own step, not the one below it.
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000", gesture: "g" });
  c.send({ type: "light", module: "knob", index: 1, colour: "#0000ff", gesture: "g" });
  expect(await nextHistory(c)).toMatchObject(counts(2, 0));
  c.inbox.splice(0);
  for (const colour of ["#ff0000", "#ffffff"]) {
    c.send({ type: "undo" });
    expect(await c.next((m) => m.type === "light")).toEqual({ ...knob1, colour });
  }
});

test("an image write and its clear can be undone and redone", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  let n = h.fake.images("panel").length;
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  const set = await c.next((m) => m.type === "image");
  expect(await nextHistory(c)).toMatchObject(counts(1, 0));
  expect(near(await key3After(n), RED)).toBe(true);
  n = h.fake.images("panel").length;
  c.image({ type: "image", module: "key", index: 3 }, new Uint8Array());
  expect(await c.next()).toEqual({ type: "image", module: "key", index: 3, url: null });
  expect(await nextHistory(c)).toMatchObject(counts(2, 0));
  expect(near(await key3After(n), BLACK)).toBe(true);

  n = h.fake.images("panel").length;
  c.send({ type: "undo" }); // the clear, undone: the picture is back under a new URL
  const back = await c.next();
  expect(back).toMatchObject({ type: "image", module: "key", index: 3 });
  expect(back.url).toMatch(/^\/image\/key\/3\?r=\d+$/);
  expect(back.url).not.toBe(set.url);
  expect((await h.http(back.url)).status).toBe(200);
  expect(await c.next()).toMatchObject(counts(1, 1));
  expect(near(await key3After(n), RED)).toBe(true);

  n = h.fake.images("panel").length;
  c.send({ type: "undo" }); // the picture, undone: black again
  expect(await c.next()).toEqual({ type: "image", module: "key", index: 3, url: null });
  expect(await c.next()).toMatchObject(counts(0, 2));
  expect((await h.client()).hello.modules.key.keys[3].image).toBeNull();
  expect(near(await key3After(n), BLACK)).toBe(true);

  n = h.fake.images("panel").length;
  c.send({ type: "redo" });
  expect((await c.next()).url).toMatch(/^\/image\/key\/3\?r=\d+$/);
  expect(await c.next()).toMatchObject(counts(1, 1));
  expect(near(await key3After(n), RED)).toBe(true);
});

test("nothing to undo is an error to the sender only", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "undo", id: "u9" });
  expect(await a.next()).toEqual({ type: "error", code: "bad-value", message: "nothing to undo", id: "u9" });
  a.send({ type: "redo" });
  expect(await a.next()).toEqual({ type: "error", code: "bad-value", message: "nothing to redo" });
  expect(await b.collect(50)).toEqual([]);
});

test("ten undos sent at once land in order", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  for (let i = 0; i < 10; i++) c.send({ type: "light", module: "knob", index: 0, brightness: 10 + i });
  for (let i = 0; i < 10; i++) c.send({ type: "undo" });
  const got = [];
  for (let i = 0; i < 40; i++) got.push(await c.next());
  const up = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
  expect(got.filter((m) => m.type === "light").map((m) => m.brightness)).toEqual([...up, 18, 17, 16, 15, 14, 13, 12, 11, 10, 4]);
  expect(got.filter((m) => m.type === "history").map((m) => [m.undo, m.redo])).toEqual([...up.map((_, i) => [i + 1, 0]), ...up.map((_, i) => [9 - i, i + 1])]);
  expect(await c.collect(30)).toEqual([]);
  await until(() => h.fake.lights("knob")[0].brightness === 4);
  const { hello } = await h.client();
  expect(hello.modules.knob.knobs[0].light).toEqual({ colour: "#ffffff", brightness: 4, effect: "off" });
  expect(hello.history).toMatchObject({ undo: 0, redo: 10 });
});

test("undo while the Module is absent is held and applied when it joins", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  // four steps: knob 1 green, Key 3 green, knob 1 red, Key 3 red
  c.send({ type: "light", module: "knob", index: 1, colour: "#00ff00" });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, GREEN));
  await c.next((m) => m.type === "image");
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image");
  await until(() => h.fake.lights("knob")[1].colour === "#ff0000");
  await h.quiet();
  h.fake.unplug("knob");
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && m.module === "knob");
  await c.next((m) => m.type === "module" && m.module === "key");
  c.inbox.splice(0);
  c.send({ type: "undo" }); // the red picture
  c.send({ type: "undo" }); // the red colour
  expect(await c.next()).toMatchObject({ type: "image", module: "key", index: 3, url: expect.stringMatching(/^\/image\/key\/3\?r=\d+$/) });
  expect(await c.next()).toMatchObject(counts(3, 1));
  expect(await c.next()).toEqual({ ...knob1, colour: "#00ff00" });
  expect(await c.next()).toMatchObject(counts(2, 2));
  h.fake.plug("knob");
  h.fake.plug("key");
  await c.next((m) => m.type === "module" && m.module === "knob" && m.present);
  expect(h.fake.lights("knob")[1].colour).toBe("#00ff00");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  expect(near(pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 303 + 36, 1 + 36), GREEN)).toBe(true);
});

test("redo while the Module is absent is held and applied when it joins", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  // two steps, both undone while the Modules are present: knob 1 red, Key 3 red
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  await c.next((m) => m.type === "image");
  c.send({ type: "undo" });
  c.send({ type: "undo" });
  await c.next((m) => m.type === "history" && m.redo === 2);
  await until(() => h.fake.lights("knob")[1].colour === "#ffffff");
  await h.quiet();
  h.fake.unplug("knob");
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && m.module === "knob");
  await c.next((m) => m.type === "module" && m.module === "key");
  c.inbox.splice(0);
  c.send({ type: "redo" }); // the red colour
  c.send({ type: "redo" }); // the red picture
  expect(await c.next()).toEqual({ ...knob1, colour: "#ff0000" });
  expect(await c.next()).toMatchObject(counts(1, 1));
  expect((await c.next()).url).toMatch(/^\/image\/key\/3\?r=\d+$/);
  expect(await c.next()).toMatchObject(counts(2, 0));
  h.fake.plug("knob");
  h.fake.plug("key");
  await c.next((m) => m.type === "module" && m.module === "knob" && m.present);
  expect(h.fake.lights("knob")[1].colour).toBe("#ff0000");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
  expect(near(pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 303 + 36, 1 + 36), RED)).toBe(true);
});

test("hello carries the history counts", async () => {
  h = await boot(); await h.joined();
  const a = await h.client();
  expect(a.hello.history).toMatchObject({ undo: 0, redo: 0 });
  a.send({ type: "screen", module: "dial", brightness: 70 });
  a.send({ type: "screen", module: "dial", brightness: 80 });
  a.send({ type: "undo" });
  await a.next((m) => m.type === "history" && m.redo === 1);
  expect((await h.client()).hello.history).toMatchObject({ undo: 1, redo: 1 });
});

test("a bad gesture is bad-value", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const refused = { type: "error", code: "bad-value", message: "gesture must be a string of at most 64 characters", id: "g" };
  for (const gesture of [5, null, true, "x".repeat(65)]) {
    c.send({ type: "screen", module: "key", brightness: 50, gesture, id: "g" });
    expect(await c.next()).toEqual(refused);
    c.send({ type: "light", module: "base", colour: "#ff0000", gesture, id: "g" });
    expect(await c.next()).toEqual(refused);
  }
  c.send({ type: "screen", module: "key", brightness: 50, gesture: "x".repeat(64), id: "ok" });
  expect(await c.next()).toEqual({ type: "screen", module: "key", brightness: 50, void: "black", id: "ok" }); // the gesture is not echoed
  expect(await c.next()).toMatchObject(counts(1, 0));
});

// --- History on its own (no Service) ---

const words = (text: string) => ({ text });

test("the stack keeps 100 steps", () => {
  const s = new History<number>();
  for (let i = 0; i <= 100; i++) s.record(i, words(`w${i}`), false, i);
  expect(s.counts()).toEqual({ undo: 100, redo: 0 });
  const told = s.told();
  expect(told).toMatchObject({ undo: 100, redo: 0, at: 100 });
  expect(told.steps.length).toBe(100);
  expect(told.steps[0]).toEqual({ text: "w1", when: 1 }); // the first record's step was dropped
  expect(told.steps[99]).toEqual({ text: "w100", when: 100 });
  const back: number[] = [];
  for (let v = s.undo(101); v !== undefined; v = s.undo(v)) back.push(v);
  expect(back).toEqual(Array.from({ length: 100 }, (_, i) => 100 - i)); // 0, the oldest, was dropped
  expect(s.counts()).toEqual({ undo: 0, redo: 100 });
  expect(s.told()).toEqual({ ...told, undo: 0, redo: 100, at: 0 });
});

test("peek is the step undo or redo would go to, and moves nothing", () => {
  const s = new History<number>();
  expect([s.peek("undo"), s.peek("redo")]).toEqual([undefined, undefined]);
  s.record(1, words("a"));
  s.record(2, words("b"));
  expect([s.peek("undo"), s.peek("undo")]).toEqual([2, 2]);
  expect(s.counts()).toEqual({ undo: 2, redo: 0 });
  expect(s.undo(3)).toBe(2);
  expect([s.peek("undo"), s.peek("redo")]).toEqual([1, 3]);
  expect(s.counts()).toEqual({ undo: 1, redo: 1 });
});

test("a merged record keeps the state on top and takes the new words; any other record empties redo", () => {
  const s = new History<string>();
  s.record("a", words("one"), true); // nothing on top yet: remembered
  s.record("b", words("two"), true);
  expect(s.counts()).toEqual({ undo: 1, redo: 0 });
  expect(s.told().steps.map((x) => x.text)).toEqual(["two"]);
  expect(s.undo("c")).toBe("a");
  expect(s.redo("a")).toBe("c");
  expect(s.undo("c")).toBe("a");
  s.record("a", words("three"));
  expect(s.counts()).toEqual({ undo: 1, redo: 0 });
  expect(s.redo("d")).toBeUndefined();
});

test("told lists every step with its words, oldest first, and how many are in force", () => {
  const s = new History<number>();
  expect(s.told()).toEqual({ undo: 0, redo: 0, at: 0, steps: [] });
  s.record(0, { text: "a" }, false, 5);
  expect(s.told()).toEqual({ undo: 1, redo: 0, at: 1, steps: [{ text: "a", when: 5 }] });
  s.record(9, { text: "b", from: "#000000", to: "#ffffff" }, true, 7); // merged: the state and `when` on top stay
  expect(s.peek("undo")).toBe(0);
  expect(s.told().steps).toEqual([{ text: "b", from: "#000000", to: "#ffffff", when: 5 }]);
  s.record(9, { text: "c" }, true, 8); // merged again: the colours go with the words they belonged to
  expect(s.told().steps).toEqual([{ text: "c", when: 5 }]);
  s.record(1, { text: "d" }, false, 9);
  const both = { undo: 2, redo: 0, at: 2, steps: [{ text: "c", when: 5 }, { text: "d", when: 9 }] };
  expect(s.told()).toEqual(both);
  expect(s.undo(2)).toBe(1);
  expect(s.told()).toEqual({ ...both, undo: 1, redo: 1, at: 1 }); // the words went with the step: `steps` is unchanged
  expect(s.undo(1)).toBe(0);
  expect(s.told()).toEqual({ ...both, undo: 0, redo: 2, at: 0 });
  expect(s.redo(0)).toBe(1);
  expect(s.redo(1)).toBe(2);
  expect(s.told()).toEqual(both);
  s.undo(2);
  s.record(1, { text: "e" }, false, 11); // a record after an undo drops the undone step
  expect(s.told()).toEqual({ undo: 2, redo: 0, at: 2, steps: [{ text: "c", when: 5 }, { text: "e", when: 11 }] });
});

test("told returns copies, and keeps none of the words it was given", () => {
  const s = new History<number>();
  const given = { text: "a", from: "#000000", to: "#ffffff" };
  s.record(0, given, false, 5);
  given.text = "changed";
  const t = s.told();
  t.steps[0].text = "changed too";
  t.steps.push({ text: "x", when: 1 });
  expect(s.told()).toEqual({ undo: 1, redo: 0, at: 1, steps: [{ text: "a", from: "#000000", to: "#ffffff", when: 5 }] });
});

test("a record made with no time given is made now", () => {
  const s = new History<number>();
  const t0 = Date.now();
  s.record(0, words("a"));
  const { when } = s.told().steps[0];
  expect(when).toBeGreaterThanOrEqual(t0);
  expect(when).toBeLessThanOrEqual(Date.now());
});

test("several steps at once: undo, redo and peek take steps, and move nothing when there are fewer", () => {
  const s = new History<number>();
  s.record(0, { text: "a" }, false, 1);
  s.record(1, { text: "b" }, false, 2);
  s.record(2, { text: "c" }, false, 3);
  const steps = [{ text: "a", when: 1 }, { text: "b", when: 2 }, { text: "c", when: 3 }];
  const all = { undo: 3, redo: 0, at: 3, steps };
  expect([s.peek("undo", 1), s.peek("undo", 2), s.peek("undo", 3), s.peek("undo", 4)]).toEqual([2, 1, 0, undefined]);
  expect(s.undo(3, 4)).toBeUndefined(); // more than there are: nothing moves
  expect(s.told()).toEqual(all);
  expect(s.undo(3, 2)).toBe(1);
  expect(s.told()).toEqual({ ...all, undo: 1, redo: 2, at: 1 }); // the three steps in order
  expect([s.peek("redo", 1), s.peek("redo", 2), s.peek("redo", 3)]).toEqual([2, 3, undefined]);
  expect(s.redo(1, 3)).toBeUndefined();
  expect(s.told()).toEqual({ ...all, undo: 1, redo: 2, at: 1 });
  expect(s.redo(1, 2)).toBe(3);
  expect(s.told()).toEqual(all);
  expect(s.undo(3, 3)).toBe(0);
  expect(s.told()).toEqual({ ...all, undo: 0, redo: 3, at: 0 });
  expect(s.redo(0, 1)).toBe(1);
  expect(s.told()).toEqual({ ...all, undo: 1, redo: 2, at: 1 });
  expect(s.redo(1)).toBe(2); // one step when none is said
  expect(s.undo(2)).toBe(1);
});

test("rewrite: every remembered state is mapped, and a step that then changes nothing is gone, on either stack; the rest go where they went", () => {
  // States are [a, b]; the steps: a 0>1, b 0>5, a 1>2, b 5>6, a 2>3; the last two are then undone, so [2, 5] is in force.
  const s = new History<[number, number]>();
  s.record([0, 0], { text: "a1" }, false, 1);
  s.record([1, 0], { text: "b5" }, false, 2);
  s.record([1, 5], { text: "a2" }, false, 3);
  s.record([2, 5], { text: "b6" }, false, 4);
  s.record([2, 6], { text: "a3" }, false, 5);
  expect(s.undo([3, 6], 2)).toEqual([2, 5]);
  // b is forgotten: it reads 0 everywhere
  s.rewrite(([a]) => [a, 0], (x, y) => x[0] === y[0] && x[1] === y[1], [2, 0]);
  expect(s.told()).toEqual({ undo: 2, redo: 1, at: 2, steps: [{ text: "a1", when: 1 }, { text: "a2", when: 3 }, { text: "a3", when: 5 }] });
  expect(s.redo([2, 0])).toEqual([3, 0]);
  expect(s.undo([3, 0], 3)).toEqual([0, 0]);
  expect(s.redo([0, 0], 2)).toEqual([2, 0]);
  // nothing to drop: nothing changes
  const told = s.told();
  s.rewrite((x) => x, (x, y) => x[0] === y[0] && x[1] === y[1], [2, 0]);
  expect(s.told()).toEqual(told);
});

test("arranged: of the steps an undo or a redo would cross, the state of the Arrangement step furthest along the way; none when all are look steps", () => {
  const s = new History<number>();
  s.record(0, { text: "look" }, false, 1);
  s.record(1, { text: "arrangement" }, false, 2, true);
  s.record(2, { text: "look" }, false, 3);
  s.record(3, { text: "arrangement" }, false, 4, true);
  s.record(4, { text: "look" }, false, 5);
  expect([1, 2, 3, 4, 5, 6].map((n) => s.arranged("undo", n))).toEqual([undefined, 3, 3, 1, 1, undefined]); // the state before the oldest one crossed
  expect(s.undo(5, 5)).toBe(0);
  // a step keeps its kind on the other stack; a redo's is the state after the last Arrangement step crossed
  expect([1, 2, 3, 4, 5, 6].map((n) => s.arranged("redo", n))).toEqual([undefined, 2, 2, 4, 4, undefined]);
  expect(s.redo(0, 2)).toBe(2);
  expect([s.arranged("undo", 1), s.arranged("undo", 2), s.arranged("redo", 1), s.arranged("redo", 2)]).toEqual([1, 1, undefined, 4]);
  // a gesture's later writes leave its step the kind it was
  s.record(2, { text: "look again" }, false, 6);
  s.record(9, { text: "look again, on" }, true);
  expect(s.arranged("undo", 1)).toBeUndefined();
});
