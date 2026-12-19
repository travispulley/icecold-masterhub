// What an Applet imports as "masterhub": defineApplet, the drawing kit, the sizes of the Screens, the Effects, and the types of
// what start(ctx) is given. An Applet is one file whose default export is defineApplet({ ... }). It runs in a Worker of its own,
// one per Placement.
import { SIZES } from "../constants";
import type { Keyframe, Timeline } from "../leds/timeline";
import type { Effect, Light, PresetInfo } from "../messages";
import type { Pixels } from "../pictures";
import { isVoid, KEY_WINDOWS as WINDOWS, type PlacesSpec, type Rect } from "../places";
import type { SettingSpec } from "./definitions";
import type { Neighbours, OtherPlacement, PictureSetting } from "./protocol";

export { draw } from "./kit";
export type { PictureInput } from "./kit";
/** The ten Effects a Light can run, in the Lighting protocol's order. */
export { EFFECTS } from "../messages";
export type { Effect, Keyframe, Light, Neighbours, OtherPlacement, Pixels, PictureSetting, PlacesSpec, PresetInfo, Rect, SettingSpec, Timeline };

/** The Key Screen, in pixels: Key windows and the Surface are rectangles of it. */
export const KEY_SCREEN = { width: SIZES.panel[0], height: SIZES.panel[1] } as const;
/**
 * The 15 Key windows of the default table, by Key index, in Screen pixels: each Key is one plain rectangle of the Screen. A
 * pixel of the Screen in none of them is a void pixel: it lies between the Keys and shows through none. This is the default,
 * right for designing a picture; it is not what a given Key module has, as a person can set a Module's own table. What the
 * Placement's own Module has is what it is given for its Keys: each Key's `window` and `inSurface`, and the `surface`.
 */
export const KEY_WINDOWS: readonly Readonly<Rect>[] = WINDOWS;
/**
 * Whether Key Screen pixel (x, y) is a void pixel by the default table: in none of KEY_WINDOWS (true, too, off the Screen).
 * For a Surface pixel, add `surface.x`, `surface.y` first. Like KEY_WINDOWS it is the default, not a given Module's truth:
 * on the Placement's own Module a pixel is void when it is in none of its Keys' `window`s.
 */
export { isVoid };
/** The Dial Screen, in pixels: the size of the picture `dial.show` takes. */
export const DIAL_SCREEN = { width: SIZES.dial[0], height: SIZES.dial[1] } as const;
/** The size of the picture a Key's `show` takes, in pixels: one Key slot, a little smaller than the Key window it lies in. */
export const KEY_PICTURE = { width: SIZES.key[0], height: SIZES.key[1] } as const;

type Value<T extends SettingSpec> = T extends { type: "number" } ? number : T extends { type: "toggle" } ? boolean : T extends { type: "picture" } ? PictureSetting : string;
/** The settings as start(ctx) gets them: what the person chose, else the default; a setting with neither is undefined. */
export type SettingValues<S extends Record<string, SettingSpec>> = { readonly [K in keyof S]: S[K] extends { default: unknown } ? Value<S[K]> : Value<S[K]> | undefined };

/**
 * A Light the Applet holds. What `set` leaves out is the hand-set Light's; `clear` lets the hand-set Light show again.
 * `leds`: the LEDs of that Light, by their number in it. Each plays what the Applet gives it while it is still its own: an LED
 * another Placement was placed on is that Placement's (see `own`).
 */
export interface LightControl {
  set(light: Partial<Light>): void;
  clear(): void;
  readonly leds: readonly Led[];
}

/**
 * Every Place says which Module it is on (its Module name: `key`, `fader2`), whether that Module is attached now, and when
 * that changes. What it last showed is put back when it joins.
 */
interface PlaceBase {
  readonly module: string;
  readonly present: boolean;
  on(event: "present", fn: (present: boolean) => void): void;
}

/** One LED. `play` gives it a Timeline, or a plain colour, that its Module runs by itself; `clear` gives it back to what is underneath. */
export interface Led extends PlaceBase {
  /** Its Place name: `knob:0.2`, `base.14`. */
  readonly place: string;
  /** Which Light of its Module it belongs to, and its number in that Light. */
  readonly light: number;
  readonly index: number;
  /** Where it sits in its Module's outline, 0 to 1: x to the right, y down. Assumed until the Modules have been measured. */
  readonly x: number;
  readonly y: number;
  /** Whether its Module lights each LED (the open firmware). False: its whole Light shows one steady colour instead. Changes with `present`. */
  readonly each: boolean;
  /**
   * Whether the LED is this Placement's own. An LED of a Light the Placement holds is its own until another Placement holds
   * that LED's own Place; an LED in `ctx.leds` always is. It says who holds the LED, not what shows there: what this
   * Placement plays on an LED that is not its own is kept underneath, and may still show while the other Placement shows
   * nothing on it (it has played nothing there, or it is not running).
   */
  readonly own: boolean;
  /**
   * `phase` (0 to 65535 ms) shifts this LED along the loop. `from`: "epoch" (the default) keeps it in step with every other
   * LED playing a Timeline of the same period, on any Module of the MasterHub; "now" begins the loop at this call.
   * Throws a TypeError for a Timeline that breaks a rule, saying which.
   */
  play(what: Timeline | string, options?: { phase?: number; from?: "epoch" | "now" }): void;
  clear(): void;
  on(event: "own", fn: (own: boolean) => void): void;
  on(event: "present", fn: (present: boolean) => void): void;
}

export interface Key extends PlaceBase {
  readonly index: number;
  readonly column: number;
  readonly row: number;
  /** Its Key window on the Key Screen, in Screen pixels, by its Key module's table of Key windows in force when the Placement started. A change to that table starts the Placement anew. */
  readonly window: Rect;
  /** Its Key window on the Surface: the same rectangle, from the Surface's top-left corner. */
  readonly inSurface: Rect;
  readonly down: boolean;
  /** A 72x72 picture (RGB or RGBA), laid on the Key slot; not smeared. Round it the rest of the Key window is black when the picture is opaque (RGB, or RGBA with no pixel whose alpha is under 255), and what lies beneath when it has a see-through pixel. */
  show(picture: Pixels): void;
  clear(): void;
  on(event: "down" | "up", fn: () => void): void;
  on(event: "present", fn: (present: boolean) => void): void;
}

/** The smallest rectangle of the Key Screen covering every Key window the Placement holds; only those windows show. */
export interface Surface extends Rect {
  /** A picture of exactly the Surface's size (RGB or RGBA). Whichever of a Key's `show` and this came last shows on that Key. */
  show(picture: Pixels): void;
  clear(): void;
}

export interface Fader extends PlaceBase {
  readonly index: number;
  /** Its position, 0 (bottom) to 100 (top). */
  readonly at: number;
  readonly light: LightControl;
  on(event: "move", fn: (at: number) => void): void;
  on(event: "present", fn: (present: boolean) => void): void;
}

export interface Knob extends PlaceBase {
  readonly index: number;
  readonly down: boolean;
  readonly light: LightControl;
  /** One Click: 1 clockwise, -1 counter-clockwise. */
  on(event: "turn", fn: (clicks: 1 | -1) => void): void;
  on(event: "down" | "up", fn: () => void): void;
  on(event: "present", fn: (present: boolean) => void): void;
}

/** One roller of a Roller module. It has no Light, no press and no picture: it is heard turning, and nothing is written to it. */
export interface Roller extends PlaceBase {
  readonly index: number;
  /** One Click: 1 down (the roller's top pushed toward the person at the Module's bottom edge), -1 up. A short stroke is many Clicks. */
  on(event: "turn", fn: (clicks: 1 | -1) => void): void;
  on(event: "present", fn: (present: boolean) => void): void;
}

export interface Dial extends PlaceBase {
  readonly down: boolean;
  /** A 240x240 picture (RGB or RGBA) on the Dial Screen. */
  show(picture: Pixels): void;
  clear(): void;
  on(event: "turn", fn: (clicks: 1 | -1) => void): void;
  on(event: "down" | "up", fn: () => void): void;
  on(event: "present", fn: (present: boolean) => void): void;
}

export interface Base extends PlaceBase {
  readonly light: LightControl;
}

/** A channel by name, shared by every running Placement that uses it. */
export interface Channel {
  /**
   * To every other running Placement listening on this channel, never to this one. `msg` must be JSON (it throws a TypeError
   * when it is not), and at most 64 KB once serialised: a longer one is dropped, and the first such in a run is logged.
   */
  send(msg: unknown): void;
  /** Calls `fn` with each message another Placement sends on this channel, as JSON gives it back, and who sent it. */
  on(fn: (msg: unknown, from: OtherPlacement) => void): void;
}

/** What `presets.current()` says, and each presets event carries. */
export interface PresetsCurrent {
  /** The slot (0 to 5; people count them 1 to 6) last loaded or saved; null when none has been, or it has been cleared since. */
  readonly slot: number | null;
  /** Whether anything has changed since that load or save: a write, a placing, an undo or a redo. */
  readonly changed: boolean;
}

/** The six Preset slots, as Clients load and save them. */
export interface Presets {
  /** The six slots in order, null for an empty one. */
  list(): (PresetInfo | null)[];
  current(): PresetsCurrent;
  /**
   * Loads a slot (0 to 5) as a Client's load does: resolves once it is in force, or rejects with an Error whose message is the
   * Service's sentence (`preset 3 is empty`). A Placement the Preset does not hold is stopped by the load, unless it is Pinned;
   * if that is this one, the promise never settles.
   */
  load(slot: number): Promise<void>;
  /** Calls `fn` whenever the list, the slot last loaded or saved, or whether anything changed since, changes. */
  on(fn: (current: PresetsCurrent) => void): void;
}

/** What start(ctx) is given. Only the Places the Placement holds are here. */
export interface Context<S = Record<string, unknown>> {
  /** The Placement's id. */
  readonly placement: string;
  readonly settings: S;
  /** Its Keys in reading order: left to right, then top to bottom. They are all on one Key module. */
  readonly keys: readonly Key[];
  /** Present when it holds a Key. */
  readonly surface?: Surface;
  /** Its Faders, its Knobs and its rollers, in the order the Placement lists them: they may be on several Modules (see each one's `module`). */
  readonly faders: readonly Fader[];
  readonly knobs: readonly Knob[];
  readonly rollers: readonly Roller[];
  readonly dial?: Dial;
  readonly base?: Base;
  /** The LEDs it holds by their own Places (`knob:0.2`, `base.14`), in the order the Placement lists them. Each is always its own. */
  readonly leds: readonly Led[];
  /**
   * Calls `fn` once per frame with the shared clock, while the Applet keeps up: a tick that comes while the last one's `fn`
   * (or the promise it returned) is still running is skipped. Returns the function that stops it.
   */
  frames(fn: (now: number) => void | Promise<void>): () => void;
  /** The shared clock, in ms: the same number in every Applet at one moment. */
  readonly clock: { now(): number };
  /**
   * The other Placements holding the Keys to the left, right, above and below one of its own Keys (a Key of `keys`, or its
   * index), on the same Key module. Its own Keys are never its neighbours; a side with no Key, or no other Placement on it, is absent.
   */
  neighbours(key: Key | number): Neighbours;
  /** Calls `fn` whenever any of its Keys' neighbours changes. */
  onNeighbours(fn: () => void): void;
  /** The channel of that name (1 to 100 characters): small JSON messages among all running Placements, relayed by the Service. */
  channel(name: string): Channel;
  readonly presets: Presets;
  /** One line to the Service's journal and the Bench's message log. */
  log(...parts: unknown[]): void;
  /** Runs when the Placement stops (removed, changed, restarted, the Service stopping); together they get 200 ms. */
  onStop(fn: () => void | Promise<void>): void;
  /** The Service's configuration folder, when it has one. */
  readonly configDir: string | undefined;
}

export interface AppletDefinition<S extends Record<string, SettingSpec> = Record<string, SettingSpec>> {
  name: string;
  description?: string;
  /** What it can be placed on. A Placement must fit it. */
  places: PlacesSpec;
  /** The fields a person fills in, by key. Changing a Placement's settings restarts it. */
  settings?: S;
  start(ctx: Context<SettingValues<S>>): void | Promise<void>;
}

/** An Applet: the file's default export. Gives `definition` back as it is, typed, so `ctx.settings` follows `settings`. */
export function defineApplet<S extends Record<string, SettingSpec> = {}>(definition: AppletDefinition<S>): AppletDefinition<S> {
  return definition;
}
