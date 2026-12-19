import { expect, test } from "bun:test";
import { createGuard } from "../src/transport/guard";
import { brightnessReport, busTimeReport, commitReport, hex, imageReports, lightReport, modeReport, sourceReport, timelineReport } from "../src/protocol/reports";
import { makeTestJpeg } from "./jpeg-shape";

const b = (s: string, len: number) => { const x = new Uint8Array(len); s.split(" ").forEach((v, i) => (x[i] = parseInt(v, 16))); return x; };

test("every never-send entry is refused", () => {
  const g = createGuard();
  for (const k of ["base", "fader", "knob"] as const) {
    for (const c of ["2a", "2b", "2f", "31", "32", "33", "49", "4a", "30"]) expect(g.output(k, b(`02 ${c}`, 64), 0)).not.toBeNull();
    expect(g.set(k, b("03 34 28", 32))).not.toBeNull();
  }
  for (const c of ["34", "38", "39", "3a"]) expect(g.output("key", b(`02 ${c}`, 320), 0)).not.toBeNull();
  for (const c of ["35", "39", "3c", "3d", "3e", "36", "37"]) expect(g.set("key", b(`03 ${c} 01`, 32))).not.toBeNull();
  for (const c of ["44", "47", "48", "49"]) expect(g.output("dial", b(`02 ${c}`, 320), 0)).not.toBeNull();
  for (const c of ["45", "48", "4b", "4c", "4d", "46"]) expect(g.set("dial", b(`03 ${c} 01`, 32))).not.toBeNull();
  expect(g.set("key", b("03 34 00", 32))).not.toBeNull();
  expect(g.output("knob", b("02 2c 02 00 01 01", 64), 0)).not.toBeNull();     // save byte 1
  expect(g.output("knob", b("02 2d 01 00 ff 00 00 00", 64), 0)).not.toBeNull(); // Fader target sent to the Knob module
});

test("the Service's own reports pass", async () => {
  const g = createGuard();
  expect(g.output("fader", lightReport("fader", "all", "colour", "#ffffff"), 0)).toBeNull();
  expect(g.set("key", modeReport("key", true))).toBeNull();
  expect(g.set("dial", brightnessReport("dial", 40))).toBeNull();
  for (const r of imageReports("key", await makeTestJpeg(480, 272))) expect(g.output("key", r, 0)).toBeNull();
});

test("the lockup rule: no GET to the Key or Dial module unless software mode was sent last", () => {
  const g = createGuard();
  expect(g.get("key", 0x3b)).not.toBeNull();
  g.set("key", modeReport("key", true));
  expect(g.get("key", 0x3b)).toBeNull();
  g.set("key", modeReport("key", false));
  expect(g.get("key", 0x3b)).not.toBeNull();
  g.set("dial", modeReport("dial", true));
  g.reset("dial");
  expect(g.get("dial", 0x48)).not.toBeNull();
  expect(g.get("base", 0x33)).not.toBeNull();   // Fader positions from the Fader module only
  expect(g.get("fader", 0x33)).toBeNull();
});

test("at most 10 Lighting reports per Module per second", () => {
  const g = createGuard();
  for (let i = 0; i < 10; i++) expect(g.output("base", lightReport("base", 0, "brightness", 10), i * 10)).toBeNull();
  expect(g.output("base", lightReport("base", 0, "brightness", 10), 95)).not.toBeNull();
  expect(g.output("knob", lightReport("knob", 0, "brightness", 10), 95)).toBeNull();
  expect(g.output("base", lightReport("base", 0, "brightness", 10), 1001)).toBeNull();
});

// Beyond the brief's tests: the rest of the allow list's argument rules, and the GETs each family may make.

test("the GETs each family may make", () => {
  const g = createGuard();
  for (const k of ["base", "fader", "knob"] as const) {
    expect(g.get(k, 0x2e)).toBeNull();
    for (const id of [0x32, 0x34, 0x35, 0x3b, 0x48]) expect(g.get(k, id)).not.toBeNull();
  }
  g.set("key", modeReport("key", true));
  g.set("dial", modeReport("dial", true));
  expect(g.get("key", 0x3b)).toBeNull();
  for (const id of [0x3c, 0x2e, 0x4b, 0x48]) expect(g.get("key", id)).not.toBeNull();
  expect(g.get("dial", 0x4b)).toBeNull();
  expect(g.get("dial", 0x48)).toBeNull();
  for (const id of [0x4c, 0x3b, 0x2e]) expect(g.get("dial", id)).not.toBeNull();
});

test("a refused SET does not change the recorded mode", () => {
  const g = createGuard();
  g.set("key", modeReport("key", true));
  expect(g.set("key", b("03 3a 02", 32))).not.toBeNull();   // not 0 or 1
  expect(g.set("key", b("03 3a 00 01", 32))).not.toBeNull(); // padding
  expect(g.get("key", 0x3b)).toBeNull();
  expect(g.set("key", b("03 34 65", 32))).not.toBeNull();   // brightness 101
  expect(g.set("key", brightnessReport("key", 100))).toBeNull();
  expect(g.set("key", b("03 3a 01", 20))).not.toBeNull();   // wrong length
});

test("Lighting argument rules", () => {
  const g = createGuard();
  const ok = (k: "base" | "fader" | "knob", s: string) => g.output(k, b(s, 64), 0);
  expect(ok("base", "02 2c 00 00 09")).toBeNull();
  expect(ok("base", "02 2c 00 00 0a")).not.toBeNull();          // effect 10
  expect(ok("base", "02 2c 00 01 01")).not.toBeNull();          // Base has index 0 only
  expect(ok("fader", "02 2d 01 04 01 02 03")).toBeNull();
  expect(ok("fader", "02 2d 01 05 01 02 03")).not.toBeNull();   // Fader 5
  expect(ok("fader", "02 2d 01 ff 01 02 03")).toBeNull();
  expect(ok("knob", "02 2e 02 03 10")).not.toBeNull();          // Knob 3
  expect(ok("knob", "02 2e 02 ff 00")).not.toBeNull();          // brightness 0
  expect(ok("knob", "02 2e 02 ff 65")).not.toBeNull();          // brightness 101
  expect(ok("knob", "02 2e 02 ff 64")).toBeNull();
  expect(ok("knob", "02 2d 02 00 01 02 03 01")).not.toBeNull(); // save byte
  expect(g.output("knob", b("02 2e 02 ff 10", 63), 0)).not.toBeNull(); // length
  expect(g.output("knob", b("02 2e 02 ff 10 00 00 01", 64), 0)).not.toBeNull(); // padding
  expect(g.output("knob", b("01 2e 02 ff 10", 64), 0)).not.toBeNull(); // not output report 2
});

test("image chunk rules, and the Key image report 02 36", () => {
  const g = createGuard();
  const chunk = (cmd: string, index: string, len: number, last = "00") => {
    const r = b(`02 ${cmd} 00 00 ${(len & 0xff).toString(16)} ${len >> 8} ${index} ${last}`, 320);
    r.fill(0xaa, 8, 8 + len);
    return r;
  };
  expect(g.output("key", chunk("35", "00", 312), 0)).toBeNull();
  expect(g.output("key", chunk("35", "01", 10), 0)).not.toBeNull();     // whole-panel index is 0
  expect(g.output("key", chunk("36", "0e", 312), 0)).toBeNull();        // Key image allowed by the allow list
  expect(g.output("key", chunk("36", "0f", 312), 0)).not.toBeNull();    // Key 15
  expect(g.output("key", chunk("35", "00", 313), 0)).not.toBeNull();    // over 312
  expect(g.output("key", chunk("35", "00", 10, "02"), 0)).not.toBeNull();
  expect(g.output("key", b("02 35", 64), 0)).not.toBeNull();            // wrong length
  expect(g.output("dial", chunk("45", "00", 312, "01"), 0)).toBeNull();
  expect(g.output("dial", chunk("45", "01", 10), 0)).not.toBeNull();
  expect(g.output("dial", chunk("36", "00", 10), 0)).not.toBeNull();    // Key command to the Dial
  expect(g.output("key", chunk("45", "00", 10), 0)).not.toBeNull();     // Dial command to the Key
  const dirty = chunk("45", "00", 10); dirty[300] = 1;
  expect(g.output("dial", dirty, 0)).not.toBeNull();                    // padding after the data
});

test("reset empties the rate window and the mode", () => {
  const g = createGuard();
  for (let i = 0; i < 10; i++) g.output("base", lightReport("base", 0, "brightness", 10), i);
  expect(g.output("base", lightReport("base", 0, "brightness", 10), 20)).not.toBeNull();
  g.reset("base");
  expect(g.output("base", lightReport("base", 0, "brightness", 10), 21)).toBeNull();
});

// --- Every LED its own: reports 82 to 85 go only to an attachment the guard has itself seen answer as open firmware ---

/** A GET 2e reply: the version's 11 characters at byte 6. */
const firmwareReply = (version: string) => { const r = new Uint8Array(32); r[0] = 0x2e; r.set(new TextEncoder().encode(version), 6); return r; };
const BLINK = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
/** One of each of 82 to 85 that the contract takes, for a Module with 9 LEDs or more. */
const each = () => [busTimeReport("ask"), busTimeReport("set", 123456), timelineReport(2, BLINK), timelineReport(2, null), sourceReport(3, 3, { slot: 2, start: 77, phases: [0, 250, 500] }), sourceReport(0, 9, null), commitReport("at", 5000), commitReport("now"), commitReport("forget")];

test("a fresh guard refuses 82 to 85; one that saw the open firmware's version takes them; the vendor's version, or a reset, and they are refused again", () => {
  const g = createGuard();
  for (const r of each()) expect(g.output("knob", r, 0)).toBe(`output 02 ${hex(r, 2).slice(3)} is for a Module on the open firmware, and this one has not said it is`);
  g.got("knob", 0x2e, firmwareReply("90.00.01.00"));
  for (const r of each()) expect(g.output("knob", r, 0)).toBeNull();
  for (const r of each()) expect(g.output("base", r, 0)).not.toBeNull(); // each attachment by itself (and here each kind)
  g.got("knob", 0x2e, firmwareReply("01.00.04.00"));
  for (const r of each()) expect(g.output("knob", r, 0)).not.toBeNull();
  g.got("knob", 0x2e, firmwareReply("90.00.01.00"));
  g.reset("knob");
  for (const r of each()) expect(g.output("knob", r, 0)).not.toBeNull();
});

test("only GET 2e of a Base, a Fader module or a Knob module opens anything", () => {
  const g = createGuard();
  g.got("key", 0x3b, firmwareReply("90.00.01.00"));
  g.got("dial", 0x48, firmwareReply("90.00.01.00"));
  g.got("roller", 0x2e, firmwareReply("90.00.01.00"));
  g.got("fader", 0x33, firmwareReply("90.00.01.00"));
  for (const kind of ["base", "fader", "knob"] as const) for (const r of each()) expect(g.output(kind, r, 0)).not.toBeNull();
  // the Roller and the Key and Dial modules refuse all of 80 to 85, whatever was read
  const wide = (r: Uint8Array) => { const w = new Uint8Array(320); w.set(r); return w; };
  const streamed = b("02 80 00 01 ff 00 00", 64);
  for (const r of [...each(), streamed]) {
    expect(g.output("roller", r, 0)).not.toBeNull();
    for (const kind of ["key", "dial"] as const) { expect(g.output(kind, r, 0)).not.toBeNull(); expect(g.output(kind, wide(r), 0)).not.toBeNull(); }
  }
});

test("an open guard holds 82 to 85 to the contract", () => {
  const g = createGuard();
  for (const kind of ["base", "fader", "knob"] as const) g.got(kind, 0x2e, firmwareReply("90.00.01.00"));
  const no = (kind: "base" | "fader" | "knob", bytes: string) => expect([bytes, g.output(kind, b(bytes, 64), 0)]).not.toEqual([bytes, null]);
  const yes = (kind: "base" | "fader" | "knob", bytes: string) => expect([bytes, g.output(kind, b(bytes, 64), 0)]).toEqual([bytes, null]);
  // 84: the range must end within the Module's LEDs
  no("knob", "02 84 07 03 00"); yes("knob", "02 84 06 03 00"); no("knob", "02 84 09 01 00"); no("knob", "02 84 00 00 00");
  yes("fader", "02 84 00 28 00"); no("fader", "02 84 01 28 00"); yes("base", "02 84 15 01 00"); no("base", "02 84 15 02 00");
  no("fader", "02 84 00 1c 01 00 00 00 00 00"); // 28 LEDs on a Timeline
  yes("fader", "02 84 00 1b 01 00 00 00 00 00");
  no("knob", "02 84 00 01 02"); // a source that is neither
  no("knob", "02 84 00 01 01 10 00 00 00 00 00 00"); // slot 16
  no("knob", "02 84 00 01 00 01"); // a byte after the last field
  no("knob", "02 84 00 01 01 00 00 00 00 00 05 00 01"); // a byte after the one phase
  // 83
  no("knob", "02 83 10 00 00 00"); // slot 16
  yes("knob", "02 83 0f 00 00 00");
  no("knob", "02 83 00 00 00 01 00 00 ff 00 00 00"); // period 0 with a keyframe
  no("knob", "02 83 00 e8 03 00"); // a period with no keyframe
  no("knob", "02 83 00 e8 03 09"); // nine keyframes
  yes("knob", "02 83 00 e8 03 02 00 00 ff 00 00 00 f4 01 00 01 02 01");
  no("knob", "02 83 00 e8 03 02 f4 01 ff 00 00 00 f4 01 00 01 02 01"); // the second at is not above the first
  no("knob", "02 83 00 e8 03 02 f4 01 ff 00 00 00 00 00 00 01 02 01");
  no("knob", "02 83 00 e8 03 01 e8 03 ff 00 00 00"); // at equal to the period
  no("knob", "02 83 00 e8 03 01 00 00 ff 00 00 02"); // an unused flag bit
  no("knob", "02 83 00 e8 03 01 00 00 ff 00 00 00 01"); // a byte after the last keyframe
  // 82 and 85
  no("knob", "02 82 02"); no("knob", "02 82 00 01"); no("knob", "02 82 01 00 00 00 00 01"); yes("knob", "02 82 01 ff ff ff ff");
  no("knob", "02 85 03"); no("knob", "02 85 01 01"); no("knob", "02 85 02 00 00 00 00 01"); no("knob", "02 85 00 00 00 00 00 01"); yes("knob", "02 85 00 ff ff ff ff");
  // the length, as for every report
  expect(g.output("knob", commitReport("now").subarray(0, 32), 0)).not.toBeNull();
});

test("82 to 85 are not counted in the Lighting rate, which holds as before on either firmware", () => {
  const g = createGuard();
  g.got("knob", 0x2e, firmwareReply("90.00.01.00"));
  for (let i = 0; i < 40; i++) expect(g.output("knob", timelineReport(i % 16, BLINK), 5)).toBeNull();
  for (let i = 0; i < 10; i++) expect(g.output("knob", lightReport("knob", 0, "colour", "#ffffff"), 5)).toBeNull();
  expect(g.output("knob", lightReport("knob", 0, "colour", "#ffffff"), 6)).not.toBeNull(); // the 11th 2d in a second
  expect(g.output("knob", commitReport("now"), 6)).toBeNull();
});

test("80 is not sent yet, open or not", () => {
  const g = createGuard();
  const streamed = b("02 80 00 01 ff 00 00", 64);
  expect(g.output("knob", streamed, 0)).toBe("output 02 80 is not sent yet");
  g.got("knob", 0x2e, firmwareReply("90.00.01.00"));
  expect(g.output("knob", streamed, 0)).toBe("output 02 80 is not sent yet");
  expect(g.output("knob", b("02 81", 64), 0)).not.toBeNull(); // and nothing else between is anything
  expect(g.output("knob", b("02 86", 64), 0)).not.toBeNull();
});
