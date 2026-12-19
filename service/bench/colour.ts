// The colour picker's arithmetic, pure so it is tested without a browser. The picker is a disc: the angle is the hue, the
// distance from the centre is the saturation, and every place on it is a colour at full strength (one channel at 255), because a
// Light has its own brightness. Hue and saturation are OKLab's (Björn Ottosson, 2020), not HSV's: equal angles look like equal
// steps of hue, so green does not take a third of the disc, and a straight line from the centre keeps one hue as it pales.

/** Eight colours one click away. */
export const SWATCHES: readonly string[] = ["#ffffff", "#ff0000", "#ff8000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff"];

/** How many of the person's last colours are kept. */
export const RECENT = 6;

/** `#rrggbb` in lower case from six or three hex digits, with or without the `#`; null for anything else. */
export function parseHex(text: string): string | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text.trim());
  if (!m) return null;
  const d = m[1]!.toLowerCase();
  return `#${d.length === 3 ? [...d].map((c) => c + c).join("") : d}`;
}

/** `recent` with `colour` put first: each colour once, at most `max`, and anything that is not a colour dropped. */
export function remember(recent: readonly string[], colour: string, max = RECENT): string[] {
  const all = [colour, ...recent].map(parseHex).filter((c): c is string => c !== null);
  return [...new Set(all)].slice(0, max);
}

type Triple = [number, number, number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** Linear sRGB (0 to 1) to OKLab. */
function toOklab([r, g, b]: Triple): Triple {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** OKLab to linear sRGB; out of range when the colour is one sRGB cannot show. */
function fromOklab(L: number, a: number, b: number): Triple {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const turn = (degrees: number) => ((degrees % 360) + 360) % 360;

/** A linear colour's hue in degrees and its saturation: OKLab chroma over lightness. Black has neither: null. */
function polar(linear: Triple): { hue: number; sat: number } | null {
  const [L, a, b] = toOklab(linear);
  return L === 0 ? null : { hue: turn((Math.atan2(b, a) * 180) / Math.PI), sat: Math.hypot(a, b) / L };
}

/** The fully saturated colours at full strength, in order round the hues: red at 0, yellow at 1, green, cyan, blue, magenta, and red again at 6. */
function edge(t: number): Triple {
  const f = toLinear(t - Math.floor(t)), g = toLinear(1 - (t - Math.floor(t)));
  return ([[1, f, 0], [g, 1, 0], [0, 1, f], [0, g, 1], [f, 0, 1], [1, 0, g]] as Triple[])[Math.floor(t) % 6]!;
}

/** The difference between two hues as the short way round: -180 to 180. */
const short = (degrees: number) => turn(degrees + 180) - 180;

const PER_EDGE = 256;
let ring: { hue: number; sat: number }[] | undefined;

/**
 * Making a colour brighter or darker (scaling its linear channels) changes neither its hue nor its saturation, so each hue has
 * one greatest saturation, and the colour that has it is on the edge above. This walks the edge for the stretches that pass
 * through `hue` and closes in on the place. Next to blue the edge's hue doubles back for a moment, so a hue there is passed
 * more than once: the most saturated place is the one.
 */
function greatest(hue: number): number {
  const n = 6 * PER_EDGE;
  ring ??= Array.from({ length: n }, (_, i) => polar(edge(i / PER_EDGE))!);
  let most = 0;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!, span = short(ring[(i + 1) % n]!.hue - a.hue), want = short(hue - a.hue);
    if (span >= 0 ? want < 0 || want > span : want > 0 || want < span) continue;
    let lo = i / PER_EDGE, hi = (i + 1) / PER_EDGE;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2, at = short(polar(edge(mid))!.hue - a.hue);
      if (span >= 0 ? at < want : at > want) lo = mid; else hi = mid;
    }
    most = Math.max(most, polar(edge((lo + hi) / 2))!.sat);
  }
  return most;
}

const hex = (linear: Triple) => `#${linear.map((c) => Math.round(255 * fromLinear(Math.min(1, Math.max(0, c)))).toString(16).padStart(2, "0")).join("")}`;

/** The full-strength linear colour with this hue, at `share` (0 to 1) of the saturation `most`. */
function fullStrength(hue: number, share: number, most: number): Triple {
  const s = Math.min(1, Math.max(0, share)) * most;
  const rgb = fromOklab(1, s * Math.cos(radians(hue)), s * Math.sin(radians(hue)));
  const top = Math.max(...rgb);
  return [rgb[0] / top, rgb[1] / top, rgb[2] / top];
}

/** The colour at a place on the disc: `hue` in degrees (any angle), `sat` from 0 at the centre (white) to 1 at the rim. */
export function discColour(hue: number, sat: number): string {
  const h = turn(hue);
  return hex(fullStrength(h, sat, greatest(h)));
}

/** Where a colour sits on the disc. Its strength does not matter: a dark orange sits where orange does. Greys and black sit at the centre. */
export function discPlace(colour: string): { hue: number; sat: number } {
  const linear = [1, 3, 5].map((i) => toLinear(parseInt(colour.slice(i, i + 2), 16) / 255)) as Triple;
  const p = polar(linear);
  if (p === null || p.sat < 1e-4) return { hue: 0, sat: 0 };
  return { hue: p.hue, sat: Math.min(1, p.sat / greatest(p.hue)) };
}

/** The greatest saturation of each half degree of hue, worked out once: a disc has too many pixels to search for each. */
let table: Float64Array | undefined;
const STEPS = 720;
function greatestFast(hue: number): number {
  table ??= Float64Array.from({ length: STEPS }, (_, i) => greatest((i * 360) / STEPS));
  const at = (turn(hue) * STEPS) / 360, i = Math.floor(at) % STEPS, f = at - Math.floor(at);
  return table[i]! * (1 - f) + table[(i + 1) % STEPS]! * f;
}

/**
 * The disc as `size` by `size` RGBA pixels: hue 0 to the right and rising counter-clockwise, white at the centre, clear outside,
 * the rim's last pixel faded so the edge is smooth.
 */
export function discPixels(size: number): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(size * size * 4);
  const mid = (size - 1) / 2, radius = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - mid, dy = mid - y, d = Math.hypot(dx, dy);
      if (d > radius) continue;
      const hue = turn((Math.atan2(dy, dx) * 180) / Math.PI);
      const rgb = fullStrength(hue, d / (radius - 1), greatestFast(hue));
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(255 * fromLinear(Math.min(1, Math.max(0, rgb[c]!))));
      px[i + 3] = Math.round(255 * Math.min(1, radius - d));
    }
  }
  return px;
}
