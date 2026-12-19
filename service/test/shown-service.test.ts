// The Service shows through the Shown layer: the Screens show the held look from the join on, Client or no Client, and a
// Client sees what is shown through `shown` and /shown/....
import { afterEach, expect, test } from "bun:test";
import { DEFAULTS } from "../src/constants";
import { boot, FAST, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";
import { keyWindow } from "../src/places";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

type RGB = [number, number, number];
const RED: RGB = [220, 0, 0], BLACK: RGB = [0, 0, 0];
const centre = (key: number): [number, number] => { const w = keyWindow(key); return [w.x + Math.floor(w.width / 2), w.y + Math.floor(w.height / 2)]; };
const get = async (path: string) => { const res = await h.http(path); return { res, bytes: new Uint8Array(await res.arrayBuffer()) }; };

test("with no Client the Screens show the held look from the join on: black at brightness 40, and nothing plays", async () => {
  h = await boot();
  await h.joined();
  await h.quiet(); // nothing more is sent: no picture plays on its own
  const key = await decodeRgb(h.fake.images("panel").at(-1)!);
  for (const [x, y] of [[0, 0], [240, 136], [479, 271], centre(7)] as [number, number][]) expect(near(pixel(key, x, y), BLACK)).toBe(true);
  const dial = await decodeRgb(h.fake.images("dial").at(-1)!);
  for (const [x, y] of [[0, 0], [120, 120], [239, 239]] as [number, number][]) expect(near(pixel(dial, x, y), BLACK)).toBe(true);
  expect(h.fake.brightness("key")).toBe(40);
  expect(h.fake.brightness("dial")).toBe(40);
});

test("hello comes at once, waiting for no Screen, and says what is shown", async () => {
  h = await boot();
  await h.joined();
  h.fake.slowWrites("key", 500);
  h.fake.slowWrites("dial", 500);
  const t0 = performance.now();
  const c = await h.client();
  expect(performance.now() - t0).toBeLessThan(200);
  expect(c.hello.shown.lights).toEqual([]);
  expect(typeof c.hello.shown.key).toBe("number");
  expect(typeof c.hello.shown.dial).toBe("number");
});

test("a Client's Key image shows at /shown/key, and a `shown` message with a newer r follows", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  const echo = await c.next((m) => m.type === "image");
  const told = await c.next((m) => m.type === "shown" && m.module === "key");
  expect(told).toEqual({ type: "shown", module: "key", r: expect.any(Number) });
  expect(told.r).toBeGreaterThan(c.hello.shown.key);
  const { res, bytes } = await get("/shown/key");
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/jpeg");
  expect(res.headers.get("cache-control")).toBe("no-store");
  const img = await decodeRgb(bytes);
  expect(near(pixel(img, ...centre(7)), RED)).toBe(true);
  expect(near(pixel(img, ...centre(6)), BLACK)).toBe(true);
  // The echo's URL still names the hand-set Key image alone.
  const own = await decodeRgb((await get(echo.url)).bytes);
  expect([own.width, own.height]).toEqual([72, 72]);
});

test("/shown/dial is 404 before the Dial's first picture, then the black 240x240 picture once it has joined", async () => {
  h = await boot({ fake: { modules: [] } });
  expect((await h.http("/shown/dial")).status).toBe(404);
  expect((await h.http("/shown/key")).status).toBe(404);
  expect((await h.http("/shown/panel")).status).toBe(404);
  h.fake.plug("dial");
  await h.joined(1);
  const { res, bytes } = await get("/shown/dial");
  expect(res.status).toBe(200);
  const img = await decodeRgb(bytes);
  expect([img.width, img.height]).toEqual([240, 240]);
  expect(near(pixel(img, 120, 120), BLACK)).toBe(true);
});

test("a Light write whose report fails reaches the Module when it is sent again", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  h.fake.failWrites("base");
  c.send({ type: "light", module: "base", colour: "#ff0000" });
  await c.next((m) => m.type === "light");
  await until(() => h.logs.some((l) => l.startsWith("write to base failed")));
  expect(h.fake.lights("base")[0].colour).toBe("#ffffff");
  c.send({ type: "light", module: "base", colour: "#ff0000" }); // the same write: the held state does not change
  await c.next((m) => m.type === "light");
  await until(() => h.fake.lights("base")[0].colour === "#ff0000");
});

// --- A stop hands every Light back ---

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], settings?: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...(settings ? { settings } : {}), id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

test("at a stop, a Light an Applet showed is the hand-set Light again on the Module: solid's green on the Base goes back to white", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  await place(c, "solid", ["base"], { colour: "#00ff00" });
  await until(() => h.fake.lights("base")[0].colour === "#00ff00");
  await h.quiet(FAST.lightIntervalMs * 2);
  await h.stop();
  expect(h.fake.lights("base")).toEqual([DEFAULTS.base]);
});

test("at a stop, the Lights to hand back get handBackWaitMs in all, not each: five Fader Lights of five colours, at a slow Lighting interval", async () => {
  const timings = { lightIntervalMs: 40 }; // five colours to put back, one report each: 200 ms, twice handBackWaitMs
  h = await boot({ timings });
  await h.joined();
  const c = await h.client();
  const colours = ["#110000", "#220000", "#330000", "#440000", "#550000"];
  for (const [index, colour] of colours.entries()) c.send({ type: "light", module: "fader", index, colour });
  await until(() => h.fake.lights("fader").every((l, i) => l.colour === colours[i]), 2000);
  await place(c, "solid", ["fader:0", "fader:1", "fader:2", "fader:3", "fader:4"], { colour: "#00ff00" });
  await until(() => h.fake.lights("fader").every((l) => l.colour === "#00ff00"), 2000);
  await h.quiet(timings.lightIntervalMs * 2);
  const t0 = performance.now();
  await h.stop();
  const took = performance.now() - t0;
  expect(took).toBeLessThan(FAST.handBackWaitMs + 100);
  const back = h.fake.lights("fader").filter((l, i) => l.colour === colours[i]).length;
  expect(back).toBeGreaterThanOrEqual(1); // what went out in time is the hand-set look again
  expect(back).toBeLessThan(5); // and the rest was dropped at the bound
});
