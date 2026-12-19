import { expect, test } from "bun:test";
import { busTimeOf, busTimeReport, commitReport, hex, isOpenFirmware, sourceReport, timelineReport } from "../src/protocol/reports";

// The reports of every LED its own, byte for byte as the firmware's contract has them (the firmware repository's docs/per-led.md).

test("82, bus time: ask and set", () => {
  expect(hex(busTimeReport("ask"), 4)).toBe("02 82 00 00");
  expect(hex(busTimeReport("set", 0x12345678), 8)).toBe("02 82 01 78 56 34 12 00");
  expect(hex(busTimeReport("set", 0xfffffffe), 8)).toBe("02 82 01 fe ff ff ff 00");
  expect(() => busTimeReport("set", -1)).toThrow();
  expect(() => busTimeReport("set", 2 ** 32)).toThrow();
  expect(() => busTimeReport("set", 1.5)).toThrow();
  expect(() => (busTimeReport as any)("set")).toThrow();
});

test("83, a Timeline in a slot, and an empty slot", () => {
  expect(hex(timelineReport(3, { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000102", fade: true }] }), 19))
    .toBe("02 83 03 e8 03 02 00 00 ff 00 00 00 f4 01 00 01 02 01 00");
  expect(hex(timelineReport(15, null), 7)).toBe("02 83 0f 00 00 00 00");
  const eight = timelineReport(0, { period: 65535, keyframes: Array.from({ length: 8 }, (_, i) => ({ at: i * 8000 + 1, colour: "#0a0b0c", fade: true })) });
  expect(hex(eight.subarray(48, 56))).toBe("c1 da 0a 0b 0c 01 00 00"); // the eighth keyframe ends at byte 53
  expect(hex(eight, 6)).toBe("02 83 00 ff ff 08");
  expect(() => timelineReport(16, null)).toThrow();
  expect(() => timelineReport(-1, null)).toThrow();
  expect(() => timelineReport(0, { period: 0, keyframes: [{ at: 0, colour: "#000000", fade: false }] })).toThrow();
  expect(() => timelineReport(0, { period: 10, keyframes: [] })).toThrow();
  expect(() => timelineReport(0, { period: 10, keyframes: [{ at: 10, colour: "#000000", fade: false }] })).toThrow();
  expect(() => timelineReport(0, { period: 10, keyframes: [{ at: 3, colour: "#000000", fade: false }, { at: 3, colour: "#000000", fade: false }] })).toThrow();
  expect(() => timelineReport(0, { period: 100, keyframes: Array.from({ length: 9 }, (_, i) => ({ at: i, colour: "#000000", fade: false })) })).toThrow();
});

test("84, a source for a run of LEDs", () => {
  expect(hex(sourceReport(4, 3, null), 6)).toBe("02 84 04 03 00 00");
  expect(hex(sourceReport(0, 2, { slot: 1, start: 0x01020304, phases: [0, 65535] }), 15)).toBe("02 84 00 02 01 01 04 03 02 01 00 00 ff ff 00");
  const full = sourceReport(13, 27, { slot: 15, start: 0xffffffff, phases: Array.from({ length: 27 }, (_, i) => i + 1) });
  expect(hex(full.subarray(60))).toBe("1a 00 1b 00"); // 27 phases end at byte 63
  expect(hex(sourceReport(0, 40, null), 5)).toBe("02 84 00 28 00"); // giving back is not held to 27
  expect(() => sourceReport(0, 28, { slot: 0, start: 0, phases: Array(28).fill(0) })).toThrow();
  expect(() => sourceReport(0, 0, null)).toThrow();
  expect(() => sourceReport(0, 2, { slot: 0, start: 0, phases: [0] })).toThrow();
  expect(() => sourceReport(0, 1, { slot: 16, start: 0, phases: [0] })).toThrow();
  expect(() => sourceReport(0, 1, { slot: 0, start: 0, phases: [65536] })).toThrow();
  expect(() => sourceReport(0, 1, { slot: 0, start: 2 ** 32, phases: [0] })).toThrow();
  expect(() => sourceReport(256, 1, null)).toThrow();
});

test("85, a commit", () => {
  expect(hex(commitReport("at", 5000), 8)).toBe("02 85 00 88 13 00 00 00");
  expect(hex(commitReport("now"), 4)).toBe("02 85 01 00");
  expect(hex(commitReport("forget"), 4)).toBe("02 85 02 00");
  expect(() => (commitReport as any)("at")).toThrow();
  expect(() => (commitReport as any)("later")).toThrow();
});

test("each is 64 bytes, zero padded", () => {
  for (const r of [busTimeReport("ask"), timelineReport(0, null), sourceReport(0, 1, null), commitReport("now")]) {
    expect(r.length).toBe(64);
    expect(r.subarray(6).every((b) => b === 0)).toBe(true);
  }
});

test("the bus time a Module answers with", () => {
  const input = new Uint8Array(64); input.set([0x01, 0x82, 0x09, 0x00, 0x03, 0x10, 0x27, 0x00, 0x00, 0x07, 0x01, 0x10, 0x08]);
  expect(busTimeOf(input)).toEqual({ set: true, waiting: true, time: 10000, commits: 7, version: 1, slots: 16, keyframes: 8 });
  input.set([0x00, 0xff, 0xff, 0xff, 0xff], 4);
  expect(busTimeOf(input)).toMatchObject({ set: false, waiting: false, time: 4294967295 });
  expect(busTimeOf(new Uint8Array(64))).toBeUndefined();
  const knob = new Uint8Array(64); knob.set([0x01, 0x2a, 0x05, 0x00, 0x00, 0x03, 0xff, 0x01, 0xff]);
  expect(busTimeOf(knob)).toBeUndefined();
  const short = new Uint8Array(64); short.set([0x01, 0x82, 0x08, 0x00, 0x03]);
  expect(busTimeOf(short)).toBeUndefined();
  expect(busTimeOf(input.subarray(0, 12))).toBeUndefined();
});

test("the open firmware is told by its version's first character", () => {
  expect(isOpenFirmware("90.00.01.00")).toBe(true); expect(isOpenFirmware("01.00.04.00")).toBe(false); expect(isOpenFirmware(null)).toBe(false);
  expect(isOpenFirmware(undefined)).toBe(false); expect(isOpenFirmware("")).toBe(false); expect(isOpenFirmware("09.00.00.00")).toBe(false);
});
