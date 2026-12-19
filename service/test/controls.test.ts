import { afterEach, expect, test } from "bun:test";
import { boot, FAST, statusWith, until, type Harness } from "./harness";
import { startService } from "../src/service";
import { FakeMasterHub } from "../src/simulated/fake-masterhub";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

test("hello lists every Module with defaults and the Faders where they sit", async () => {
  h = await boot({ fake: { faderPositions: [3, 50, 100, 0, 7] } });
  await h.joined();
  const { hello } = await h.client();
  expect(hello.protocol).toBe(1);
  expect(hello.modules.fader.faders.map((f) => f.at)).toEqual([3, 50, 100, 0, 7]);
  expect(hello.modules.key).toMatchObject({ present: true, screen: { brightness: 40, panel: null } });
  expect(hello.modules.key.keys.map(({ down, image }) => ({ down, image }))).toEqual(Array(15).fill({ down: false, image: null }));
  expect(hello.modules.knob.knobs[2]).toEqual({ down: false, light: { colour: "#ffffff", brightness: 4, effect: "off" } });
  expect(hello.modules.dial).toMatchObject({ present: true, kind: "dial", down: false, screen: { brightness: 40, image: null } });
  expect(hello.modules.base.light).toEqual({ colour: "#ffffff", brightness: 10, effect: "static" });
});

test("replays the walk capture as glossary events", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const walk = (await Bun.file(`${import.meta.dir}/fixtures/walk.jsonl`).text()).trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.kind === "in");
  for (const r of walk) h.fake.input(r.module, r.hex);
  const ev = await c.collect(150);
  const of = (t: string, f: string) => ev.filter((m) => m.type === t && f in m);
  expect(of("key", "down")).toEqual([...Array(15).keys()].flatMap((index) => [{ type: "key", module: "key", index, down: true }, { type: "key", module: "key", index, down: false }]));
  expect(of("fader", "at")).toHaveLength(205);
  expect(of("fader", "at").slice(0, 4).map((m) => [m.index, m.at])).toEqual([[2, 4], [2, 5], [2, 4], [2, 5]]);
  for (const i of [0, 1, 2, 3, 4]) {
    const at = of("fader", "at").filter((m) => m.index === i).map((m) => m.at);
    expect([Math.min(...at), Math.max(...at)]).toEqual([0, 100]);
  }
  expect(of("knob", "clicks").map((m) => [m.index, m.clicks])).toEqual([[2, 1], [2, 1], [2, -1], [2, -1], [1, 1], [1, 1], [1, -1], [1, -1], [0, 1], [0, 1], [0, -1], [0, -1]]);
  expect(of("knob", "down").map((m) => [m.index, m.down])).toEqual([[2, true], [2, false], [1, true], [1, false], [0, true], [0, false]]);
  expect(of("dial", "clicks").map((m) => m.clicks)).toEqual([1, 1, -1, -1]);
  expect(of("dial", "down").map((m) => m.down)).toEqual([true, false, true, false]);
});

test("the Base's tilt report never becomes a message", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  h.fake.input("base", "01 2b 01 00 00");
  expect(await c.collect(60)).toEqual([]);
});

test("every Client gets every event, and a new Client's hello has the live state", async () => {
  h = await boot();
  await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  h.fake.input("key", "01 34 11 00 02 0f 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00");
  for (const c of [a, b]) expect(await c.next((m) => m.type === "key")).toEqual({ type: "key", module: "key", index: 3, down: true });
  expect((await h.client()).hello.modules.key.keys[3].down).toBe(true);
});

test("a Control event with no Client connected is dropped, and the state still updates", async () => {
  h = await boot();
  await h.joined();
  h.fake.input("dial", "01 44 03 00 04 01 01");
  expect((await h.client()).hello.modules.dial.down).toBe(true);
});

test("input from a Module that reports the serial of one already attached is dropped", async () => {
  h = await boot();
  await h.joined();
  const copy = h.fake.plug("key"); // the same serial as the Key module that is attached: ignored
  await until(() => h.logs.includes("ignored key serial=FAKE-key: key is attached and reports the same serial"));
  expect(h.fake.received(copy)).toEqual([]);
  const c = await h.client();
  h.fake.input("key", "01 34 11 00 02 0f 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00"); // the first Module
  expect((await c.next((m) => m.type === "key")).index).toBe(0);
  h.fake.input(copy, "01 34 11 00 02 0f 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00");
  expect(await c.collect(60)).toEqual([]);
});

test("listens on 127.0.0.1 only", async () => {
  h = await boot();
  expect(h.service.hostname).toBe("127.0.0.1");
});

test("refuses a WebSocket from another origin, accepts its own and none", async () => {
  h = await boot();
  await h.joined();
  await expect(h.client({ origin: "https://example.com" })).rejects.toThrow();
  await h.client({ origin: `http://127.0.0.1:${h.service.port}` });
  await h.client({ origin: `http://localhost:${h.service.port}` });
  await h.client();
});

test("a second Service on a taken port touches no Module", async () => {
  h = await boot();
  await h.joined();
  const other = new FakeMasterHub({ timings: FAST });
  await expect(startService({ transport: other, port: h.service.port, timings: FAST, log() {} })).rejects.toThrow();
  await Bun.sleep(50);
  const touched = (["base", "key", "fader", "knob", "dial"] as const).flatMap((k) => { try { return other.received(k); } catch { return []; } }); // no such Module: it was never even attached
  expect(touched).toEqual([]);
});

test("answers 403 to any request whose Host is not 127.0.0.1 or localhost on our port (DNS rebinding)", async () => {
  h = await boot();
  await h.joined();
  const port = h.service.port;
  for (const host of [`evil.example:${port}`, "evil.example", `127.0.0.1:${port + 1}`, "127.0.0.1"]) {
    expect(await statusWith(port, host, "/image/key/panel")).toContain("403");
    expect(await statusWith(port, host, "/")).toContain("403");
    expect(await statusWith(port, host, "/ws", true)).toContain("403");
  }
  // our own names keep working: an upgrade, an image path (404 only because the picture is black), a client
  expect(await statusWith(port, `127.0.0.1:${port}`, "/image/key/panel")).toContain("404");
  expect(await statusWith(port, `localhost:${port}`, "/image/key/panel")).toContain("404");
  expect(await statusWith(port, `localhost:${port}`, "/ws", true)).toContain("101");
  expect((await h.http("/image/key/panel")).status).toBe(404);
  await h.client();
});
