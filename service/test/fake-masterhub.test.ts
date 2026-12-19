import { expect, test } from "bun:test";
import { lieOf, overlap, PADS, type Cells } from "../src/lie";
import type { Kind } from "../src/messages";
import { FakeMasterHub, type FakeOptions } from "../src/simulated/fake-masterhub";
import { FAST, WAKE_CLEAR_MS } from "./harness";
import { makeTestJpeg } from "./jpeg-shape";
import { brightnessReport, busTimeOf, busTimeReport, commitReport, imageReports, lightReport, modeReport, sourceReport, timelineReport } from "../src/protocol/reports";

const bytes = (s: string, len: number) => { const b = new Uint8Array(len); s.split(" ").forEach((x, i) => (b[i] = parseInt(x, 16))); return b; };
async function started(o: FakeOptions = {}) {
  const fake = new FakeMasterHub({ timings: FAST, wakeClearMs: WAKE_CLEAR_MS, ...o });
  const ids: Record<string, string> = {};
  fake.start({ joined: (m) => (ids[m.kind] = m.id), left() {}, input() {} });
  await Bun.sleep(0);
  return { fake, ids };
}

test("accepts the Service's allow list and shows what it was told", async () => {
  const { fake, ids } = await started();
  await fake.write(ids.knob, [lightReport("knob", "all", "effect", "off")]);
  await Bun.sleep(FAST.lightIntervalMs);
  await fake.write(ids.knob, [lightReport("knob", 1, "colour", "#ff2200")]);
  expect(fake.lights("knob").map((l) => l.effect)).toEqual(["off", "off", "off"]);
  expect(fake.lights("knob")[1].colour).toBe("#ff2200");
  await fake.setFeature(ids.dial, modeReport("dial", true));
  await Bun.sleep(FAST.softwareModeWaitMs);
  expect((await fake.getFeature(ids.dial, 0x4b))[0]).toBe(0x4b);
  await fake.setFeature(ids.dial, brightnessReport("dial", 40));
  await fake.write(ids.dial, imageReports("dial", await makeTestJpeg(240, 240)));
  expect(fake.brightness("dial")).toBe(40);
  expect(fake.images("dial")).toHaveLength(1);
  expect(fake.violations).toEqual([]);
});

test("the builders match protocol.md byte for byte", () => {
  expect([...lightReport("knob", 1, "colour", "#ff2200").subarray(0, 8)]).toEqual([0x02, 0x2d, 0x02, 0x01, 0xff, 0x22, 0x00, 0x00]);
  expect([...lightReport("fader", "all", "effect", "static").subarray(0, 6)]).toEqual([0x02, 0x2c, 0x01, 0xff, 0x01, 0x00]);
  expect([...lightReport("base", 0, "brightness", 10).subarray(0, 5)]).toEqual([0x02, 0x2e, 0x00, 0x00, 0x0a]);
  expect([...modeReport("key", true).subarray(0, 3)]).toEqual([0x03, 0x3a, 0x01]);
  expect([...brightnessReport("dial", 40).subarray(0, 3)]).toEqual([0x03, 0x44, 0x28]);
  expect(() => brightnessReport("key", 0)).toThrow();
});

test("image reports are 320 bytes with chunk number, length, index and last flag", async () => {
  const jpeg = await makeTestJpeg(480, 272);
  const r = imageReports("key", jpeg);
  expect(r.every((x) => x.length === 320)).toBe(true);
  expect(r.length).toBe(Math.ceil(jpeg.length / 312));
  expect([...r[0].subarray(0, 8)]).toEqual([0x02, 0x35, 0, 0, 0x38, 0x01, 0, r.length === 1 ? 1 : 0]);
  expect(r.at(-1)![7]).toBe(1);
});

test("a GET to the Key module in hardware mode wedges it", async () => {
  const { fake, ids } = await started();
  await fake.getFeature(ids.key, 0x3b).catch(() => {});
  expect(fake.violations).toEqual([expect.stringContaining("lockup")]);
  await fake.setFeature(ids.key, modeReport("key", true));
  expect(fake.mode("key")).toBe("hardware");
  expect(fake.wedged("key")).toBe(true);
  fake.unplug("key"); fake.plug("key");
  expect(fake.wedged("key")).toBe(false);
});

test("a suspend drops the Key and Dial modules to hardware mode with no picture, and a GET before software mode wedges again", async () => {
  const fake = new FakeMasterHub({ timings: FAST, wakeClearMs: WAKE_CLEAR_MS });
  const ids: Record<string, string> = {}, heard: string[] = [];
  fake.start({ joined: (m) => { ids[m.kind] = m.id; heard.push(`joined ${m.kind}`); }, left: (id) => heard.push(`left ${id}`), input() {} });
  await Bun.sleep(0);
  for (const k of ["key", "dial"] as const) await fake.setFeature(ids[k], modeReport(k, true));
  await Bun.sleep(FAST.softwareModeWaitMs);
  await fake.write(ids.dial, imageReports("dial", await makeTestJpeg(240, 240)));
  heard.length = 0;
  fake.suspend();
  expect(fake.images("dial")).toEqual([]); // lost at once
  await Bun.sleep(WAKE_CLEAR_MS + 5);
  expect([fake.mode("key"), fake.mode("dial")]).toEqual(["hardware", "hardware"]); // once the firmware has noticed the bus
  expect(heard).toEqual([]); // no leave, no join
  await fake.write(ids.dial, imageReports("dial", await makeTestJpeg(240, 240)));
  expect(fake.images("dial")).toEqual([]); // the firmware drops output reports in hardware mode
  expect(fake.violations).toEqual([]);
  await fake.getFeature(ids.key, 0x3b).catch(() => {});
  expect(fake.violations).toEqual([expect.stringContaining("lockup")]);
});

test("in hardware mode a Screen takes no picture or brightness, and what is sent to it is still refereed", async () => {
  const { fake, ids } = await started();
  await fake.write(ids.dial, imageReports("dial", await makeTestJpeg(240, 240)));
  await fake.setFeature(ids.dial, brightnessReport("dial", 40));
  expect(fake.images("dial")).toEqual([]);
  expect(fake.brightness("dial")).toBeUndefined(); // the firmware drops every SET but the mode SET in hardware mode
  expect(fake.violations).toEqual([]);
  await fake.write(ids.dial, imageReports("dial", await makeTestJpeg(200, 200)));
  await fake.write(ids.key, [imageReports("key", await makeTestJpeg(480, 272))[1]]); // chunk 1 first
  expect(fake.violations).toEqual([expect.stringContaining("jpeg not of the proven shape"), expect.stringContaining("out of order")]);
});

test("a wake clears software mode wakeClearMs after it, undoing a software-mode SET sent sooner, and a 48 GET then wedges", async () => {
  const { fake, ids } = await started();
  await fake.setFeature(ids.dial, modeReport("dial", true));
  await Bun.sleep(FAST.softwareModeWaitMs);
  fake.suspend();
  await fake.setFeature(ids.dial, modeReport("dial", true)); // before the firmware has noticed the bus again
  expect(fake.mode("dial")).toBe("software");
  await Bun.sleep(WAKE_CLEAR_MS + 5);
  expect(fake.mode("dial")).toBe("hardware");
  await fake.getFeature(ids.dial, 0x48).catch(() => {});
  expect(fake.violations).toEqual([expect.stringMatching(/^dial: lockup: .* 48 00 /)]);
});

test("after a suspend, a GET other than the geometry GET before the next software-mode SET is a violation, even before the firmware's clear", async () => {
  const { fake, ids } = await started();
  for (const k of ["key", "dial"] as const) await fake.setFeature(ids[k], modeReport(k, true));
  await Bun.sleep(FAST.softwareModeWaitMs);
  fake.suspend();
  expect(fake.mode("dial")).toBe("software"); // the firmware has not noticed the bus yet
  await fake.getFeature(ids.dial, 0x4b); // answered in either mode
  await fake.getFeature(ids.key, 0x3b);
  expect(fake.violations).toEqual([]);
  await fake.getFeature(ids.dial, 0x48).catch(() => {});
  expect(fake.violations).toEqual([expect.stringMatching(/^dial: after a suspend: GET before software mode was sent again 48 00 /)]);
  await Bun.sleep(WAKE_CLEAR_MS + 5); // past the clear: hardware mode
  await fake.setFeature(ids.dial, modeReport("dial", true)); // software mode again, which ends the rule
  await Bun.sleep(FAST.softwareModeWaitMs);
  await fake.getFeature(ids.dial, 0x48);
  expect(fake.violations).toHaveLength(1);
});

test("a picture cut off by a sleep is not shown, and the rest of it, sent in order, is not out of order", async () => {
  const { fake, ids } = await started();
  await fake.setFeature(ids.key, modeReport("key", true));
  await Bun.sleep(FAST.softwareModeWaitMs);
  const chunks = imageReports("key", await makeTestJpeg(480, 272));
  await fake.write(ids.key, chunks.slice(0, 1));
  fake.suspend();
  await fake.write(ids.key, chunks.slice(1));
  expect(fake.violations).toEqual([]);
  expect(fake.images("panel")).toEqual([]);
});

for (const [kind, type, hexReport] of [
  ["base", "output", "02 2a"], ["fader", "output", "02 49"], ["knob", "output", "02 2f"], ["base", "set", "03 34 28"],
  ["key", "output", "02 34"], ["key", "output", "02 38"], ["key", "set", "03 3d"], ["dial", "output", "02 44"],
  ["dial", "set", "03 4c"], ["key", "set", "03 34 00"], ["knob", "output", "02 2c 02 00 01 01"], ["fader", "output", "02 30 32"],
] as const) {
  test(`${kind} ${type} ${hexReport} is a violation`, async () => {
    const { fake, ids } = await started();
    const call = type === "set" ? fake.setFeature(ids[kind], bytes(hexReport, 32)) : fake.write(ids[kind], [bytes(hexReport, kind === "key" || kind === "dial" ? 320 : 64)]);
    await call.catch(() => {});
    expect(fake.violations).toHaveLength(1);
  });
}

test("an image or GET sooner than the software-mode wait is a violation", async () => {
  const { fake, ids } = await started();
  await fake.setFeature(ids.key, modeReport("key", true));
  await fake.getFeature(ids.key, 0x3b);
  expect(fake.violations).toEqual([expect.stringContaining("wait")]);
});

test("Lighting faster than the rate is a violation", async () => {
  const { fake, ids } = await started();
  await fake.write(ids.base, [lightReport("base", 0, "brightness", 10)]);
  await fake.write(ids.base, [lightReport("base", 0, "brightness", 11)]);
  expect(fake.violations).toEqual([expect.stringContaining("rate")]);
});

for (const [name, opts, size] of [["optimised tables", { optimise: true }, [240, 240]], ["progressive", { progressive: true }, [240, 240]], ["wrong size", {}, [200, 200]]] as const) {
  test(`a JPEG with ${name} is a violation`, async () => {
    const { fake, ids } = await started();
    await fake.setFeature(ids.dial, modeReport("dial", true));
    await Bun.sleep(FAST.softwareModeWaitMs);
    await fake.write(ids.dial, imageReports("dial", await makeTestJpeg(size[0], size[1], opts)));
    expect(fake.violations).toEqual([expect.stringContaining("jpeg")]);
  });
}

// --- Where the simulated Modules lie ---

const ALL: Kind[] = ["base", "key", "fader", "knob", "dial"];
const MODULE_KINDS: Kind[] = ["key", "fader", "knob", "dial"];
/** The pad of each simulated Module on that MasterHub (0 for the first), by kind: for MasterHubs with one Module of each kind. */
const padsOn = (fake: FakeMasterHub, hub: number) => Object.fromEntries(fake.units().filter((u) => u.hub === hub).map((u) => [u.kind, u.pad]));
/** The cells each Module but the Base covers on that MasterHub, as lie.ts says its pad and kind give them. */
const cellsOn = (fake: FakeMasterHub, hub: number) => fake.units().filter((u) => u.hub === hub && u.kind !== "base").map((u) => lieOf(u.kind, u.pad)!.cells);
/** Whether any two Modules on that MasterHub cover a cell in common. */
const anyOverlap = (fake: FakeMasterHub, hub: number) => cellsOn(fake, hub).some((a, i, all) => all.slice(i + 1).some((b) => overlap(a, b)));

test("one MasterHub of one of each kind lies as the device first did: the Key module one row over the top, the Dial and Knob modules under it, the Fader module along the bottom", async () => {
  const fake = new FakeMasterHub({ timings: FAST });
  const ports: Record<string, string | null> = {};
  fake.start({ joined: (m) => (ports[m.kind] = m.port), left() {}, input() {} });
  await Bun.sleep(0);
  expect(padsOn(fake, 0)).toEqual({ base: "1.4.4", key: "1.1.3", dial: "3.1", knob: "4.2", fader: "1.2.2" });
  // Port paths keep their form: the MasterHub's top hub, then the pad.
  expect(ports).toEqual({ base: "1-1.1.4.4", key: "1-1.1.1.3", dial: "1-1.3.1", knob: "1-1.4.2", fader: "1-1.1.2.2" });
  expect(lieOf("key", padsOn(fake, 0).key)!.cells).toEqual({ column: 0, row: -1, columns: 4, rows: 3 });
  expect(anyOverlap(fake, 0)).toBe(false);
});

test("the second MasterHub lies as the device does now, the third as the first, and a MasterHub added later as its number says", async () => {
  const { fake } = await started({ hubs: [ALL, ALL, ALL] });
  const first = { base: "1.4.4", key: "1.1.3", dial: "3.1", knob: "4.2", fader: "1.2.2" };
  const now = { base: "1.4.4", key: "3.1", dial: "1.1.3", knob: "2.1", fader: "1.2.2" };
  expect(padsOn(fake, 0)).toEqual(first);
  expect(padsOn(fake, 1)).toEqual(now);
  expect(padsOn(fake, 2)).toEqual(first);
  // As it lies now: the Key module two columns over the left, the Knob module turned half a turn.
  expect(lieOf("key", padsOn(fake, 1).key)!.cells).toEqual({ column: -2, row: 1, columns: 4, rows: 3 });
  expect(lieOf("knob", padsOn(fake, 1).knob)!.turn).toBe(180);
  for (const hub of [0, 1, 2]) expect(anyOverlap(fake, hub)).toBe(false);
  expect(fake.addHub()).toBe(3);
  expect(padsOn(fake, 3)).toEqual(now);
  expect(fake.addHub()).toBe(4);
  expect(padsOn(fake, 4)).toEqual(first);
});

/** How many of a Module's cells lie off its Base's face, columns 0 to 3 and rows 0 to 5. */
const offBase = (c: Cells) => c.columns * c.rows - Math.max(0, Math.min(c.column + c.columns, 4) - Math.max(c.column, 0)) * Math.max(0, Math.min(c.row + c.rows, 6) - Math.max(c.row, 0));
/**
 * The pads a Module of that kind could be put on with these other Modules on its Base: none of them holds it and it overlaps
 * none of them; each with how many of its cells would lie off the Base, in the table's order.
 */
const freePads = (kind: Kind, others: { kind: Kind; pad: string }[]) => Object.keys(PADS)
  .filter((p) => others.every((o) => o.pad !== p && !overlap(lieOf(o.kind, o.pad)!.cells, lieOf(kind, p)!.cells)))
  .map((pad) => ({ pad, off: offBase(lieOf(kind, pad)!.cells) }));
/** The pad a further Module should take: of the free pads, the one with the fewest cells off the Base, the first in the table's order of those. */
const leastOff = (kind: Kind, others: { kind: Kind; pad: string }[]) => {
  const free = freePads(kind, others);
  const least = Math.min(...free.map((f) => f.off));
  return free.find((f) => f.off === least)!;
};

test("a further Module takes, of the pads where it overlaps nothing on its Base, the one with the fewest cells off the Base, the first in the table's order of those", async () => {
  // A second Key module: the right way up along the bottom, all on the Base, under the first (which hangs one row over the top).
  const { fake } = await started({ hubs: [["base", "key", "key"]] });
  const [key, key2] = fake.units("key");
  expect(key.pad).toBe("1.1.3");
  expect(key2.pad).toBe(leastOff("key", [key]).pad);
  expect(key2.pad).toBe("1.2.2");
  expect(offBase(lieOf("key", key2.pad)!.cells)).toBe(0);
  expect(anyOverlap(fake, 0)).toBe(false);

  // Three Fader modules: the third all on the Base too, where the first pad that fits (1.1.4) left 6 of its 8 cells off it.
  const faders = (await started({ hubs: [["base", "fader", "fader", "fader"]] })).fake.units("fader");
  expect(faders[2].pad).toBe(leastOff("fader", faders.slice(0, 2)).pad);
  expect(faders.map((f) => offBase(lieOf("fader", f.pad)!.cells))).toEqual([0, 0, 0]);
  expect(freePads("fader", faders.slice(0, 2)).map((f) => f.off)).toContain(6); // there was a worse choice to make
});

test("three Key modules on one Base: the second lies wholly on it, which leaves the third no pad where it overlaps nothing, so it overlaps, as it would on a real Base", async () => {
  // 36 cells on a face of 24: the first hangs one row over the top and the second covers the bottom three rows, so only row 2
  // is left. With no free pad there is none with fewer cells off the Base to take; the third takes the first pad no Module
  // is on, and a Client that draws the Base as it lies falls back to drawing it kind by kind.
  const { fake } = await started({ hubs: [["base", "key", "key", "key"]] });
  const [key, key2, key3] = fake.units("key");
  expect([key.pad, key2.pad]).toEqual(["1.1.3", "1.2.2"]);
  expect(freePads("key", [key, key2])).toEqual([]);
  expect(key3.pad).toBe(Object.keys(PADS).find((p) => p !== key.pad && p !== key2.pad)!);
  expect(anyOverlap(fake, 0)).toBe(true);
});

test("the first Module of its kind whose pad in the arrangement is taken goes where a further one would", async () => {
  // The Knob module's pad, 4.2, overlaps the second Dial module, which took the pad with fewest cells off the Base (none) first.
  const { fake } = await started({ hubs: [["base", "dial", "dial", "knob"]] });
  const [dial, dial2] = fake.units("dial"), [knob] = fake.units("knob");
  expect(overlap(lieOf("knob", "4.2")!.cells, lieOf("dial", dial2.pad)!.cells)).toBe(true);
  expect(knob.pad).toBe(leastOff("knob", [dial, dial2]).pad);
  expect(offBase(lieOf("knob", knob.pad)!.cells)).toBe(0);
  expect(anyOverlap(fake, 0)).toBe(false);
});

test("a Module added to a MasterHub that has one of each kind fits nowhere: it takes the first pad no Module there is on", async () => {
  const { fake } = await started();
  const held = new Set(fake.units().map((u) => u.pad));
  fake.add("dial", 0);
  const dial2 = fake.units("dial")[1];
  expect(dial2.pad).toBe(Object.keys(PADS).find((p) => !held.has(p))!);
  expect(anyOverlap(fake, 0)).toBe(true); // a full set covers 28 cells and a Base has 24: on a real Base it would not fit either
});

test("a Module is put on a pad a test names, keeps it through a replug, and is never put on the Base's controller or a pad another Module holds", async () => {
  const fake = new FakeMasterHub({ timings: FAST });
  const ports: (string | null)[] = [];
  fake.start({ joined: (m) => { if (m.kind === "dial") ports.push(m.port); }, left() {}, input() {} });
  await Bun.sleep(0);
  fake.unplug("dial");
  fake.plug("dial", "FAKE-dial", 0, "3.4");
  expect(fake.units("dial")[0]).toMatchObject({ hub: 0, pad: "3.4" });
  fake.unplug("dial");
  fake.plug("dial", "FAKE-dial"); // pulled out and plugged in again: where it was
  expect(ports).toEqual(["1-1.3.1", "1-1.3.4", "1-1.3.4"]);
  fake.unplug("dial");
  fake.unplug("knob"); // a Module pulled out keeps its pad to come back to
  for (const [pad, why] of [["1.4.4", "the Base's own controller"], ["4.2", "FAKE-knob"], ["1.1.3", "FAKE-key"], ["9.1", "is not a pad"], ["", "is not a pad"]] as const) {
    expect(() => fake.plug("dial", "FAKE-dial", 0, pad)).toThrow(why);
  }
  expect(fake.units("dial")[0].pad).toBe("3.4"); // nothing refused moved it
  expect(ports).toHaveLength(3); // nor plugged it in
  // Named with another MasterHub: moved there, onto that pad.
  fake.addHub(["base"]);
  fake.plug("dial", "FAKE-dial", 1, "1.1.3");
  expect(fake.units("dial")[0]).toMatchObject({ hub: 1, pad: "1.1.3" });
  expect(ports.at(-1)).toBe("1-2.1.1.3");
});

test("no two Modules of one simulated Base share a pad, however many are added; once every pad is taken, add says the Base has no free pad", async () => {
  const { fake } = await started();
  const count = Object.keys(PADS).length; // 27
  for (let i = 0; fake.units().length - 1 < count; i++) {
    fake.add(MODULE_KINDS[i % MODULE_KINDS.length], 0);
    const pads = fake.units().filter((u) => u.kind !== "base").map((u) => u.pad);
    expect(new Set(pads).size).toBe(pads.length);
  }
  expect(fake.units().filter((u) => u.kind !== "base").map((u) => u.pad).sort()).toEqual(Object.keys(PADS).sort());
  expect(() => fake.add("knob", 0)).toThrow("the Base of MasterHub 1 has no free pad");
  expect(fake.units()).toHaveLength(count + 1); // nothing was made of the one refused
  // Another MasterHub still takes Modules.
  expect(padsOn(fake, fake.addHub())).toEqual({ base: "1.4.4", key: "3.1", dial: "1.1.3", knob: "2.1", fader: "1.2.2" });
});

test("an unplugged Module rejects writes; slowWrites delays them", async () => {
  const { fake, ids } = await started();
  fake.slowWrites("base", 60);
  const t = performance.now();
  await fake.write(ids.base, [lightReport("base", 0, "brightness", 10)]);
  expect(performance.now() - t).toBeGreaterThanOrEqual(55);
  fake.unplug("base");
  await expect(fake.write(ids.base, [lightReport("base", 0, "brightness", 12)])).rejects.toThrow();
});

// --- Where the simulated Roller module lies ---

const SIX: Kind[] = [...ALL, "roller"];
/** Whether the Roller module's cells, on that pad, overlap a cell of any of those Modules. */
const rollerOverlaps = (pad: string, others: { kind: Kind; pad: string }[]) => others.some((o) => overlap(lieOf(o.kind, o.pad)!.cells, lieOf("roller", pad)!.cells));

test("the arrangement the desk lies in seats a Roller module where it overlaps nothing", async () => {
  // The second simulated MasterHub: the Key module on 3.1, the Dial module on 1.1.3, the Knob module turned half a turn on 2.1, the
  // Fader module on 1.2.2; the Roller module across row 0 on 1.4.3, hanging two cells over the left edge, as on the desk.
  const { fake } = await started({ hubs: [ALL, SIX] });
  const pads = padsOn(fake, 1);
  expect(pads).toEqual({ base: "1.4.4", key: "3.1", dial: "1.1.3", knob: "2.1", fader: "1.2.2", roller: "1.4.3" });
  expect(lieOf("roller", pads.roller)).toEqual({ cells: { column: -2, row: 0, columns: 4, rows: 1 }, turn: 0 });
  // The first Modules of the five kinds cover no cell in common.
  const five = fake.units().filter((u) => u.hub === 1 && u.kind !== "base");
  expect(five.map((u) => u.kind).sort()).toEqual(["dial", "fader", "key", "knob", "roller"]);
  expect(anyOverlap(fake, 1)).toBe(false);
  for (const [i, a] of five.entries()) for (const b of five.slice(i + 1)) expect(overlap(lieOf(a.kind, a.pad)!.cells, lieOf(b.kind, b.pad)!.cells)).toBe(false);
});

test("a Roller module that comes later onto a Base the first arrangement fills still fits nowhere", async () => {
  // The first arrangement's four Modules cover columns 0 to 3 of every row from -1 to 5, so a Roller module, which lies in cells
  // of the Base's columns on every pad of the table, overlaps one of them on every pad. So the table gives it no seat there, and
  // one added takes the first pad no Module is on, as a sixth Module does: a Client draws that MasterHub kind by kind.
  const { fake } = await started({ hubs: [ALL] });
  const four = fake.units().filter((u) => u.kind !== "base");
  const before = padsOn(fake, 0);
  expect(four.map((u) => u.pad).sort()).toEqual(["1.1.3", "1.2.2", "3.1", "4.2"]);
  for (const pad of Object.keys(PADS)) expect(rollerOverlaps(pad, four)).toBe(true);
  const held = new Set(fake.units().map((u) => u.pad));
  fake.add("roller", 0);
  const [roller] = fake.units("roller");
  expect(roller.pad).toBe(Object.keys(PADS).find((p) => !held.has(p))!);
  expect(roller.pad).toBe("1.1.1");
  expect(rollerOverlaps(roller.pad, four)).toBe(true);
  expect(anyOverlap(fake, 0)).toBe(true);
  expect(padsOn(fake, 0)).toEqual({ ...before, roller: "1.1.1" }); // no Module there moved
});

test("a MasterHub made with a Roller module lies as the desk does, whatever its number", async () => {
  // The first one made, which by its number would lie as the device first did, and a second made after it by addHub with a Roller
  // module: both take the arrangement the desk lies in now, the only one found that holds a Module of every kind at once.
  const { fake } = await started({ hubs: [SIX] });
  const desk = { base: "1.4.4", key: "3.1", dial: "1.1.3", knob: "2.1", fader: "1.2.2", roller: "1.4.3" };
  expect(padsOn(fake, 0)).toEqual(desk);
  expect(anyOverlap(fake, 0)).toBe(false);
  expect(lieOf("roller", padsOn(fake, 0).roller)).toEqual({ cells: { column: -2, row: 0, columns: 4, rows: 1 }, turn: 0 });
  const third = fake.addHub(SIX);
  expect(padsOn(fake, third)).toEqual(desk);
  const fourth = fake.addHub(SIX); // a number that would lie as the first did
  expect(padsOn(fake, fourth)).toEqual(desk);
  expect(anyOverlap(fake, fourth)).toBe(false);
  // One made without a Roller module still lies by its number (the test above of three MasterHubs pins that), and a Roller module that
  // comes to it later lies where that arrangement puts it.
  const plain = fake.addHub(ALL); // the fifth made: by its number, it lies as the device does now
  expect(padsOn(fake, plain)).toEqual({ base: "1.4.4", key: "3.1", dial: "1.1.3", knob: "2.1", fader: "1.2.2" });
  fake.add("roller", plain);
  expect(padsOn(fake, plain).roller).toBe("1.4.3");
});

test("the arrangement is decided when the MasterHub is made", async () => {
  const { fake } = await started({ hubs: [SIX] });
  const desk = padsOn(fake, 0);
  fake.unplug("roller"); // pulled out, it keeps its pad and moves nothing
  expect(padsOn(fake, 0)).toEqual(desk);
  // Another Module of a kind that has left is not put by a changed arrangement either: the Knob module, out and in again, is where it was.
  fake.unplug("knob");
  fake.plug("knob");
  expect(padsOn(fake, 0)).toEqual(desk);
  // And a MasterHub made without a Roller module keeps its arrangement when one comes: the first lies as the device first did.
  const first = (await started({ hubs: [ALL] })).fake;
  first.add("roller", 0);
  expect(padsOn(first, 0)).toMatchObject({ key: "1.1.3", dial: "3.1", knob: "4.2", fader: "1.2.2" });
});

test("a second Roller module takes a pad where it overlaps nothing", async () => {
  // On the second MasterHub, which holds nothing else but its Base, so that there is room: the first on the arrangement's
  // 1.4.3, the second on the pad with the fewest cells off the Base that overlaps nothing.
  const { fake } = await started({ hubs: [["base"], ["base"]] });
  fake.add("roller", 1);
  fake.add("roller", 1);
  const [first, second] = fake.units("roller");
  expect(first.pad).toBe("1.4.3");
  expect(second.pad).not.toBe(first.pad);
  expect(second.pad).toBe(leastOff("roller", [first]).pad);
  expect(anyOverlap(fake, 1)).toBe(false);
});

// --- Either firmware: the Base, Fader and Knob modules as the vendor's (the default) or the open one ---

const firmwareIn = (reply: Uint8Array) => String.fromCharCode(...reply.subarray(6, 17));
/** A fake whose listener keeps each Module's id by its serial and every input report. */
async function listening(o: FakeOptions = {}) {
  const fake = new FakeMasterHub({ timings: FAST, wakeClearMs: WAKE_CLEAR_MS, ...o });
  const ids: Record<string, string> = {}, inputs: { id: string; report: Uint8Array }[] = [];
  fake.start({ joined: (m) => (ids[m.serial] = m.id), left() {}, input: (id, report) => inputs.push({ id, report }) });
  await Bun.sleep(0);
  const heard = async (id: string) => {
    for (let i = 0; i < 200 && !inputs.some((x) => x.id === id); i++) await Bun.sleep(1);
    const at = inputs.findIndex((x) => x.id === id);
    expect(at).toBeGreaterThanOrEqual(0);
    return inputs.splice(at, 1)[0].report;
  };
  return { fake, ids, inputs, heard };
}

test("the firmware a Module with Lighting answers with: the vendor's by default, the open one's when it is made so", async () => {
  const vendor = await started();
  for (const kind of ["base", "fader", "knob"]) expect(firmwareIn(await vendor.fake.getFeature(vendor.ids[kind], 0x2e))).toBe("01.00.05.00");
  const open = await started({ firmware: "open", modules: ["base", "key", "fader", "knob", "dial", "roller"] });
  for (const kind of ["base", "fader", "knob"]) expect(firmwareIn(await open.fake.getFeature(open.ids[kind], 0x2e))).toBe("90.00.01.00");
  expect(firmwareIn(await open.fake.getFeature(open.ids.roller, 0x2e))).toBe("01.00.03.01"); // a Module with no Lighting is as it was
  expect(open.fake.violations).toEqual([]);
});

test("a report of every LED its own is a violation to a vendor-firmware Module, and taken by an open one; 80 is a violation to either", async () => {
  const vendor = await started();
  await vendor.fake.write(vendor.ids.knob, [timelineReport(0, null)]);
  expect(vendor.fake.violations).toEqual(["knob: not-allowed output 02 83 00 00 00 00 00 00 00 00 00 00 .."]);
  const open = await started({ firmware: "open" });
  for (const r of [timelineReport(0, null), sourceReport(0, 9, null), commitReport("now"), busTimeReport("ask")]) await open.fake.write(open.ids.knob, [r]);
  for (let i = 0; i < 40; i++) await open.fake.write(open.ids.knob, [timelineReport(i % 16, null)]); // at the tests' own pace (a report every 1 ms) the rate rule holds none of them back
  expect(open.fake.violations).toEqual([]);
  await open.fake.write(open.ids.key, [(() => { const r = new Uint8Array(320); r.set(commitReport("now")); return r; })()]);
  expect(open.fake.violations).toHaveLength(1); // a Key module takes none of them
  open.fake.violations.length = 0;
  const streamed = bytes("02 80 00 01 ff 00 00", 64);
  await open.fake.write(open.ids.knob, [streamed]);
  await vendor.fake.write(vendor.ids.base, [streamed]);
  expect(open.fake.violations).toEqual(["knob: not-allowed output 02 80 00 01 ff 00 00 00 00 00 00 00 .."]);
  expect(vendor.fake.violations).toHaveLength(2);
  // what breaks the contract is a violation too, said by the unit
  open.fake.violations.length = 0;
  await open.fake.write(open.ids.knob, [bytes("02 84 07 03 00", 64)]);
  expect(open.fake.violations).toHaveLength(1);
  expect(open.fake.violations[0]).toStartWith("knob: ");
  // and the vendor firmware's rate still binds its own reports on the open firmware
  open.fake.violations.length = 0;
  await open.fake.write(open.ids.knob, [lightReport("knob", 0, "brightness", 10)]);
  await open.fake.write(open.ids.knob, [lightReport("knob", 0, "brightness", 11)]);
  expect(open.fake.violations).toHaveLength(1);
  expect(open.fake.violations[0]).toContain("rate");
});

test("82 is answered with an input report, on a later turn; Modules on one MasterHub share the frame number, and two MasterHubs do not", async () => {
  const { fake, ids, inputs, heard } = await listening({ firmware: "open", hubs: [["base", "fader", "knob"], ["base", "knob"]] });
  await fake.write(ids["FAKE-knob"], [busTimeReport("ask")]);
  expect(inputs).toEqual([]); // not within the write
  const first = busTimeOf(await heard(ids["FAKE-knob"]))!;
  expect(first).toMatchObject({ set: false, waiting: false, commits: 0, version: 1, slots: 16, keyframes: 8 });
  expect(fake.busTimeOf("knob")).toMatchObject({ set: false });
  // the low 11 bits are the frame number: the same on every Module of a MasterHub at one moment
  const low = (which: string) => fake.busTimeOf(which).time & 0x7ff;
  for (let i = 0; i < 5; i++) {
    const at = [low("FAKE-base"), low("FAKE-fader"), low("FAKE-knob"), low("FAKE-base")]; // read in one turn; a millisecond may tick between
    expect(Math.max(...at.map((x) => (x - at[0]) & 0x7ff))).toBeLessThanOrEqual(5);
    const other = (low("FAKE-knob-2") - low("FAKE-knob")) & 0x7ff;
    expect(other > 100 && other < 1948).toBe(true);
    expect(((low("FAKE-base-2") - low("FAKE-knob-2")) & 0x7ff) <= 5).toBe(true);
    await Bun.sleep(3);
  }
  await fake.write(ids["FAKE-fader"], [busTimeReport("set", 5_000_000)]);
  const set = busTimeOf(await heard(ids["FAKE-fader"]))!;
  expect(set.set).toBe(true);
  expect(Math.abs(set.time - 5_000_000)).toBeLessThanOrEqual(1024);
  expect(fake.busTimeOf("fader").set).toBe(true);
  expect(fake.busTimeOf("fader").time - set.time).toBeGreaterThanOrEqual(0); // it counts on from where it was set
  expect(fake.violations).toEqual([]);
});

test("what an open Module's LEDs play is read from the fake, and unplugging it loses everything", async () => {
  const { fake, ids } = await listening({ firmware: "open" });
  expect(fake.leds("knob")).toEqual(Array(9).fill(null));
  expect(fake.ledSources("base")).toEqual(Array(22).fill(null));
  expect(fake.ledSources("fader")).toHaveLength(40);
  const blink = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
  for (const r of [busTimeReport("set", 1_000_000), timelineReport(2, blink), sourceReport(3, 3, { slot: 2, start: 0, phases: [0, 250, 500] }), commitReport("now")]) await fake.write(ids["FAKE-knob"], [r]);
  expect(fake.ledSources("knob")).toEqual([null, null, null, { slot: 2, start: 0, phase: 0 }, { slot: 2, start: 0, phase: 250 }, { slot: 2, start: 0, phase: 500 }, null, null, null]);
  expect(fake.leds("knob", 260)).toEqual([null, null, null, "#ff0000", "#000000", "#000000", null, null, null]);
  expect(fake.leds("knob").slice(3, 6).every((c) => c === "#ff0000" || c === "#000000")).toBe(true);
  expect(fake.busTimeOf("knob").set).toBe(true);
  fake.unplug("knob");
  fake.plug("knob");
  expect(fake.ledSources("knob")).toEqual(Array(9).fill(null));
  expect(fake.busTimeOf("knob").set).toBe(false);
  expect(() => fake.leds("key")).toThrow();
  expect(fake.violations).toEqual([]);
});

test("setFirmware changes what a Module plugged in from then on runs", async () => {
  const { fake } = await listening();
  expect(() => fake.leds("knob")).toThrow(/vendor firmware/);
  fake.setFirmware("open");
  expect(() => fake.leds("knob")).toThrow(/vendor firmware/); // the one plugged in is as it was
  fake.unplug("knob");
  const id = fake.plug("knob");
  expect(firmwareIn(await fake.getFeature(id, 0x2e))).toBe("90.00.01.00");
  expect(fake.leds("knob")).toEqual(Array(9).fill(null));
  fake.setFirmware("vendor");
  fake.unplug("knob");
  expect(firmwareIn(await fake.getFeature(fake.plug("knob"), 0x2e))).toBe("01.00.05.00");
});

test("for tests: a MasterHub's USB clock set to a rate of its own counts on from where it was, every Module of it alike, and no other MasterHub's", async () => {
  const fake = new FakeMasterHub({ timings: FAST, firmware: "open", hubs: [["base", "knob"], ["base", "knob"]] });
  fake.start({ joined() {}, left() {}, input() {} });
  await Bun.sleep(0);
  const read = () => ({ at: performance.now(), knob: fake.busTimeOf("FAKE-knob").time, base: fake.busTimeOf("FAKE-base").time, other: fake.busTimeOf("FAKE-knob-2").time });
  const a = read();
  fake.setFrameRate(1.5);
  const b = read();
  expect(b.knob - a.knob).toBeLessThanOrEqual(3); // no jump
  await Bun.sleep(200);
  const c = read(), ms = c.at - b.at;
  expect(Math.abs(c.knob - b.knob - 1.5 * ms)).toBeLessThanOrEqual(3);
  expect(Math.abs(c.base - c.knob)).toBeLessThanOrEqual(1);
  expect(Math.abs(c.other - b.other - ms)).toBeLessThanOrEqual(3);
  fake.busReset("FAKE-knob");
  expect(fake.busTimeOf("FAKE-knob").set).toBe(false);
  expect(fake.stagedWhileWaiting("FAKE-knob")).toBe(0);
  await fake.stop();
  expect(fake.violations).toEqual([]);
});

test("a Module on the open firmware takes one output report every ledReportMs, a Lighting report or one of every LED its own: two closer than that are a violation", async () => {
  const timings = { ...FAST, lightIntervalMs: 10, ledReportMs: 12 };
  const fake = new FakeMasterHub({ timings, firmware: "open", modules: ["base", "knob"] });
  const ids: Record<string, string> = {};
  fake.start({ joined: (m) => (ids[m.kind] = m.id), left() {}, input() {} });
  await Bun.sleep(0);
  const lighting = bytes("02 2e 02 00 32", 64);
  await fake.write(ids.knob, [busTimeReport("ask")]);
  await Bun.sleep(14);
  await fake.write(ids.knob, [lighting]);
  await Bun.sleep(14);
  await fake.write(ids.knob, [commitReport("now")]);
  expect(fake.violations).toEqual([]);
  await Bun.sleep(3);
  await fake.write(ids.knob, [busTimeReport("ask")]); // 3 ms after the commit
  expect(fake.violations).toHaveLength(1);
  expect(fake.violations[0]).toMatch(/^knob: rate: an output report \d+\.\d ms after the last 02 82 /);
  fake.violations.length = 0;
  await Bun.sleep(14);
  await fake.write(ids.knob, [commitReport("now")]);
  await Bun.sleep(3);
  await fake.write(ids.knob, [lighting]); // a Lighting report 3 ms after a commit
  expect(fake.violations).toHaveLength(1);
  expect(fake.violations[0]).toMatch(/^knob: rate: an output report \d+\.\d ms after the last 02 2e /);
  await fake.stop();
});

test("a Module on the vendor firmware is held to the Lighting rate alone, as it was", async () => {
  const timings = { ...FAST, lightIntervalMs: 4, ledReportMs: 50 };
  const fake = new FakeMasterHub({ timings, modules: ["base", "knob"] });
  const ids: Record<string, string> = {};
  fake.start({ joined: (m) => (ids[m.kind] = m.id), left() {}, input() {} });
  await Bun.sleep(0);
  await fake.write(ids.knob, [bytes("02 2e 02 00 32", 64)]);
  await Bun.sleep(6);
  await fake.write(ids.knob, [bytes("02 2e 02 01 32", 64)]);
  expect(fake.violations).toEqual([]);
  await fake.stop();
});
