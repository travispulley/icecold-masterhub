import { afterEach, expect, test } from "bun:test";
import { boot, until, type Harness } from "./harness";
import { solidPng } from "./jpeg-shape";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

test("a light write is echoed to every Client, id only to the writer, and reaches the Light", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  a.send({ type: "light", module: "knob", index: 1, colour: "#FF2200", id: "c17" });
  const full = { type: "light", module: "knob", index: 1, colour: "#ff2200", brightness: 4, effect: "off" };
  expect(await a.next((m) => m.type === "light")).toEqual({ ...full, id: "c17" });
  expect(await b.next((m) => m.type === "light")).toEqual(full);
  await until(() => h.fake.lights("knob")[1].colour === "#ff2200");
});

test("a write to every Light on a Module echoes each Light and sends one ff report", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const before = h.fake.received("fader").length;
  c.send({ type: "light", module: "fader", colour: "#00ff00" });
  const echoes = await Promise.all([0, 1, 2, 3, 4].map(() => c.next((m) => m.type === "light")));
  expect(echoes.map((m) => m.index)).toEqual([0, 1, 2, 3, 4]);
  await until(() => h.fake.lights("fader").every((l) => l.colour === "#00ff00"));
  expect(h.fake.received("fader").slice(before).map((r) => r.bytes[3])).toEqual([0xff]);
});

test("a write to every Light on a Module sends one ff report per property, even where a Light already holds the value", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "fader", index: 2, colour: "#00ff00", brightness: 30 });
  await until(() => h.fake.lights("fader")[2].colour === "#00ff00" && h.fake.lights("fader")[2].brightness === 30);
  await h.quiet();
  const before = h.fake.received("fader").length;
  c.send({ type: "light", module: "fader", colour: "#00ff00", brightness: 30 });
  await until(() => h.fake.lights("fader").every((l) => l.colour === "#00ff00" && l.brightness === 30));
  await h.quiet();
  // brightness (2e), then colour (2d), each to every Light at once: the Lights change together and an Effect stays in step
  expect(h.fake.received("fader").slice(before).map((r) => [r.bytes[1], r.bytes[3]])).toEqual([[0x2e, 0xff], [0x2d, 0xff]]);
});

test("rapid writes to one Light are all echoed, newest wins, within the rate", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const before = h.fake.received("knob").length;
  for (let i = 0; i < 20; i++) c.send({ type: "light", module: "knob", index: 0, brightness: 10 + i });
  expect((await c.collect(100)).filter((m) => m.type === "light")).toHaveLength(20);
  await until(() => h.fake.lights("knob")[0].brightness === 29);
  expect(h.fake.received("knob").length - before).toBeLessThan(20);
});

test("Screen brightness reaches the Module and is echoed", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "screen", module: "key", brightness: 55 });
  expect(await c.next((m) => m.type === "screen")).toEqual({ type: "screen", module: "key", brightness: 55, void: "black" });
  await until(() => h.fake.brightness("key") === 55);
});

test("unknown fields are ignored", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "base", colour: "#123456", later: true });
  expect((await c.next((m) => m.type === "light")).colour).toBe("#123456");
});

test("a write to a Module that is not present is held and echoed, not sent", async () => {
  h = await boot({ fake: { modules: ["base", "key", "fader", "dial"] } }); await h.joined(4);
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 2, colour: "#0000ff" });
  expect((await c.next((m) => m.type === "light")).colour).toBe("#0000ff");
  await h.quiet();
  expect((await h.client()).hello.modules.knob.knobs[2].light.colour).toBe("#0000ff");
});

for (const [why, msg, code] of [
  ["not JSON", "not json", "bad-message"], ["no type", {}, "bad-message"], ["unknown type", { type: "bogus" }, "bad-message"],
  ["a JSON array", [1, 2], "bad-message"],
  ["image as text", { type: "image", module: "dial" }, "bad-message"],
  ["no Lights on the Key module", { type: "light", module: "key", colour: "#ffffff" }, "bad-value"],
  ["index on the Base", { type: "light", module: "base", index: 0, colour: "#ffffff" }, "bad-value"],
  ["Fader 5", { type: "light", module: "fader", index: 5, colour: "#ffffff" }, "bad-value"],
  ["nothing to set", { type: "light", module: "knob", index: 1 }, "bad-value"],
  ["short colour", { type: "light", module: "base", colour: "#ff22" }, "bad-value"],
  ["named colour", { type: "light", module: "base", colour: "red" }, "bad-value"],
  ["brightness 0", { type: "light", module: "base", brightness: 0 }, "bad-value"],
  ["brightness 101", { type: "screen", module: "dial", brightness: 101 }, "bad-value"],
  ["brightness 40.5", { type: "screen", module: "dial", brightness: 40.5 }, "bad-value"],
  ["brightness as text", { type: "screen", module: "dial", brightness: "40" }, "bad-value"],
  ["unknown effect", { type: "light", module: "base", effect: "disco" }, "bad-value"],
  ["Screen on the Fader module", { type: "screen", module: "fader", brightness: 40 }, "bad-value"],
  ["numeric id", { type: "light", module: "base", colour: "#ffffff", id: 5 }, "bad-value"],
] as const) {
  test(`${why}: ${code} to the writer only, nothing changes`, async () => {
    h = await boot(); await h.joined();
    const [a, b] = [await h.client(), await h.client()];
    const total = () => (["base", "key", "fader", "knob", "dial"] as const).reduce((n, k) => n + h.fake.received(k).length, 0);
    const sent = total();
    const sentMsg = typeof msg === "string" || Array.isArray(msg) || "id" in msg ? msg : { ...msg, id: "e1" };
    a.send(sentMsg as object | string);
    const err = await a.next((m) => m.type === "error");
    expect(err.code).toBe(code);
    expect(err.id).toBe(typeof sentMsg === "object" && !Array.isArray(sentMsg) && (sentMsg as any).id === "e1" ? "e1" : undefined);
    expect(await b.collect(50)).toEqual([]);
    expect(total()).toBe(sent);
    expect({ ...(await h.client()).hello, clock: 0 }).toEqual({ ...b.hello, clock: 0 }); // but for the shared clock, which each hello reads when it is made
  });
}

test("a write still queued when the Service stops is not applied: no echo and no undo step reach a Client still connected", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const set = h.fake.setFeature.bind(h.fake);
  h.fake.setFeature = async (id, r) => { await set(id, r); if ((r[1] === 0x3a || r[1] === 0x49) && r[2] === 0) await Bun.sleep(400); }; // a slow hand-back keeps the stop, and the server, going
  c.image({ type: "image", module: "dial" }, await solidPng(8000, 8000, [220, 0, 0])); // tens of ms to fit
  c.send({ type: "light", module: "knob", index: 1, colour: "#0000ff" }); // queued behind the picture
  c.send("not json"); // refused at once, so its error proves both were taken
  expect((await c.next((m) => m.type === "error")).code).toBe("bad-message");
  expect(c.inbox.filter((m) => m.type !== "history")).toEqual([]); // the picture and the write still wait
  const stopping = h.service.stop();
  await until(() => h.logs.includes("handed back"), 2000); // by now the picture is fitted and the queued write has had its turn
  expect(c.inbox.filter((m) => m.type === "light" || m.type === "image" || m.type === "history")).toEqual([]);
  await stopping;
});
