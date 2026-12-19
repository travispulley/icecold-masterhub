// Report builders: every byte from docs/protocol.md, "What the Service sends".
// Only reports on the allow list can be built here. The Key image report `02 36` is left out on purpose
// (the Service sends whole-panel images only), and so are fills and effect speed.
//
// The reports of every LED its own (`82` to `85`) are the open firmware's, by its contract (the firmware repository's
// docs/per-led.md): they are built here, and the guard lets them through only to an attachment that has itself answered
// GET `2e` with a version whose first character is `9`. `80` (streamed colours) is not built: it is not sent yet.
import { KEYFRAMES_MAX, PERIOD_MAX, PHASE_MAX, rgbOf, SLOTS, type Timeline } from "../leds/timeline";
import { EFFECTS, type Effect, type LightKind, type ScreenKind } from "../messages";

export type LightProp = "effect" | "colour" | "brightness";

const LIGHT_TARGET: Record<LightKind, number> = { base: 0x00, fader: 0x01, knob: 0x02 };
const LIGHT_COUNT: Record<LightKind, number> = { base: 1, fader: 5, knob: 3 };
const M0_REPORT_LEN = 64, SCREEN_REPORT_LEN = 320, FEATURE_LEN = 32, CHUNK = 312;
const IMAGE_CMD: Record<ScreenKind, number> = { key: 0x35, dial: 0x45 };
const MODE_CMD: Record<ScreenKind, number> = { key: 0x3a, dial: 0x49 };
const BRIGHTNESS_CMD: Record<ScreenKind, number> = { key: 0x34, dial: 0x44 };

/** Lighting output report (64 bytes, zero padded, save byte always 0). Throws on a value out of range. */
export function lightReport(kind: LightKind, index: number | "all", prop: LightProp, value: Effect | string | number): Uint8Array {
  let idx: number;
  if (kind === "base") idx = 0x00; // the Base's index is always 00
  else if (index === "all") idx = 0xff;
  else if (Number.isInteger(index) && index >= 0 && index < LIGHT_COUNT[kind]) idx = index;
  else throw new Error(`${kind} has no Light ${index}`);
  const r = new Uint8Array(M0_REPORT_LEN);
  r[0] = 0x02;
  r[2] = LIGHT_TARGET[kind];
  r[3] = idx;
  if (prop === "effect") {
    const e = EFFECTS.indexOf(value as Effect);
    if (typeof value !== "string" || e < 0) throw new Error(`effect must be one of ${EFFECTS.join(", ")}`);
    r[1] = 0x2c; r[4] = e; // r[5] is the save byte: 0
  } else if (prop === "colour") {
    if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) throw new Error("colour must be #rrggbb");
    r[1] = 0x2d; r[4] = parseInt(value.slice(1, 3), 16); r[5] = parseInt(value.slice(3, 5), 16); r[6] = parseInt(value.slice(5, 7), 16); // r[7] is the save byte: 0
  } else {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100) throw new Error("brightness must be 1 to 100");
    r[1] = 0x2e; r[4] = value;
  }
  return r;
}

/** Software mode on or off (hand back) for the Key or Dial module: SET `03 3a|49 01|00`, 32 bytes. */
export function modeReport(kind: ScreenKind, software: boolean): Uint8Array {
  const r = new Uint8Array(FEATURE_LEN);
  r[0] = 0x03; r[1] = MODE_CMD[kind]; r[2] = software ? 1 : 0;
  return r;
}

/** Screen brightness: SET `03 34|44 <level>`, 32 bytes. Brightness 0 wedges a Module, so it throws outside 1-100. */
export function brightnessReport(kind: ScreenKind, level: number): Uint8Array {
  if (!Number.isInteger(level) || level < 1 || level > 100) throw new Error("brightness must be 1 to 100");
  const r = new Uint8Array(FEATURE_LEN);
  r[0] = 0x03; r[1] = BRIGHTNESS_CMD[kind]; r[2] = level;
  return r;
}

/**
 * Chunks a JPEG into output reports `02 <35|45> <chunk LE16> <len LE16> <index 0> <last> <data>`, 320 bytes each.
 * It does not check the JPEG's shape or size: the fake MasterHub judges that, and the Service only ever hands it its own JPEGs.
 */
export function imageReports(kind: ScreenKind, jpeg: Uint8Array): Uint8Array[] {
  const count = Math.max(1, Math.ceil(jpeg.length / CHUNK));
  if (count > 0xffff) throw new Error("image needs more than 65535 chunks");
  const out: Uint8Array[] = [];
  for (let n = 0; n < count; n++) {
    const data = jpeg.subarray(n * CHUNK, (n + 1) * CHUNK);
    const r = new Uint8Array(SCREEN_REPORT_LEN);
    r[0] = 0x02; r[1] = IMAGE_CMD[kind];
    r[2] = n & 0xff; r[3] = n >> 8;
    r[4] = data.length & 0xff; r[5] = data.length >> 8;
    r[6] = 0; // index: the Key number only for the Key image report, which is never sent
    r[7] = n === count - 1 ? 1 : 0;
    r.set(data, 8);
    out.push(r);
  }
  return out;
}

/** Feature GET report ids. */
export const GET = {
  geometry: { key: 0x3b, dial: 0x4b },
  firmware: { base: 0x2e, fader: 0x2e, knob: 0x2e, roller: 0x2e, dial: 0x48 },
  faders: 0x33,
} as const;

/** The geometry replies a healthy Module gives (software mode only); anything else is handed back and ignored. */
export const GEOMETRY_REPLY = {
  key: "3b 0b 14 03 05 0f e0 01 10 01 01 48 48",
  dial: "4b 0b 14 00 00 00 f0 00 f0 00 01 f0 f0",
} as const;

/** The 11 ASCII bytes at offset 6 of a firmware GET reply, e.g. "01.00.04.00". */
export function firmwareOf(reply: Uint8Array): string {
  return String.fromCharCode(...reply.subarray(6, 17)).replace(/\0+$/, "");
}

/** The five Fader positions in a GET `33` reply: bytes 2 to 6. */
export function fadersOf(reply: Uint8Array): number[] {
  return Array.from(reply.subarray(2, 7));
}

/** "02 2d 02 01": the first `n` bytes (all by default) in hex, for logs and messages. */
export const hex = (b: Uint8Array, n?: number): string =>
  Array.from(n === undefined ? b : b.subarray(0, n), (x) => x.toString(16).padStart(2, "0")).join(" ");

// --- Every LED its own: the open firmware's reports, 64 bytes each, zero padded, numbers little-endian ---

/** The most LEDs one `84` gives a Timeline: their phases end at byte 63. */
export const SOURCE_LEDS_MAX = 27;

/** Whether a firmware version is the open firmware's: its first character is `9`. Nothing else tells it apart. */
export function isOpenFirmware(version: string | null | undefined): boolean {
  return typeof version === "string" && version[0] === "9";
}

const whole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const U32_MAX = 0xffffffff;

function open(command: number): Uint8Array {
  const r = new Uint8Array(M0_REPORT_LEN);
  r[0] = 0x02; r[1] = command;
  return r;
}

function le32(r: Uint8Array, at: number, v: number): void {
  r[at] = v & 0xff; r[at + 1] = (v >>> 8) & 0xff; r[at + 2] = (v >>> 16) & 0xff; r[at + 3] = (v >>> 24) & 0xff;
}

/** `82`, bus time: asks a Module for its bus time (`02 82 00`), or sets it to the estimate `T` (`02 82 01 <T LE32>`). Either is answered with an input report (see busTimeOf). */
export function busTimeReport(mode: "ask"): Uint8Array;
export function busTimeReport(mode: "set", T: number): Uint8Array;
export function busTimeReport(mode: "ask" | "set", T?: number): Uint8Array {
  const r = open(0x82);
  if (mode === "ask") return r;
  if (mode !== "set") throw new Error("bus time is asked or set");
  if (!whole(T, 0, U32_MAX)) throw new Error("a bus time is a whole number from 0 to 4294967295");
  r[2] = 0x01;
  le32(r, 3, T);
  return r;
}

/**
 * `83`, a Timeline into a slot, staged: `02 83 <slot> <period LE16> <n>` and `n` keyframes of 6 bytes (`at` LE16, red, green,
 * blue, flags: bit 0 is fade). `null` empties the slot: period 0, no keyframe. Throws for a slot outside 0 to 15 and for a
 * Timeline that breaks a rule of the contract.
 */
export function timelineReport(slot: number, t: Timeline | null): Uint8Array {
  if (!whole(slot, 0, SLOTS - 1)) throw new Error(`a Timeline slot is 0 to ${SLOTS - 1}`);
  const r = open(0x83);
  r[2] = slot;
  if (t === null) return r;
  if (!whole(t.period, 1, PERIOD_MAX)) throw new Error(`a period is 1 to ${PERIOD_MAX} ms`);
  if (!Array.isArray(t.keyframes) || t.keyframes.length < 1 || t.keyframes.length > KEYFRAMES_MAX) throw new Error(`a Timeline has 1 to ${KEYFRAMES_MAX} keyframes`);
  r[3] = t.period & 0xff; r[4] = t.period >> 8;
  r[5] = t.keyframes.length;
  let before = -1;
  t.keyframes.forEach((k, i) => {
    if (!whole(k.at, before + 1, t.period - 1)) throw new Error("a keyframe's at must be under the period and after the keyframe before it");
    if (typeof k.colour !== "string" || !/^#[0-9a-fA-F]{6}$/.test(k.colour)) throw new Error("colour must be #rrggbb");
    before = k.at;
    const [red, green, blue] = rgbOf(k.colour), at = 6 + 6 * i;
    r[at] = k.at & 0xff; r[at + 1] = k.at >> 8;
    r[at + 2] = red; r[at + 3] = green; r[at + 4] = blue;
    r[at + 5] = k.fade ? 1 : 0;
  });
  return r;
}

/**
 * `84`, a source for `count` LEDs from `first` (their numbers among the Module's LEDs), staged. `null` gives them back to
 * their Light's Effect: `02 84 <first> <count> 00`. With a Timeline: `02 84 <first> <count> 01 <slot> <start LE32>` and a phase
 * (LE16, ms) for each LED, at most 27 of them, `start` a bus time. Whether the range ends within the Module's LEDs is the
 * guard's to check, which knows the Module.
 */
export function sourceReport(first: number, count: number, source: null | { slot: number; start: number; phases: number[] }): Uint8Array {
  if (!whole(first, 0, 255) || !whole(count, 1, 255)) throw new Error("a run of LEDs is a first LED and a count of 1 or more");
  const r = open(0x84);
  r[2] = first; r[3] = count;
  if (source === null) return r;
  if (count > SOURCE_LEDS_MAX) throw new Error(`one report gives a Timeline to ${SOURCE_LEDS_MAX} LEDs at most`);
  if (!whole(source.slot, 0, SLOTS - 1)) throw new Error(`a Timeline slot is 0 to ${SLOTS - 1}`);
  if (!whole(source.start, 0, U32_MAX)) throw new Error("a start is a bus time: a whole number from 0 to 4294967295");
  if (!Array.isArray(source.phases) || source.phases.length !== count) throw new Error("each LED of the run has one phase");
  r[4] = 0x01; r[5] = source.slot;
  le32(r, 6, source.start);
  source.phases.forEach((phase, i) => {
    if (!whole(phase, 0, PHASE_MAX)) throw new Error(`a phase is 0 to ${PHASE_MAX} ms`);
    r[10 + 2 * i] = phase & 0xff; r[11 + 2 * i] = phase >> 8;
  });
  return r;
}

/** `85`, a commit of what is staged: at bus time `C` (`02 85 00 <C LE32>`), now (`02 85 01`), or forget what is staged (`02 85 02`). */
export function commitReport(mode: "at", C: number): Uint8Array;
export function commitReport(mode: "now" | "forget"): Uint8Array;
export function commitReport(mode: "at" | "now" | "forget", C?: number): Uint8Array {
  const r = open(0x85);
  if (mode === "at") {
    if (!whole(C, 0, U32_MAX)) throw new Error("a commit's time is a bus time: a whole number from 0 to 4294967295");
    le32(r, 3, C);
  } else if (mode === "now") r[2] = 0x01;
  else if (mode === "forget") r[2] = 0x02;
  else throw new Error("a commit is at a bus time, now, or forget");
  return r;
}

/** What a Module answers every `82` with: whether its bus time is set, whether a commit is waiting for its time, its bus time when it built the report, the commits it has carried out (modulo 256), and what it holds. */
export interface BusTime { set: boolean; waiting: boolean; time: number; commits: number; version: number; slots: number; keyframes: number }

/** The bus time report in an input report (`01 82 09 00` and 9 bytes of payload); undefined for anything else. */
export function busTimeOf(report: Uint8Array): BusTime | undefined {
  if (report.length < 13 || report[0] !== 0x01 || report[1] !== 0x82 || report[2] !== 0x09 || report[3] !== 0x00) return undefined;
  const time = (report[5] | (report[6] << 8) | (report[7] << 16) | (report[8] << 24)) >>> 0;
  return { set: (report[4] & 1) !== 0, waiting: (report[4] & 2) !== 0, time, commits: report[9], version: report[10], slots: report[11], keyframes: report[12] };
}
