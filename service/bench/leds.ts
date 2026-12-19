// The Bench's LEDs, pure so they are tested without a browser: what each LED's dot shows and where it sits in its Light's
// element. Nothing here is the Bench's own arithmetic or its own table: a played LED's colour is the Service's colourAt
// (leds/timeline.ts, the firmware contract's whole-number steps) at the Service's shared clock, and a dot's place is the
// Service's ledSeats (leds/layout.ts, whose tables are assumed until the Modules are measured), turned as the Module is drawn.
import { LEDS, ledSeats, unitIndex, type LedSeat } from "../src/leds/layout";
import { colourAt, colourOf } from "../src/leds/timeline";
import type { Turn } from "../src/lie";
import type { LightKind, ModuleEntry } from "../src/messages";
import type { ModuleName } from "../src/modules";
import { byPlace, isLed, lightPlaceOf, parsePlace, type LedPlace, type PlaceName } from "../src/places";
import { appletName, type Mirror } from "./mirror";
import { ledWords } from "./words";

/** The shared clock now, in whole ms: what the last hello said, plus the time since it was heard. Undefined with no clock told. */
export function clockNow(clock: number | null, heardAt: number, now: number): number | undefined {
  return clock === null ? undefined : Math.floor(clock + (now - heardAt));
}

/** What one LED's dot shows. */
export interface Dot {
  /** Its colour before the Light's brightness; undefined: it is its Light's, and is drawn as its Light is (colour, Effect and all). */
  colour?: string;
  /** It plays a Timeline of more than one keyframe on a Module that lights each LED: its colour changes with the clock. */
  moves: boolean;
  /** An Applet set it alone, whichever firmware its Module runs. */
  set: boolean;
}

/** What a Module's entry says of its LEDs: `true` when it lights each LED, `false` when it lights whole Lights, undefined when it says nothing (no such Module, one with no Lighting, a Service from before every LED its own). */
function eachOf(e: ModuleEntry | undefined): boolean | undefined {
  const leds = e && "leds" in e ? e.leds : undefined;
  return leds ? leds.each === true : undefined;
}

const ledOf = (place: PlaceName): LedPlace | undefined => { const p = parsePlace(place); return p && isLed(p) ? p : undefined; };

/**
 * What the dot of the LED `place` shows. `T`: the shared clock (clockNow); with none, a played LED shows the beginning of its
 * Timeline. On a Module that lights whole Lights, or one that says nothing of its LEDs, an LED set alone has no colour of its
 * own: its Light shows one steady colour, which the Service tells as the Light, and the dot is drawn as its Light is.
 */
export function dotOf(m: Mirror, place: PlaceName, T: number | undefined): Dot {
  const show = m.leds[place];
  if (!show) return { moves: false, set: false };
  const p = ledOf(place);
  if (!p || eachOf(m.modules?.[p.module]) !== true) return { moves: false, set: true };
  const t = show.timeline;
  const rgb = T === undefined ? colourAt(t, 0, 0, 0) : colourAt(t, T, show.start, show.phase);
  return { colour: colourOf(rgb), moves: t.keyframes.length > 1, set: true };
}

/** Whether any LED of a present Module that lights each LED plays a Timeline of more than one keyframe: only then does the Bench animate. */
export function anyMoves(m: Mirror): boolean {
  for (const [place, show] of Object.entries(m.leds)) {
    if (!show || show.timeline.keyframes.length < 2) continue;
    const e = m.modules?.[ledOf(place)?.module ?? ""];
    if (e?.present && eachOf(e) === true) return true;
  }
  return false;
}

/**
 * The LEDs of the Light `light` (its Place) that are set alone and show it, in LED order: those the Service tells of on a
 * Module that lights each LED. None on a Module that lights whole Lights, or one that says nothing of its LEDs: there the Light
 * shows one steady colour, which the Service tells as the Light.
 */
export function setAlone(m: Mirror, light: PlaceName): PlaceName[] {
  const at = parsePlace(light);
  if (!at || eachOf(m.modules?.[at.module]) !== true) return [];
  return Object.keys(m.leds).filter((place) => m.leds[place] && lightPlaceOf(place) === light).sort(byPlace);
}

/**
 * Whether the page draws a Light as a whole, its colour and Effect on its ring, track or bar, as the Module shows it. Not
 * while one of its LEDs is set alone on a Module that lights each LED: then the Module shows the Light's colour only on the
 * LEDs that are not, so the page draws it only on their dots, and the ring, track or bar shows no colour of the Light.
 */
export function lightWhole(m: Mirror, light: PlaceName): boolean {
  return setAlone(m, light).length === 0;
}

/** What on the page brings a dot that is simply its Light's into sight: a pick of an Applet that takes LEDs, the selection (in Set up), and the pointer over the tile of the dot's Module (in Set up). */
export interface Watching { pick: boolean; selected?: string; over: boolean }

/**
 * Whether the dot of the LED `place` is drawn. One set alone always is, on either firmware. One that is simply its Light's
 * is not: the Light's ring, track or bar says all there is, and an idle desk looks as it did before every LED its own. But for
 * four cases: its Light is drawn LED by LED (lightWhole: the dot carries the Light's colour); a pick is under way for an
 * Applet that takes LEDs; an LED of its Light is selected; or, `faint`, the pointer is over its Module's tile. A dot takes a
 * click only where it is drawn.
 */
export function dotLook(m: Mirror, place: PlaceName, w: Watching): "shown" | "faint" | "hidden" {
  const light = ledOf(place)?.lightPlace;
  if (light === undefined) return "hidden";
  if (m.leds[place] || !lightWhole(m, light) || w.pick) return "shown";
  if (w.selected !== undefined && ledOf(w.selected)?.lightPlace === light) return "shown";
  return w.over ? "faint" : "hidden";
}

const channels = (colour: string): number[] => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
const rgbOf = (c: number[]): string => `rgb(${c.map((x) => Math.round(x)).join(" ")})`;
/** How much of a colour the page draws at a Light's brightness (1 to 100): from half to all of it. */
const dimming = (brightness: number) => 0.5 + 0.5 * (brightness / 100);

/** A Light's colour as the page draws it at the Light's brightness (1 to 100): never under half, so effect animations stay free to use opacity. */
export function shade(colour: string, brightness: number): string {
  return rgbOf(channels(colour).map((c) => c * dimming(brightness)));
}

/**
 * The floor under a lit dot and the knee above it, as the strongest channel of the colour drawn, of 255. A colour an LED
 * plays has been through the share (white is 110 a channel) and a fade passes through every faint colour, so `shade` alone
 * leaves many a lit dot nearly black on the page.
 */
export const DOT_FLOOR = 80, DOT_KNEE = 160;

/**
 * A dot's colour as the page draws it: `shade`, but no lit dot under the floor. Where shade leaves the strongest channel at
 * the knee or over, it is shade's colour exactly. Under the knee every channel is lifted by one factor (the hue is kept), on a
 * straight line from the floor (for the faintest lit colour) to the knee: so a fade still fades, all the way, and steps to
 * black only where the LED shows nothing. `#000000` is drawn black.
 */
export function dotShade(colour: string, brightness: number): string {
  const c = channels(colour), strongest = Math.max(...c);
  if (strongest === 0) return rgbOf(c);
  const shaded = strongest * dimming(brightness);
  const drawn = shaded >= DOT_KNEE ? shaded : DOT_FLOOR + shaded * ((DOT_KNEE - DOT_FLOOR) / DOT_KNEE);
  return rgbOf(c.map((x) => x * (drawn / strongest)));
}

/** Who set an LED, for a sentence: the Applet by its name with the Placement's id, or where the Mirror was never told of the Placement, its id alone. */
function setBy(m: Mirror, placement: string): string {
  const applet = m.appletOf[placement];
  return applet === undefined ? `the Placement ${placement}` : `${appletName(m, applet)} (${placement})`;
}

/**
 * The inspector's line for a Light that is not drawn as a whole (lightWhole): how many of its LEDs are set alone and by which
 * Placements, in the order of their first LED, and where the Light's own colour and Effect still show. So a person who changes
 * the Light's colour knows where to look for it. Undefined for a Light drawn as a whole.
 */
export function aloneLine(m: Mirror, light: PlaceName): string | undefined {
  const alone = setAlone(m, light);
  const first = alone[0] === undefined ? undefined : ledOf(alone[0]);
  if (!first) return undefined;
  const of = LEDS[first.of].perLight, rest = of - alone.length;
  const by = [...new Set(alone.map((place) => m.leds[place]!.placement))].map((id) => setBy(m, id));
  const list = by.length === 1 ? by[0] : `${by.slice(0, -1).join(", ")} and ${by.at(-1)}`;
  const count = rest === 0 ? `All ${of} LEDs of this Light are` : `${alone.length} of the ${of} LEDs of this Light ${alone.length === 1 ? "is" : "are"}`;
  return `${count} set alone, by ${list}: its colour and Effect show on ${rest === 0 ? "none of them" : `the other ${rest}`}.`;
}

/** Whether any Module with Lighting that is plugged in lights whole Lights. */
export function anyWholeLights(m: Mirror): boolean {
  return Object.values(m.modules ?? {}).some((e) => e.present && eachOf(e) === false);
}

/**
 * The quarter turn that lays the Base's table (its long edges at the top and bottom) on the face board.ts draws 4 cells wide
 * and 6 tall. Assumed, as the table is: which long edge of the table is which side of the face is not known.
 */
export const BASE_TURN = 90;

/** A point turned clockwise about the origin by a Turn, x to the right and y down. */
function turned(x: number, y: number, turn: Turn): [number, number] {
  return turn === 90 ? [-y, x] : turn === 180 ? [-x, -y] : turn === 270 ? [y, -x] : [x, y];
}

/**
 * Where an LED's dot sits in its Light's element drawn with `turn`, in percent of that element's width and height from its
 * top left. The element is the Module's whole outline turned for a Base (its rim), the whole length of the Module for a
 * Fader's track, and the ring for a Knob. Throws RangeError for an LED there is not.
 *
 * Each seat's offset from a centre is turned clockwise, then scaled, then 50 is added. The Base: from the middle of the
 * outline, 100 a unit, so a seat on the outline's edge is on the element's edge. A track: from its own x at half the length,
 * 100 a unit along it, across it always 50. A ring: from the middle of its seats (their mean, which for seats spaced evenly
 * round a circle is its centre), scaled so that its farthest seat is at 50, on the element's edge.
 */
export function dotAt(kind: LightKind, light: number, led: number, turn: Turn): { left: number; top: number } {
  const seat = ledSeats(kind)[unitIndex(kind, light, led)];
  let dx: number, dy: number, scale = 100;
  if (kind === "base") [dx, dy] = [seat.x - 0.5, seat.y - 0.5];
  else if (kind === "fader") [dx, dy] = [0, seat.y - 0.5];
  else {
    const ring = ringOf(light);
    [dx, dy] = [seat.x - ring.x, seat.y - ring.y];
    scale = ring.far === 0 ? 0 : 50 / ring.far;
  }
  const [x, y] = turned(dx, dy, turn);
  return { left: 50 + x * scale, top: 50 + y * scale };
}

/** A ring's middle in the Knob module's outline, and how far its farthest seat is from it. */
function ringOf(light: number): { x: number; y: number; far: number } {
  const seats: LedSeat[] = ledSeats("knob").filter((s) => s.light === light);
  const x = seats.reduce((sum, s) => sum + s.x, 0) / seats.length, y = seats.reduce((sum, s) => sum + s.y, 0) / seats.length;
  return { x, y, far: Math.max(...seats.map((s) => Math.hypot(s.x - x, s.y - y))) };
}

const WHOLE_LIGHTS = "This Module lights whole Lights: its LEDs show as one, in one steady colour while any is set alone.";

/** The inspector's line for a Module that lights whole Lights; undefined for one that lights each LED, has no Lighting, or says nothing of its LEDs. */
export function wholeLightsLine(m: Mirror, module: ModuleName): string | undefined {
  return eachOf(m.modules?.[module]) === false ? WHOLE_LIGHTS : undefined;
}

/**
 * The lines the inspector shows for a selected LED: its name in words; its Light; what it plays and which Placement set it, or
 * that it is simply its Light's; and last, on a Module that lights whole Lights, that its LEDs show as one. None for a Place
 * that is not an LED.
 */
export function ledFacts(m: Mirror, place: PlaceName): string[] {
  const p = ledOf(place);
  if (!p) return [];
  const words = ledWords(place);
  const lines = [words, `One of the ${LEDS[p.of].perLight} LEDs of the Light of ${words.slice(words.indexOf(" of ") + 4)}.`];
  const show = m.leds[place];
  if (!show) lines.push("It is its Light's: nothing is set on it alone.");
  else {
    const by = `set by ${setBy(m, show.placement)}`;
    const t = show.timeline;
    if (t.keyframes.length === 1) lines.push(`Shows ${t.keyframes[0].colour}, ${by}.`);
    else {
      const shifted = show.phase === 0 ? "" : ` shifted by ${show.phase} ms`;
      const begun = show.start === 0 ? "in step with the shared clock" : "begun at its own moment";
      lines.push(`Plays a Timeline of ${t.period} ms${shifted} with ${t.keyframes.length} keyframes, ${begun}, ${by}.`);
    }
  }
  const whole = wholeLightsLine(m, p.module);
  if (whole) lines.push(whole);
  return lines;
}
