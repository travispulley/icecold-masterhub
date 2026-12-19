import { afterEach, expect, test } from "bun:test";
import { boot, until, type Harness } from "./harness";
import { inspectJpeg } from "../src/simulated/jpeg-shape";
import { decodeRgb } from "./jpeg-shape";
import { hex } from "../src/protocol/reports";

let h: Harness;
afterEach(async () => { await h?.stop(); expect(h.fake.violations).toEqual([]); });

const white10 = { colour: "#ffffff", brightness: 10, effect: "static" as const };

test("joins all five Modules with software mode, held brightness, black pictures and default Lighting", async () => {
  h = await boot();
  await h.joined();
  expect(h.fake.mode("key")).toBe("software");
  expect(h.fake.mode("dial")).toBe("software");
  expect(h.fake.brightness("key")).toBe(40);
  expect(h.fake.brightness("dial")).toBe(40);
  for (const [target, w, hgt] of [["panel", 480, 272], ["dial", 240, 240]] as const) {
    const first = h.fake.images(target)[0];
    expect(inspectJpeg(first)).toMatchObject({ width: w, height: hgt });
    expect(Math.max(...(await decodeRgb(first)).data)).toBeLessThan(16);
  }
  expect(h.fake.lights("base")).toEqual([white10]);
  expect(h.fake.lights("fader")).toEqual(Array(5).fill(white10));
  expect(h.fake.lights("knob")).toEqual(Array(3).fill({ colour: "#ffffff", brightness: 4, effect: "off" }));
  expect(h.fake.received("fader").some((r) => r.type === "get" && r.bytes[0] === 0x33)).toBe(true);
  expect(h.fake.received("key").some((r) => r.type === "output" && r.bytes[1] === 0x36)).toBe(false);
});

test("equal Lights fold into one report and the Knob module goes dark first", async () => {
  h = await boot();
  await h.joined();
  const lighting = (k: "fader" | "knob") => h.fake.received(k).filter((r) => r.type === "output");
  expect(lighting("fader").map((r) => r.bytes[3])).toEqual([0xff, 0xff, 0xff]);
  expect(hex(lighting("knob")[0].bytes, 6)).toBe("02 2c 02 ff 00 00");
});

test("logs each Module joining with serial and firmware", async () => {
  h = await boot();
  await h.joined();
  expect(h.logs).toContain("joined base serial=FAKE-base firmware=01.00.05.00");
  expect(h.logs).toContain("joined dial serial=FAKE-dial firmware=01.00.04.00");
  expect(h.logs).toContain("joined key serial=FAKE-key");
});

/** The feature reports an attachment (or the earliest of a kind) received, in order: a SET as its first three bytes, a GET as its report id. */
const features = (kindOrId: string) => h.fake.received(kindOrId).filter((r) => r.type !== "output").map((r) => hex(r.bytes, r.type === "get" ? 1 : 3));

test("a Dial's first join keeps its sequence: software mode, the wait, the geometry GET, then the firmware GET", async () => {
  h = await boot();
  await h.joined();
  expect(features("dial").slice(0, 3)).toEqual(["03 49 01", "4b", "48"]);
  expect(features("key").slice(0, 2)).toEqual(["03 3a 01", "3b"]); // the Key's version is never read
});

/** Makes the fake's Dial answer its firmware GET (`48`) with no bytes, as hidraw hands back an unanswered GET, until the returned function is called. */
function emptyFirmwareReplies(): () => void {
  const get = h.fake.getFeature.bind(h.fake);
  let empty = true;
  h.fake.getFeature = async (id, reportId) => {
    const reply = await get(id, reportId);
    if (reportId !== 0x48 || !empty) return reply;
    const none = new Uint8Array(32);
    none[0] = 0x48;
    return none;
  };
  return () => { empty = false; };
}

test("a Dial whose firmware GET comes back empty is never sent it again: a log line, and its version shown as unknown", async () => {
  h = await boot({ fake: { modules: [] } });
  const answerAgain = emptyFirmwareReplies();
  const c = await h.client();
  const first = h.fake.plug("dial");
  await c.next((m) => m.type === "module" && m.present);
  expect(features(first).filter((f) => f.length === 2)).toEqual(["4b", "48"]);
  expect(h.logs).toContain("dial serial=FAKE-dial: no firmware version in the reply");
  answerAgain(); // even a Dial that would answer now is not asked again
  h.fake.unplug("dial");
  await c.next((m) => m.type === "module" && !m.present);
  const again = h.fake.plug("dial"); // a fresh join of the same serial
  await c.next((m) => m.type === "module" && m.present);
  expect(features(again).filter((f) => f.length === 2)).toEqual(["4b"]);
  expect(h.logs.filter((l) => l.startsWith("joined dial "))).toEqual(Array(2).fill("joined dial serial=FAKE-dial firmware=unknown"));
  expect(h.logs.filter((l) => l.includes("no firmware version"))).toHaveLength(1);
});

test("hands back the Key and Dial modules on stop, and reads nothing after", async () => {
  h = await boot();
  await h.joined();
  await h.service.stop();
  for (const k of ["key", "dial"] as const) {
    expect(h.fake.mode(k)).toBe("hardware");
    expect(h.fake.received(k).at(-1)!.type).toBe("set");
  }
  expect(h.logs).toContain("handed back");
});

test("a Key module with other geometry is handed back and left alone", async () => {
  h = await boot({ fake: { geometry: { key: "3b 0b 14 02 05 0a e0 01 10 01 01 48 48" } } });
  await h.joined(4);
  await until(() => h.logs.some((l) => l.startsWith("ignored key serial=FAKE-key geometry")));
  expect(h.fake.mode("key")).toBe("hardware");
  expect(h.fake.images("panel")).toEqual([]);
});

test("a join that finishes while the Service is stopping is not announced", async () => {
  h = await boot({ fake: { modules: [] } });
  const c = await h.client();
  const id = h.fake.plug("knob");
  h.fake.slowWrites("knob", 300); // the default Lighting is still going out when the stop begins
  await until(() => h.fake.received(id).some((r) => r.type === "output"));
  await h.service.stop();
  expect(h.logs.filter((l) => l.startsWith("joined "))).toEqual([]);
  expect(c.inbox.filter((m) => m.type === "module")).toEqual([]);
});

test("a second Module of a kind is joined as the first is, under a name of its own", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const second = h.fake.plug("dial", "SECOND");
  expect(await c.next((m) => m.type === "module")).toMatchObject({ type: "module", module: "dial2", present: true, kind: "dial", serial: "SECOND", hub: "base" });
  expect(h.logs).toContain("joined dial2 serial=SECOND firmware=01.00.04.00");
  // The same sequence as the first Dial's: software mode, then after its wait the geometry and the one firmware read, the
  // brightness, and the picture.
  const first = h.fake.received("FAKE-dial").filter((r) => r.type !== "output").map((r) => [r.type, r.bytes[0], r.bytes[1], r.bytes[2]]);
  expect(h.fake.received(second).filter((r) => r.type !== "output").map((r) => [r.type, r.bytes[0], r.bytes[1], r.bytes[2]])).toEqual(first);
  expect(h.fake.mode(second)).toBe("software");
  expect(h.fake.images(second).length).toBe(1);
});
