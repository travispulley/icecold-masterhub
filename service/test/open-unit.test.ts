import { expect, test } from "bun:test";
import { OpenUnit } from "../src/simulated/open-unit";

// The contract's unit, driven with bytes built by hand (never by the Service's builders: this is their referee) and a frame
// number the test moves.

const b = (s: string) => { const x = new Uint8Array(64); s.split(" ").forEach((v, i) => (x[i] = parseInt(v, 16))); return x; };
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff].map((x) => x.toString(16).padStart(2, "0")).join(" ");
const le16 = (n: number) => le32(n).slice(0, 5);
const u32 = (r: Uint8Array, at: number) => (r[at] | (r[at + 1] << 8) | (r[at + 2] << 16) | (r[at + 3] << 24)) >>> 0;

/** A unit of 9 LEDs with a frame number the test sets. */
function unit(frame = 0, leds = 9) {
  const clock = { frame };
  const u = new OpenUnit(leds, () => clock.frame);
  /** Sends a report that must be taken; gives the reply, if any. */
  const send = (bytes: string) => { const r = u.output(b(bytes)); expect([bytes, r.violation]).toEqual([bytes, undefined]); return r.reply; };
  const ask = () => send("02 82 00")!;
  return { u, clock, send, ask };
}

const BLINK = "e8 03 02 00 00 ff 00 00 00 f4 01 00 00 00 00"; // period 1000: red at 0, dark at 500, no fades

test("a fresh unit: bus time not set and counting from the first frame number, 16 slots of 8 keyframes, every LED on its Light", () => {
  const { u, ask } = unit(100);
  const r = ask();
  expect(r.length).toBe(64);
  expect([...r.subarray(0, 4)]).toEqual([0x01, 0x82, 0x09, 0x00]);
  expect(r[4]).toBe(0); // flags: not set, nothing waiting
  expect(u32(r, 5)).toBe(100);
  expect([...r.subarray(9, 13)]).toEqual([0, 1, 16, 8]); // commits, contract version, slots, keyframes
  expect([...r.subarray(13)].every((x) => x === 0)).toBe(true);
  expect(u.busTimeSet()).toBe(false);
  expect(u.busTime()).toBe(100);
  expect(u.sources()).toEqual(Array(9).fill(null));
  expect(u.colours()).toEqual(Array(9).fill(null));
});

test("a set keeps the frame number in the low 11 bits and takes the high bits nearest the estimate", () => {
  const { u, send } = unit(100);
  const r = send(`02 82 01 ${le32(1_000_000)}`)!;
  expect(r[4] & 1).toBe(1);
  expect(u.busTimeSet()).toBe(true);
  expect(u.busTime() & 0x7ff).toBe(100);
  expect(Math.abs(u.busTime() - 1_000_000)).toBeLessThanOrEqual(1024);
  expect(u32(r, 5)).toBe(u.busTime());
  for (const [frame, T] of [[0, 2047], [2047, 0], [5, 4294967290], [1024, 0], [1, 0x7ffff7ff], [2000, 4096]] as const) {
    const x = unit(frame);
    x.send(`02 82 01 ${le32(T)}`);
    expect(x.u.busTime() & 0x7ff).toBe(frame);
    const off = (x.u.busTime() - T) | 0;
    expect([frame, T, Math.abs(off) <= 1024]).toEqual([frame, T, true]);
  }
});

test("bus time advances by the difference of the frame numbers, modulo 2048", () => {
  const { u, clock } = unit(2040);
  expect(u.busTime()).toBe(2040);
  clock.frame = 5;
  expect(u.busTime()).toBe(2053);
  clock.frame = 6;
  expect(u.busTime()).toBe(2054);
});

test("83 and 84 are staged: nothing shows until a commit; a commit now makes them live and is counted", () => {
  const { u, send, ask } = unit();
  send(`02 83 02 ${BLINK}`);
  send(`02 84 03 03 01 02 ${le32(0)} ${le16(0)} ${le16(250)} ${le16(500)}`);
  expect(u.sources()).toEqual(Array(9).fill(null));
  expect(u.colours()).toEqual(Array(9).fill(null));
  expect(ask()[9]).toBe(0);
  send("02 85 01");
  expect(u.sources()).toEqual([null, null, null, { slot: 2, start: 0, phase: 0 }, { slot: 2, start: 0, phase: 250 }, { slot: 2, start: 0, phase: 500 }, null, null, null]);
  expect(ask()[9]).toBe(1);
  // the blink in slot 2 on LEDs 3 to 5 with phases 0, 250, 500 and start 0
  expect(u.colours(260)).toEqual([null, null, null, "#ff0000", "#000000", "#000000", null, null, null]);
  expect(u.colours(0)).toEqual([null, null, null, "#ff0000", "#ff0000", "#000000", null, null, null]);
  expect(u.colours(520)).toEqual([null, null, null, "#000000", "#000000", "#ff0000", null, null, null]);
});

test("a commit at a bus time: the old state until the frame at that time, the new from it; a second replaces it; forget drops it", () => {
  const { u, send, ask, clock } = unit(0);
  send(`02 83 00 ${BLINK}`);
  send(`02 84 00 01 01 00 ${le32(0)} ${le16(0)}`);
  const C = 400;
  send(`02 85 00 ${le32(C)}`);
  expect(ask()[4] & 2).toBe(2); // waiting
  expect(u.colours(C - 20)[0]).toBeNull();
  expect(u.colours(C)[0]).toBe("#ff0000");
  expect(u.sources()[0]).toBeNull(); // looking ahead carried nothing out
  send(`02 85 00 ${le32(C + 200)}`); // replaces the first
  expect(u.colours(C)[0]).toBeNull();
  expect(u.colours(C + 200)[0]).toBe("#000000");
  clock.frame = 599;
  expect(u.sources()[0]).toBeNull(); // the last frame drawn was at 580
  expect(ask()[4] & 2).toBe(2);
  clock.frame = 600;
  expect(u.sources()[0]).toEqual({ slot: 0, start: 0, phase: 0 });
  expect(ask()[4] & 2).toBe(0);
  expect(ask()[9]).toBe(1);

  // forget: a waiting commit is dropped and what was staged is gone
  send("02 84 00 01 00");
  send(`02 85 00 ${le32(5000)}`);
  send("02 85 02");
  expect(ask()[4] & 2).toBe(0);
  expect(u.colours(6000)[0]).not.toBeNull();
  send("02 85 01"); // staged equals live: nothing changes
  expect(u.sources()[0]).toEqual({ slot: 0, start: 0, phase: 0 });
});

test("a commit whose time has passed is carried out before the next frame, judged on a signed difference", () => {
  const { u, send, clock } = unit(500);
  send(`02 84 00 02 01 05 ${le32(0)} ${le16(0)} ${le16(0)}`);
  send(`02 85 00 ${le32(100)}`); // already past
  expect(u.sources()[0]).toEqual({ slot: 5, start: 0, phase: 0 });
  expect(u.colours()[0]).toBe("#000000"); // an LED whose slot is empty is dark
  send("02 84 00 01 00");
  send(`02 85 00 ${le32(4294967000)}`); // far past, across the wrap
  expect(u.sources()[0]).toBeNull();
  expect(u.sources()[1]).toEqual({ slot: 5, start: 0, phase: 0 });
  clock.frame = 520;
  expect(u.colours()).toEqual([null, "#000000", ...Array(7).fill(null)]);
});

test("84 with source 00 gives an LED back to its Light", () => {
  const { u, send } = unit();
  send(`02 83 01 ${BLINK}`);
  send(`02 84 00 09 01 01 ${le32(0)} ${Array(9).fill(le16(0)).join(" ")}`);
  send("02 85 01");
  expect(u.colours(0)).toEqual(Array(9).fill("#ff0000"));
  send("02 84 02 03 00");
  send("02 85 01");
  expect(u.colours(0)).toEqual(["#ff0000", "#ff0000", null, null, null, "#ff0000", "#ff0000", "#ff0000", "#ff0000"]);
});

test("an emptied slot, and a slot written over, show at the commit", () => {
  const { u, send } = unit();
  send(`02 83 01 ${BLINK}`);
  send(`02 84 00 01 01 01 ${le32(0)} ${le16(0)}`);
  send("02 85 01");
  send("02 83 01 01 00 01 00 00 00 ff 00 00"); // steady green, period 1
  expect(u.colours(0)[0]).toBe("#ff0000");
  send("02 85 01");
  expect(u.colours(0)[0]).toBe("#00ff00");
  send("02 83 01 00 00 00");
  send("02 85 01");
  expect(u.colours(0)[0]).toBe("#000000");
});

test("a report that breaks a rule of the contract is a violation and changes nothing", () => {
  const { u, send } = unit();
  send(`02 83 02 ${BLINK}`);
  send(`02 84 03 03 01 02 ${le32(0)} ${le16(0)} ${le16(250)} ${le16(500)}`);
  send("02 85 01");
  const before = { sources: u.sources(), colours: u.colours(260) };
  const bad: [string, string][] = [
    ["slot 16", `02 83 10 ${BLINK}`],
    ["period 0 with a keyframe count", "02 83 00 00 00 01 00 00 ff 00 00 00"],
    ["a period with no keyframe", "02 83 00 e8 03 00"],
    ["nine keyframes", "02 83 00 e8 03 09"],
    ["at equal to the period", "02 83 02 e8 03 01 e8 03 ff 00 00 00"],
    ["at not rising", "02 83 02 e8 03 02 f4 01 ff 00 00 00 f4 01 00 00 00 00"],
    ["a flags byte of 2", "02 83 02 e8 03 01 00 00 ff 00 00 02"],
    ["a byte after the last keyframe", "02 83 02 e8 03 01 00 00 ff 00 00 00 01"],
    ["84 past the last LED", "02 84 07 03 00"],
    ["84 count 0", "02 84 00 00 00"],
    ["84 with a Timeline and count 28", `02 84 00 1c 01 00 ${le32(0)}`],
    ["84 with a source that is neither", "02 84 00 01 02"],
    ["84 with slot 16", `02 84 00 01 01 10 ${le32(0)} ${le16(0)}`],
    ["84 with a byte after the last field", "02 84 00 01 00 01"],
    ["84 with a byte after the last phase", `02 84 00 01 01 00 ${le32(0)} ${le16(0)} 01`],
    ["85 mode 3", "02 85 03"],
    ["85 now with a byte after", "02 85 01 01"],
    ["85 at with a byte after", `02 85 00 ${le32(0)} 01`],
    ["82 mode 2", "02 82 02"],
    ["82 ask with a byte after", "02 82 00 01"],
    ["an input report", "01 82 00"],
    ["a report it does not know", "02 86 00"],
    ["streamed colours, which are not sent yet", "02 80 00 01 ff 00 00"],
  ];
  for (const [what, bytes] of bad) {
    const r = u.output(b(bytes));
    expect([what, typeof r.violation, r.reply]).toEqual([what, "string", undefined]);
    u.output(b("02 85 01")); // had it been staged, this would show it
    expect([what, u.sources(), u.colours(260)]).toEqual([what, before.sources, before.colours]);
  }
  expect(typeof u.output(b("02 85 01").subarray(0, 32)).violation).toBe("string"); // not 64 bytes
  expect(typeof new OpenUnit(40, () => 0).output(b(`02 84 00 1c 01 00 ${le32(0)}`)).violation).toBe("string"); // 28 on a unit that has them
  expect(new OpenUnit(40, () => 0).output(b(`02 84 0d 1b 01 00 ${le32(0)}`)).violation).toBeUndefined(); // 27, ending at its last LED
});

test("the drive limit scales a frame whose channels sum over LEDs x 330, and touches no other", () => {
  const u = new OpenUnit(9, () => 0);
  expect(u.limited(Array(9).fill([255, 255, 255]))).toEqual(Array(9).fill([110, 110, 110]));
  const within = [[255, 0, 0], [110, 110, 110], [0, 0, 0], [255, 75, 0], [1, 2, 3], [0, 0, 255], [9, 9, 9], [100, 100, 100], [330 - 255, 255, 0]] as const;
  expect(u.limited(within.map((c) => [...c] as [number, number, number]))).toEqual(within.map((c) => [...c]));
  expect(u.limited([[255, 255, 255], ...Array(8).fill([0, 0, 0])])[0]).toEqual([255, 255, 255]); // one bright LED among dark ones is within the frame's limit
});

test("what an LED over its share is drawn as: the frame is scaled, so a mistake in the Service's share shows", () => {
  const { u, send } = unit();
  send("02 83 00 01 00 01 00 00 ff ff ff 00"); // steady white, which the Service never sends
  send(`02 84 00 09 01 00 ${le32(0)} ${Array(9).fill(le16(0)).join(" ")}`);
  send("02 85 01");
  expect(u.colours(0)).toEqual(Array(9).fill("#6e6e6e"));
});

test("power lost: every LED on its Light, every slot empty, bus time not set", () => {
  const { u, send, ask, clock } = unit(7);
  send(`02 82 01 ${le32(90_000)}`);
  send(`02 83 02 ${BLINK}`);
  send(`02 84 00 09 01 02 ${le32(0)} ${Array(9).fill(le16(0)).join(" ")}`);
  send("02 85 01");
  send("02 84 00 01 00");
  send(`02 85 00 ${le32(4_000_000)}`);
  clock.frame = 300;
  u.reset();
  expect(u.sources()).toEqual(Array(9).fill(null));
  expect(u.busTimeSet()).toBe(false);
  expect(u.busTime()).toBe(300);
  const r = ask();
  expect([r[4], r[9]]).toEqual([0, 0]);
  send(`02 84 00 01 01 02 ${le32(0)} ${le16(0)}`);
  send("02 85 01");
  expect(u.colours(0)[0]).toBe("#000000"); // the slot is empty again
});

test("a bus reset: bus time is not set and goes on counting from the frame number, its high bits gone; everything else is kept", () => {
  const { u, send, ask, clock } = unit(7);
  send(`02 82 01 ${le32(90_000)}`);
  send(`02 83 02 ${BLINK}`);
  send(`02 84 00 09 01 02 ${le32(0)} ${Array(9).fill(le16(0)).join(" ")}`);
  send("02 85 01");
  const before = u.sources();
  clock.frame = 300;
  u.busReset();
  expect(u.busTimeSet()).toBe(false);
  expect(u.busTime()).toBe(300);
  expect(ask()[4] & 1).toBe(0);
  expect(u.sources()).toEqual(before);
  clock.frame = 310;
  expect(u.busTime()).toBe(310);
  send(`02 82 01 ${le32(90_300)}`); // set again, it takes the high bits nearest the estimate
  expect(u.busTime()).toBe((90_300 & ~0x7ff) | 310);
  expect(u.busTimeSet()).toBe(true);
});

test("the unit counts the 83 and 84 reports that arrive while a commit waits for its time", () => {
  const { u, send, clock } = unit(0);
  send(`02 82 01 ${le32(0)}`);
  send(`02 83 02 ${BLINK}`);
  send("02 84 00 01 00");
  expect(u.stagedWhileWaiting()).toBe(0);
  send(`02 85 00 ${le32(100)}`);
  send("02 84 01 01 00");
  send(`02 83 03 ${BLINK}`);
  expect(u.stagedWhileWaiting()).toBe(2);
  clock.frame = 120; // the commit's time has come
  send("02 84 02 01 00");
  expect(u.stagedWhileWaiting()).toBe(2);
});

test("the unit's 16, 8 and 330, by numbers written out here and not the constants it imports", () => {
  const { u, send, ask } = unit();
  expect([ask()[11], ask()[12]]).toEqual([16, 8]); // what it says it holds
  const dark = "00 00 00 00 00 00";
  send(`02 83 0f e8 03 01 ${dark}`); // slot 15 is the last
  expect(u.output(b(`02 83 10 e8 03 01 ${dark}`)).violation).toBeDefined(); // there is no 16th
  const frames = (n: number) => Array.from({ length: n }, (_, i) => `${le16(i * 10)} 00 00 00 00`).join(" ");
  send(`02 83 00 e8 03 08 ${frames(8)}`); // 8 keyframes
  expect(u.output(b(`02 83 00 e8 03 09 ${frames(9)}`)).violation).toBeDefined(); // not 9
  // the drive limit: 9 LEDs x 330 = 2970 is within it, 2971 is over
  const at = (extra: number) => u.limited([[255, 75, extra], ...Array(8).fill([110, 110, 110])]);
  expect(at(0)[0]).toEqual([255, 75, 0]);
  expect(at(1)[0]).toEqual([Math.floor((255 * 2970) / 2971), Math.floor((75 * 2970) / 2971), 0]);
});
