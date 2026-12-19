// Timelines: the short loops of colours an LED plays by itself. Pure code, shared by the Service, the simulated Module and
// (later) the Bench. The arithmetic is the firmware contract's ("The colour of an LED on a timeline" in the firmware
// repository's docs/per-led.md): whole numbers only, so every evaluator gives the same colour at the same bus time. The
// contract's test vectors are copied to test/vectors/timelines.json, and colourAt reproduces every one.

/** Red, green and blue, each 0 to 255. */
export type Rgb = readonly [number, number, number];

/** A moment in a Timeline: `at` ms into the loop the colour is `colour` (`#rrggbb`). `fade`: the colour before runs to it in a straight line; without, the colour before holds until `at` and then jumps. */
export interface Keyframe { at: number; colour: string; fade: boolean }

/** A loop of `period` ms: 1 to 8 keyframes, `at` rising and under the period. The loop closes: before the first keyframe comes the last. */
export interface Timeline { period: number; keyframes: Keyframe[] }

/** How many Timelines a Module holds, and how many keyframes one has at most. */
export const SLOTS = 16, KEYFRAMES_MAX = 8;
/** The longest period and the largest phase, in ms. */
export const PERIOD_MAX = 65535, PHASE_MAX = 65535;
/**
 * The share of each LED: the most red + green + blue the Service sends for one LED. From one reading of the vendor firmware
 * (its drive limit is LEDs x 3 x 110), not measured. It lives here and nowhere else.
 */
export const SHARE = 330;
/** A Module draws a frame at every bus time divisible by this. */
export const FRAME_MS = 20;

const COLOUR = /^#[0-9a-f]{6}$/i;

export function rgbOf(colour: string): Rgb {
  const n = parseInt(colour.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

export function colourOf(rgb: Rgb): string {
  return `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

const whole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/**
 * A copy of a valid Timeline, its colours in lower case; a `#rrggbb` string gives the steady colour, a Timeline of one
 * keyframe. Otherwise the sentence saying which rule is broken. Keyframes are counted from 1 in the sentences.
 */
export function timelineOf(v: unknown): Timeline | string {
  if (typeof v === "string") {
    return COLOUR.test(v) ? { period: 1, keyframes: [{ at: 0, colour: v.toLowerCase(), fade: false }] } : `${JSON.stringify(v)} is not a colour: a colour is #rrggbb`;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "a Timeline is { period, keyframes }, or a colour as #rrggbb";
  const { period, keyframes } = v as { period?: unknown; keyframes?: unknown };
  if (!whole(period, 1, PERIOD_MAX)) return `a Timeline's period is a whole number of ms from 1 to ${PERIOD_MAX}`;
  if (!Array.isArray(keyframes) || keyframes.length < 1 || keyframes.length > KEYFRAMES_MAX) return `a Timeline has 1 to ${KEYFRAMES_MAX} keyframes`;
  const out: Keyframe[] = [];
  for (let i = 0; i < keyframes.length; i++) {
    const k: unknown = keyframes[i], n = i + 1;
    if (typeof k !== "object" || k === null) return `keyframe ${n} is not { at, colour, fade }`;
    const { at, colour, fade } = k as { at?: unknown; colour?: unknown; fade?: unknown };
    if (!whole(at, 0, PERIOD_MAX)) return `keyframe ${n}'s at is a whole number of ms, 0 or more`;
    if (at >= period) return `keyframe ${n} is at ${at}: it must be under the period, ${period}`;
    if (i > 0 && at <= out[i - 1].at) return `keyframe ${n} is at ${at}: it must be after keyframe ${n - 1}, at ${out[i - 1].at}`;
    if (typeof colour !== "string" || !COLOUR.test(colour)) return `keyframe ${n}'s colour is not #rrggbb`;
    if (typeof fade !== "boolean") return `keyframe ${n} must say fade: true or false`;
    out.push({ at, colour: colour.toLowerCase(), fade });
  }
  return { period, keyframes: out };
}

/** The colour as it is sent for one LED: over a total of 330, each channel times 330 / total, rounded down. A colour within the share is not touched. */
export function share(colour: string): string {
  const [r, g, b] = rgbOf(colour), total = r + g + b;
  if (total <= SHARE) return colour.toLowerCase();
  return colourOf([Math.floor((r * SHARE) / total), Math.floor((g * SHARE) / total), Math.floor((b * SHARE) / total)]);
}

/** The Timeline with every keyframe's colour through the share. A copy. */
export function shared(t: Timeline): Timeline {
  return { period: t.period, keyframes: t.keyframes.map((k) => ({ at: k.at, colour: share(k.colour), fade: k.fade })) };
}

/**
 * Where an LED is in its loop (the contract's steps 1 and 2): `T` the bus time, `start` the bus time its loop began, both
 * unsigned 32-bit; their difference is read as a signed 32-bit number, so a start in the past or the future is read as such.
 */
export function posAt(period: number, T: number, start: number, phase: number): number {
  const d = ((T >>> 0) - (start >>> 0)) | 0;
  return (((d + phase) % period) + period) % period;
}

/** The colour a Timeline shows at bus time `T` (the contract's steps 1 to 5), before the Light's brightness and the drive limit. */
export function colourAt(t: Timeline, T: number, start: number, phase: number): Rgb {
  const k = t.keyframes, n = k.length, pos = posAt(t.period, T, start, phase);
  let i = n - 1;
  for (let x = 0; x < n; x++) if (k[x].at <= pos) i = x;
  const j = (i + 1) % n;
  const a = rgbOf(k[i].colour);
  if (n === 1 || !k[j].fade) return a;
  const mod = (v: number) => ((v % t.period) + t.period) % t.period;
  const L = mod(k[j].at - k[i].at) || t.period, e = mod(pos - k[i].at);
  const b = rgbOf(k[j].colour);
  const mix = (x: number, y: number) => Math.floor((x * (L - e) + y * e) / L);
  return [mix(a[0], b[0]), mix(a[1], b[1]), mix(a[2], b[2])];
}

/** The keyframe colour with the highest red + green + blue, the first of them when several tie: the most a Timeline ever asks of an LED. */
export function brightest(t: Timeline): string {
  let best = t.keyframes[0].colour, most = -1;
  for (const k of t.keyframes) {
    const [r, g, b] = rgbOf(k.colour);
    if (r + g + b > most) { most = r + g + b; best = k.colour; }
  }
  return best;
}

/** Equal for two Timelines exactly when their period and keyframes are equal. */
export function timelineKey(t: Timeline): string {
  return `${t.period}|${t.keyframes.map((k) => `${k.at}${k.fade ? "~" : ">"}${k.colour.toLowerCase()}`).join("|")}`;
}
