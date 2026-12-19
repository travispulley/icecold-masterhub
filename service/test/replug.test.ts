import { afterEach, expect, test } from "bun:test";
import { boot, until, type Harness } from "./harness";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

/** The report ids of the GETs an attachment has been sent, in order, in hex. */
const gets = (id: string) => h.fake.received(id).filter((r) => r.type === "get").map((r) => r.bytes[0].toString(16));

test("a Dial of a serial already seen gets no firmware GET when it joins again; its joined line gives the version read at its first join", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.unplug("dial");
  await c.next((m) => m.type === "module" && !m.present);
  const id = h.fake.plug("dial"); // the same serial on a new attachment: a replug, or the Transport reopening the node
  await c.next((m) => m.type === "module" && m.module === "dial" && m.present);
  expect(gets(id)).toEqual(["4b"]);
  expect(h.fake.mode("dial")).toBe("software");
  expect(h.logs.filter((l) => l.startsWith("joined dial "))).toEqual(Array(2).fill("joined dial serial=FAKE-dial firmware=01.00.04.00"));
});

test("a Dial with a serial not seen before gets its own firmware GET, and a name of its own: the first Dial's name stays its own", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.unplug("dial");
  await c.next((m) => m.type === "module" && !m.present);
  const id = h.fake.plug("dial", "SECOND");
  await c.next((m) => m.type === "module" && m.module === "dial2" && m.present);
  expect(gets(id)).toEqual(["4b", "48"]);
  expect(h.logs).toContain("joined dial2 serial=SECOND firmware=01.00.04.00");
  const { modules } = (await h.client()).hello;
  expect(modules.dial).toMatchObject({ present: false, serial: "FAKE-dial" });
  expect(modules.dial2).toMatchObject({ present: true, serial: "SECOND" });
});

test("unplugging releases held Controls, announces left, keeps state", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.input("key", "01 34 11 00 02 0f 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00");
  await c.next((m) => m.type === "key");
  h.fake.unplug("key");
  expect(await c.next()).toEqual({ type: "key", module: "key", index: 4, down: false });
  expect(await c.next()).toMatchObject({ type: "module", module: "key", present: false });
  expect(h.logs).toContain("left key serial=FAKE-key");
  const later = (await h.client()).hello.modules.key;
  expect(later.present).toBe(false);
  expect(later.keys.every((k) => !k.down)).toBe(true);
});

test("a write to an absent Module is held, echoed, and applied before it is announced", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.unplug("knob");
  await c.next((m) => m.type === "module");
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff0000" });
  expect((await c.next((m) => m.type === "light")).colour).toBe("#ff0000");
  const id = h.fake.plug("knob");
  const announced = await c.next((m) => m.type === "module" && m.present);
  expect(h.fake.lights("knob")[1]).toEqual({ colour: "#ff0000", brightness: 4, effect: "off" });
  expect(Math.max(...h.fake.received(id).map((r) => r.at))).toBeLessThan(c.when(announced));
});

test("a replugged Key module gets software mode, its brightness and its composed picture back", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "screen", module: "key", brightness: 66 });
  c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, [0, 200, 0]));
  c.image({ type: "image", module: "key", index: 2 }, await solidPng(72, 72, [200, 0, 0]));
  for (let i = 0; i < 3; i++) await c.next((m) => m.type === "screen" || m.type === "image");
  h.fake.unplug("key");
  await c.next((m) => m.type === "module" && !m.present);
  h.fake.plug("key");
  await c.next((m) => m.type === "module" && m.present);
  expect(h.fake.mode("key")).toBe("software");
  expect(h.fake.brightness("key")).toBe(66);
  const img = await decodeRgb(h.fake.images("panel").at(-1)!);
  expect(near(pixel(img, 203 + 36, 1 + 36), [200, 0, 0])).toBe(true);
  expect(near(pixel(img, 140, 136), [0, 200, 0])).toBe(true); // a Key with no image shows the Whole-panel image
  expect(near(pixel(img, 190, 90), [0, 0, 0])).toBe(true);     // and the void is black
});

test("a Fader module that rejoins reports moved Faders before it is announced", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.unplug("fader");
  await c.next((m) => m.type === "module");
  h.fake.setFaderPositions([10, 0, 0, 0, 0]);
  h.fake.plug("fader");
  expect(await c.next()).toEqual({ type: "fader", module: "fader", index: 0, at: 10 });
  expect(await c.next()).toMatchObject({ type: "module", module: "fader", present: true });
});

test("unplug during the software-mode wait: no announce, no crash, a replug works", async () => {
  h = await boot({ timings: { softwareModeWaitMs: 120 } }); await h.joined();
  const c = await h.client();
  h.fake.unplug("dial");
  await c.next((m) => m.type === "module");
  h.fake.plug("dial");
  await Bun.sleep(30);
  h.fake.unplug("dial");
  expect((await c.collect(250)).filter((m) => m.type === "module" && m.present)).toEqual([]);
  h.fake.plug("dial");
  await c.next((m) => m.type === "module" && m.module === "dial" && m.present, 1000);
  expect(h.fake.mode("dial")).toBe("software");
});

test("unplug during a slow picture write leaves the rest working", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.slowWrites("key", 200);
  c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, [0, 0, 200]));
  await c.next((m) => m.type === "image");
  await Bun.sleep(50);
  h.fake.unplug("key");
  c.send({ type: "light", module: "base", colour: "#00ff00" });
  await c.next((m) => m.type === "light");
  await until(() => h.fake.lights("base")[0].colour === "#00ff00");
  h.fake.slowWrites("key", 0);
  h.fake.plug("key");
  await c.next((m) => m.type === "module" && m.module === "key" && m.present);
});

// --- The join window: between a Module attaching and being announced ---

test("a light write that lands while a Module is joining is applied before it is announced", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.unplug("knob");
  await c.next((m) => m.type === "module");
  const id = h.fake.plug("knob");
  h.fake.slowWrites("knob", 60);
  await until(() => h.fake.received(id).some((r) => r.type === "output")); // attached, the restore is going out
  c.send({ type: "light", module: "knob", index: 2, colour: "#0000ff" });
  await c.next((m) => m.type === "light");
  await c.next((m) => m.type === "module" && m.present);
  expect(h.fake.lights("knob")[2].colour).toBe("#0000ff");
});

test("a picture written while a Key module is joining is on its Screen before it is announced", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.unplug("key");
  await c.next((m) => m.type === "module");
  const id = h.fake.plug("key");
  h.fake.slowWrites("key", 60);
  await until(() => h.fake.received(id).some((r) => r.type === "output")); // attached, the restore picture is going out
  c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, [0, 0, 200]));
  await c.next((m) => m.type === "image");
  await c.next((m) => m.type === "module" && m.present);
  expect(near(pixel(await decodeRgb(h.fake.images("panel").at(-1)!), 140, 136), [0, 0, 200])).toBe(true);
});

test("a Fader that moves while the Fader module is joining is reported once, as it moved", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.unplug("fader");
  await c.next((m) => m.type === "module");
  h.fake.setFaderPositions([10, 20, 0, 0, 0]); // what GET 33 will say: Fader 0 has moved on since
  h.fake.plug("fader");
  h.fake.input("fader", "01 2a 07 00 02 05 32 00 00 00 00"); // Fader 0 at 50
  const seen = (await c.collect(100)).filter((m) => m.type === "fader" || m.type === "module");
  expect(seen).toEqual([
    { type: "fader", module: "fader", index: 0, at: 50 },
    { type: "fader", module: "fader", index: 1, at: 20 },
    expect.objectContaining({ type: "module", module: "fader", present: true }),
  ]);
  const faders = (await h.client()).hello.modules.fader.faders;
  expect(faders.map((f) => f.at)).toEqual([50, 20, 0, 0, 0]);
});

test("a Key report during the join is dropped; after the announce one is read against released Keys", async () => {
  h = await boot({ timings: { softwareModeWaitMs: 100 } }); await h.joined();
  const c = await h.client();
  h.fake.unplug("key");
  await c.next((m) => m.type === "module");
  h.fake.plug("key");
  const key4down = "01 34 11 00 02 0f 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00";
  h.fake.input("key", key4down); // inside the software-mode wait
  const during = (await h.client()).hello.modules.key;
  expect(during.present).toBe(false);
  expect(during.keys[4].down).toBe(false); // never present: false with a Key down
  await c.next((m) => m.type === "module" && m.present);
  expect(c.inbox.filter((m) => m.type === "key")).toEqual([]);
  h.fake.input("key", key4down); // the same snapshot after the announce is news
  expect(await c.next((m) => m.type === "key")).toEqual({ type: "key", module: "key", index: 4, down: true });
});

test("a Fader module whose GET 33 gets no answer is announced with the held positions", async () => {
  h = await boot({ fake: { faderPositions: [10, 20, 30, 40, 50] } }); await h.joined();
  const c = await h.client();
  h.fake.unplug("fader");
  await c.next((m) => m.type === "module");
  h.fake.setFaderPositions([90, 90, 90, 90, 90]);
  h.fake.noAnswer(0x33);
  h.fake.plug("fader");
  expect(await c.next((m) => m.type === "module" || m.type === "fader")).toMatchObject({ type: "module", module: "fader", present: true });
  expect(h.logs).toContainEqual(expect.stringMatching(/^could not read the Fader positions serial=FAKE-fader: .*did not answer GET 33; keeping the held ones$/));
  expect((await h.client()).hello.modules.fader.faders.map((f) => f.at)).toEqual([10, 20, 30, 40, 50]);
  expect(h.fake.lights("fader")).toEqual(Array(5).fill({ colour: "#ffffff", brightness: 10, effect: "static" }));
});

test("an unplug during a join says nothing: no joined, no could-not-join, no left", async () => {
  h = await boot({ timings: { softwareModeWaitMs: 100 } }); await h.joined();
  const c = await h.client();
  const before = h.logs.length;
  h.fake.unplug("dial");
  await c.next((m) => m.type === "module");
  h.fake.plug("dial");
  await Bun.sleep(20);
  h.fake.unplug("dial");
  await Bun.sleep(200);
  expect(h.logs.slice(before)).toEqual(["left dial serial=FAKE-dial"]);
});

test("a stop while the software-mode SET is still in flight hands the Module back", async () => {
  h = await boot({ fake: { modules: [] } });
  const orig = h.fake.setFeature.bind(h.fake);
  h.fake.setFeature = async (id, r) => { const x = await orig(id, r); if (r[1] === 0x3a && r[2] === 1) await Bun.sleep(100); return x; };
  const id = h.fake.plug("key");
  await until(() => h.fake.received(id).some((r) => r.type === "set"));
  expect(h.fake.mode("key")).toBe("software");
  await h.service.stop();
  expect(h.fake.mode("key")).toBe("hardware");
});
