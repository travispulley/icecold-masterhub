// The messages between the Applet host (in the Service) and an Applet's Worker. A Worker either reads a definition (`define`,
// answered by `definition` or `error`, then it is ended) or runs one Placement (`start`, then everything else). A running
// Worker answers each `ping` with a `pong` at once; one that stops answering is stuck. A message on a channel goes from one
// Worker to the host as JSON text, and on to every other Worker listening on that channel as the same text: the host never
// reads it.
import type { ControlEvent, Light, PresetInfo } from "../messages";
import type { ModuleName } from "../modules";
import type { Pixels } from "../pictures";
import type { PlaceName, Rect } from "../places";

/** A picture setting as an Applet gets it: the uploaded file's name and where it lies. */
export interface PictureSetting { file: string; path: string }
export type AppletSettingValue = string | number | boolean | PictureSetting;

/** What a Worker is told of one of its Keys: its Module's name, geometry in Key Screen pixels, and the Key's state at the start. */
export interface KeyStart { module: ModuleName; index: number; column: number; row: number; window: Rect; inSurface: Rect; present: boolean; down: boolean }

/**
 * What a Worker is told of one LED: its Place name and Module, its Light and its number there, where it sits in the Module's
 * outline, and, at the start: whether its Module is attached, whether that Module lights each LED, and whether the LED is
 * the Placement's own (false: another Placement holds the LED's own Place).
 */
export interface LedStart { place: PlaceName; module: ModuleName; light: number; index: number; x: number; y: number; present: boolean; each: boolean; own: boolean }

/** Another Placement, as an Applet is told of it: its id and its Applet's id. */
export interface OtherPlacement { placement: string; applet: string }

/** The other Placements holding the Keys beside one Key: each side is absent where there is no Key, or no other Placement holds it. */
export interface Neighbours { left?: OtherPlacement; right?: OtherPlacement; up?: OtherPlacement; down?: OtherPlacement }

/** The six Preset slots (null for an empty one), the slot last loaded or saved (null: none since, or it was cleared), and whether the state has changed since. */
export interface PresetsNow { slots: (PresetInfo | null)[]; slot: number | null; changed: boolean }

/** The most a channel message may be, as JSON text in UTF-8 bytes: 64 KB. A longer one is dropped by the host. */
export const CHANNEL_MESSAGE_MAX = 64 * 1024;
/** The longest channel name, in characters. */
export const CHANNEL_NAME_MAX = 100;

export interface StartMessage {
  type: "start";
  file: string; // the Applet's file
  placement: string;
  /** What the person chose, checked against the Applet's settings; a picture with its path. The Worker adds the defaults. */
  settings: Record<string, AppletSettingValue>;
  keys: KeyStart[]; // in reading order, all on one Key module
  surface: Rect | null; // on that Key module's Screen; null when it holds no Key
  faders: { module: ModuleName; index: number; present: boolean; at: number; leds: LedStart[] }[]; // in the order the Placement lists them; `leds`: those of its Light
  knobs: { module: ModuleName; index: number; present: boolean; down: boolean; leds: LedStart[] }[];
  rollers: { module: ModuleName; index: number; present: boolean }[];
  dial: { module: ModuleName; present: boolean; down: boolean } | null;
  base: { module: ModuleName; present: boolean; leds: LedStart[] } | null;
  leds: LedStart[]; // the LEDs it holds by their own Places, in the order the Placement lists them
  startedAt: number; // the monotonic clock at Service start (clock.ts): the shared clock is the time since then, in every thread
  configDir: string | undefined;
  neighbours: Record<number, Neighbours>; // by the index of each of its Keys
  presets: PresetsNow;
}

export type ToWorker =
  | { type: "define"; file: string }
  | StartMessage
  | { type: "control"; event: ControlEvent }
  | { type: "present"; module: ModuleName; present: boolean; each: boolean } // a Module it holds a Place on came or went; `each`: whether it lights each LED
  | { type: "led-own"; place: PlaceName; own: boolean } // an LED of a Light it holds was taken by another Placement, or given back
  | { type: "frame"; now: number }
  | { type: "ping" }
  | { type: "stop" }
  | { type: "neighbours"; neighbours: Record<number, Neighbours> } // after a change to any of them
  | { type: "channel"; channel: string; data: string; from: OtherPlacement } // a message another Placement sent, as it sent it
  | { type: "presets"; presets: PresetsNow } // after a change to any of it
  | { type: "preset-loaded"; request: number; error: string | null }; // the answer to `load-preset`: null once it is in force, else the refusal

export type FromWorker =
  | { type: "definition"; definition: unknown } // what the file's default export says of itself, for checkDefinition
  | { type: "ready" } // start(ctx) has been called
  | { type: "light"; place: PlaceName; light: Partial<Light> | null }
  | { type: "led"; place: PlaceName; show: { timeline: unknown; phase: number; from: "epoch" | "now" } | null } // what an LED plays; null: what is underneath
  | { type: "key"; index: number; pixels: Pixels | null }
  | { type: "surface"; pixels: Pixels | null }
  | { type: "dial"; pixels: Pixels | null }
  | { type: "frames"; on: boolean } // it wants frame ticks, or no longer does
  | { type: "framed" } // it has done with the last tick
  | { type: "log"; line: string }
  | { type: "error"; error: string } // the file could not be loaded, or an uncaught error or unhandled rejection
  | { type: "pong" } // the answer to a ping
  | { type: "stopped" } // its onStop functions are done
  | { type: "listen"; channel: string } // from now on, it gets what the other Placements send on that channel
  | { type: "channel"; channel: string; data: string } // a message to every other Placement listening, as JSON text
  | { type: "load-preset"; request: number; slot: number }; // answered by `preset-loaded` with the same request

/**
 * Why `px` is not RGB or RGBA of exactly width x height, as words; undefined when it is. The Worker checks before it sends
 * and the host again when a picture arrives.
 */
export function pixelsProblem(px: unknown, width: number, height: number): string | undefined {
  const want = `${width}x${height} RGB or RGBA`;
  if (typeof px !== "object" || px === null) return `a picture is { data, width, height }, ${want}`;
  const { data, width: w, height: h } = px as Partial<Pixels>;
  if (!(data instanceof Uint8Array)) return `a picture's data must be a Uint8Array, ${want}`;
  const n = width * height;
  if (w !== width || h !== height || (data.length !== n * 3 && data.length !== n * 4)) return `a picture of ${String(w)}x${String(h)}, ${data.length} bytes, is not ${want}`;
  return undefined;
}

/** Whether `name` can name a channel: text of 1 to CHANNEL_NAME_MAX characters. The Worker checks, and the host again. */
export function isChannelName(name: unknown): name is string {
  return typeof name === "string" && name.length > 0 && name.length <= CHANNEL_NAME_MAX;
}
