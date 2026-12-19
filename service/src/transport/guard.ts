// The safety guard: protocol.md's "What the Service sends" table, enforced on every report that reaches a Module.
// The report builders (protocol/reports.ts) only make allowed reports; this is the independent backstop behind them.
// It also holds the rules that need memory: the lockup rule (mode), the Lighting rate, and which firmware an attachment
// has itself said it runs: the reports of every LED its own (82 to 85) are the open firmware's, and none reaches a Module
// that has not answered GET 2e with a version whose first character is 9.
import { LIGHT_RATE_MAX, LIGHT_RATE_WINDOW_MS } from "../constants";
import { LEDS } from "../leds/layout";
import { KEYFRAMES_MAX, SLOTS } from "../leds/timeline";
import type { Kind } from "../messages";

export interface Guard {
  /** A refusal reason, or null to send. `now` is in ms, for the Lighting rate. */
  output(kind: Kind, report: Uint8Array, now: number): string | null;
  /** Records the mode on accept. */
  set(kind: Kind, report: Uint8Array): string | null;
  get(kind: Kind, reportId: number): string | null;
  /**
   * The reply to a GET, as the Transport read it: every one is shown here. A Base, Fader module or Knob module whose reply to
   * GET 2e is a version beginning with 9 counts as open firmware from then on, and 82 to 85 may go to it; any other version
   * there, and it does not.
   */
  got(kind: Kind, reportId: number, reply: Uint8Array): void;
  /** A new attachment: mode unknown, rate window empty, firmware unknown. */
  reset(kind: Kind): void;
}

const M0_LEN = 64, SCREEN_LEN = 320, FEATURE_LEN = 32, CHUNK_MAX = 312;

type M0Kind = "base" | "fader" | "knob";
const LIGHT_TARGET: Record<M0Kind, number> = { base: 0, fader: 1, knob: 2 };
const LIGHT_COUNT: Record<M0Kind, number> = { base: 1, fader: 5, knob: 3 };
const IMAGE_CMDS: Record<"key" | "dial", number[]> = { key: [0x35, 0x36], dial: [0x45] };
const MODE_CMD = { key: 0x3a, dial: 0x49 } as const;
const BRIGHTNESS_CMD = { key: 0x34, dial: 0x44 } as const;
const GET_ALWAYS: Record<Kind, number[]> = { base: [0x2e], fader: [0x2e, 0x33], knob: [0x2e], key: [], dial: [], roller: [0x2e] };
const GET_IN_SOFTWARE_MODE: Record<Kind, number[]> = { base: [], fader: [], knob: [], key: [0x3b], dial: [0x4b, 0x48], roller: [] };

/**
 * Every output report and every SET to the Roller module is refused: it has no Lighting, no mode and no Screen, and none has
 * been proven on the device (protocol.md, "Never-send list"). It is no M0 kind with Lighting and no Screen kind, so without
 * this the branches below would take it for one of those. The one thing it is sent is GET `2e`, its firmware version, which
 * was read from the device (protocol.md, "Roller module"): that is in GET_ALWAYS, and every other GET is refused there.
 */
const ROLLER_REFUSAL = "the roller module is sent only GET 2e";

/** The most LEDs one report 84 gives a Timeline (their phases end at byte 63), and where a GET 2e reply holds its version's first character. */
const SOURCE_LEDS_MAX = 27, VERSION_AT = 6, OPEN_FIRST = 0x39; // "9"

const isM0 = (k: Kind): k is M0Kind => k === "base" || k === "fader" || k === "knob";
const hx = (n: number) => n.toString(16).padStart(2, "0");
const zeroFrom = (r: Uint8Array, from: number) => { for (let i = from; i < r.length; i++) if (r[i] !== 0) return false; return true; };

export function createGuard(): Guard {
  /** Whether the last mode SET this process sent to the Key or Dial module was software mode. Unknown counts as no. */
  const software: Record<"key" | "dial", boolean> = { key: false, dial: false };
  /** When the last accepted Lighting reports to each Module went out. */
  const lighting: Record<M0Kind, number[]> = { base: [], fader: [], knob: [] };
  /** Whether this attachment has itself answered GET 2e as open firmware. Unknown counts as no. */
  const open: Record<M0Kind, boolean> = { base: false, fader: false, knob: false };

  /** A report 82 to 85 against the contract: its mode or ranges, and nothing after its last field. */
  function ledOutput(kind: M0Kind, r: Uint8Array): string | null {
    const cmd = r[1], pad = (from: number) => (zeroFrom(r, from) ? null : "padding is not 0");
    if (cmd === 0x82) {
      if (r[2] > 1) return `bus time mode ${r[2]} is not 0 or 1`;
      return pad(r[2] === 0 ? 3 : 7);
    }
    if (cmd === 0x83) {
      if (r[2] >= SLOTS) return `Timeline slot ${r[2]} is not 0 to ${SLOTS - 1}`;
      const period = r[3] | (r[4] << 8), n = r[5];
      if (period === 0) return n === 0 ? pad(6) : "an emptied slot has no keyframes";
      if (n < 1 || n > KEYFRAMES_MAX) return `${n} keyframes is not 1 to ${KEYFRAMES_MAX}`;
      let before = -1;
      for (let i = 0; i < n; i++) {
        const at = r[6 + 6 * i] | (r[7 + 6 * i] << 8);
        if (at >= period) return `keyframe at ${at} is not under the period ${period}`;
        if (at <= before) return `keyframe at ${at} is not after the one before it, at ${before}`;
        if (r[11 + 6 * i] > 1) return "a keyframe's unused flag bits are not 0";
        before = at;
      }
      return pad(6 + 6 * n);
    }
    if (cmd === 0x84) {
      const first = r[2], count = r[3];
      if (count < 1) return "a source for no LED";
      if (first + count > LEDS[kind].count) return `LEDs ${first} to ${first + count - 1} are not all within the ${kind} module's ${LEDS[kind].count}`;
      if (r[4] === 0) return pad(5);
      if (r[4] !== 1) return `source ${r[4]} is not 0 or 1`;
      if (count > SOURCE_LEDS_MAX) return `a Timeline for ${count} LEDs in one report, over ${SOURCE_LEDS_MAX}`;
      if (r[5] >= SLOTS) return `Timeline slot ${r[5]} is not 0 to ${SLOTS - 1}`;
      return pad(10 + 2 * count);
    }
    if (r[2] > 2) return `commit mode ${r[2]} is not 0, 1 or 2`;
    return pad(r[2] === 0 ? 7 : 3);
  }

  function lightingOutput(kind: M0Kind, r: Uint8Array, now: number): string | null {
    const cmd = r[1];
    if (cmd !== 0x2c && cmd !== 0x2d && cmd !== 0x2e) return `output 02 ${hx(cmd)} is not on the ${kind} allow list (Lighting 2c, 2d, 2e)`;
    if (r[2] !== LIGHT_TARGET[kind]) return `Lighting target ${hx(r[2])} is not the ${kind} module's (${hx(LIGHT_TARGET[kind])})`;
    const idx = r[3];
    if (kind === "base" ? idx !== 0 : idx !== 0xff && idx >= LIGHT_COUNT[kind]) return `${kind} has no Light ${idx}`;
    if (cmd === 0x2c) {
      if (r[4] > 9) return `effect ${r[4]} is not 0 to 9`;
      if (r[5] !== 0) return "Lighting save byte is not 0";
      if (!zeroFrom(r, 6)) return "padding is not 0";
    } else if (cmd === 0x2d) {
      if (r[7] !== 0) return "Lighting save byte is not 0";
      if (!zeroFrom(r, 8)) return "padding is not 0";
    } else {
      if (r[4] < 1 || r[4] > 100) return `brightness ${r[4]} is not 1 to 100`;
      if (!zeroFrom(r, 5)) return "padding is not 0";
    }
    const window = lighting[kind].filter((t) => t > now - LIGHT_RATE_WINDOW_MS);
    lighting[kind] = window;
    if (window.length >= LIGHT_RATE_MAX) return `more than ${LIGHT_RATE_MAX} Lighting reports a second to the ${kind} module`;
    window.push(now);
    return null;
  }

  function imageOutput(kind: "key" | "dial", r: Uint8Array): string | null {
    const cmd = r[1];
    if (!IMAGE_CMDS[kind].includes(cmd)) return `output 02 ${hx(cmd)} is not on the ${kind} allow list (image ${IMAGE_CMDS[kind].map(hx).join(", ")})`;
    const len = r[4] | (r[5] << 8);
    if (len > CHUNK_MAX) return `image chunk carries ${len} bytes, over ${CHUNK_MAX}`;
    const index = r[6];
    if (cmd === 0x36 ? index > 14 : index !== 0) return `image index ${index} is not valid for 02 ${hx(cmd)}`;
    if (r[7] > 1) return "image last flag is not 0 or 1";
    if (!zeroFrom(r, 8 + len)) return "padding is not 0";
    return null;
  }

  return {
    output(kind, r, now) {
      if (kind === "roller") return ROLLER_REFUSAL;
      if (r.length !== (isM0(kind) ? M0_LEN : SCREEN_LEN)) return `${kind} output report is ${r.length} bytes, not ${isM0(kind) ? M0_LEN : SCREEN_LEN}`;
      if (r[0] !== 0x02) return `not output report 2 (first byte ${hx(r[0])})`;
      if (!isM0(kind)) return imageOutput(kind, r);
      const cmd = r[1];
      if (cmd === 0x80) return "output 02 80 is not sent yet"; // streamed colours: a later stage, on either firmware
      if (cmd >= 0x82 && cmd <= 0x85) {
        // Not counted in the Lighting rate: that is the vendor firmware's limit, on its own reports.
        return open[kind] ? ledOutput(kind, r) : `output 02 ${hx(cmd)} is for a Module on the open firmware, and this one has not said it is`;
      }
      return lightingOutput(kind, r, now);
    },

    set(kind, r) {
      if (kind === "roller") return ROLLER_REFUSAL;
      if (isM0(kind)) return `the ${kind} module takes no feature SET`;
      if (r.length !== FEATURE_LEN) return `feature report is ${r.length} bytes, not ${FEATURE_LEN}`;
      if (r[0] !== 0x03) return `not feature report 3 (first byte ${hx(r[0])})`;
      const cmd = r[1];
      if (cmd === MODE_CMD[kind]) {
        if (r[2] > 1) return `mode ${r[2]} is not 0 or 1`;
        if (!zeroFrom(r, 3)) return "padding is not 0";
        software[kind] = r[2] === 1;
        return null;
      }
      if (cmd === BRIGHTNESS_CMD[kind]) {
        if (r[2] < 1 || r[2] > 100) return `brightness ${r[2]} is not 1 to 100`;
        if (!zeroFrom(r, 3)) return "padding is not 0";
        return null;
      }
      return `SET 03 ${hx(cmd)} is not on the ${kind} allow list (${hx(MODE_CMD[kind])}, ${hx(BRIGHTNESS_CMD[kind])})`;
    },

    get(kind, id) {
      if (GET_ALWAYS[kind].includes(id)) return null;
      if (!GET_IN_SOFTWARE_MODE[kind].includes(id)) return `GET ${hx(id)} is not on the ${kind} allow list`;
      if (kind !== "key" && kind !== "dial") return `GET ${hx(id)} is not on the ${kind} allow list`;
      return software[kind] ? null : `GET ${hx(id)} to the ${kind} module outside software mode wedges it (lockup rule)`;
    },

    got(kind, reportId, reply) {
      if (isM0(kind) && reportId === 0x2e) open[kind] = reply[VERSION_AT] === OPEN_FIRST; // read here, not taken on anyone's word
    },

    reset(kind) {
      if (kind === "key" || kind === "dial") software[kind] = false;
      else if (isM0(kind)) { lighting[kind] = []; open[kind] = false; } // the Roller module keeps nothing here: its one GET needs no memory
    },
  };
}
