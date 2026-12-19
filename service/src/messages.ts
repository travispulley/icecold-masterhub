// Message shapes exactly as docs/service-messages.md. Words follow GLOSSARY.md.
import type { AppletInfo } from "./applets/definitions";
import type { SettingValue } from "./arrangement";
import type { LedSeat } from "./leds/layout";
import type { Timeline } from "./leds/timeline";
import type { Cells, Turn } from "./lie";
import type { ModuleName } from "./modules";
import type { PlaceName, Range, Rect } from "./places";
import type { Settings, SettingsPatch } from "./settings";
import type { ShownMessage } from "./shown";

/** A Module's kind. A Module is named by its kind, or its kind and a number from 2 up (`key2`): see modules.ts. */
export type Kind = "base" | "key" | "fader" | "knob" | "dial" | "roller";
export type LightKind = "base" | "fader" | "knob";
export type ScreenKind = "key" | "dial";

/** The ten Effects, in protocol order 0-9. */
export const EFFECTS = ["off", "static", "breathing", "strobe", "spring", "cycling", "random", "wave", "water", "rainbow"] as const;
export type Effect = (typeof EFFECTS)[number];

export interface Light {
  colour: string; // "#rrggbb"
  brightness: number; // 1 to 100
  effect: Effect;
}

/** A filled Preset slot. */
export interface PresetInfo {
  name: string;
  savedAt: string; // ISO 8601, UTC
}

// --- Service to Client ---

/**
 * What every Module's `hello` entry says besides its hand-set look and Controls: whether it is plugged in, its kind, the Base
 * it is on (`hub`, that Base's Module name) and its pad there (`pad`, its USB port below the Base's top hub), both null when
 * unknown, where it lies on that Base (`cells`, the cells it covers, and `turn`, how far it is turned clockwise from the
 * right way up: see lie.ts), both null when the Module is on no Base the Service knows, on a pad the table of pads does not
 * hold, or on a Base the table does not fit (whose own `cells` are null), and the serial number its name is bound to, null
 * while no Module has the name. `cells` and `turn` follow from `hub`, `pad` and the kind, so they change exactly when those do.
 */
export interface ModuleCommon { present: boolean; kind: Kind; hub: ModuleName | null; pad: string | null; cells: Cells | null; turn: Turn | null; serial: string | null }
/**
 * What every Module with Lighting says of its firmware and its LEDs. `firmware`: the version it last answered with when it
 * joined; null before its first join. `leds.count`: how many LEDs it has; `leds.seats`: for each, by its number among the
 * Module's LEDs, its Light, its number in that Light and where it sits in the Module's outline (x and y from 0 to 1, x to the
 * right, y down; the tables are assumed, see leds/layout.ts); `leds.each`: true when it lights each LED (the open firmware),
 * false when it lights whole Lights (the vendor firmware, and before its first join).
 */
export interface LitCommon { firmware: string | null; leds: { count: number; each: boolean; seats: LedSeat[] } }
export type BaseEntry = ModuleCommon & LitCommon & { kind: "base"; light: Light };
/**
 * A Key module: `screen.width` and `screen.height` are its canvas (480, 272); `windows` is its table of Key windows in force
 * (`custom` false when that is the default); each Key says its Key window by that table, a rectangle of that canvas, and the
 * nudge of its hand-set Key image. `screen.void`: whether its void pixels are sent black or as they were
 * written. `screen.probe`: the probe set on it, which its Screen shows in place of everything else; null when there is none.
 */
export type KeyEntry = ModuleCommon & {
  kind: "key";
  screen: { brightness: number; void: VoidLook; panel: string | null; width: number; height: number; probe: ProbePicture | null };
  windows: WindowsNow;
  keys: { down: boolean; image: string | null; window: Rect; nudge: Nudge }[];
};
/**
 * A Key module's table of Key windows in force: for each of the five columns of Keys the first and the last column of pixels
 * of its windows, for each of the three rows of Keys the first and the last row, both ends in. `custom`: true when it is one
 * a person set for that Module, false when it is the default.
 */
export interface WindowsNow { columns: readonly Range[]; rows: readonly Range[]; custom: boolean }
export type FaderEntry = ModuleCommon & LitCommon & { kind: "fader"; faders: { at: number; light: Light }[] };
export type KnobEntry = ModuleCommon & LitCommon & { kind: "knob"; knobs: { down: boolean; light: Light }[] };
export type RollerEntry = ModuleCommon & { kind: "roller"; rollers: Record<string, never>[] };
export type DialEntry = ModuleCommon & { kind: "dial"; down: boolean; screen: { brightness: number; image: string | null } };
/** One Module as `hello` lists it, and as a `module` message carries it. */
export type ModuleEntry = BaseEntry | KeyEntry | FaderEntry | KnobEntry | DialEntry | RollerEntry;

export interface Hello {
  type: "hello";
  protocol: number;
  /** Every Module by its name. The six kind names are always there; a later name (`key2`) from when a Module first claims it. */
  modules: { base: BaseEntry; key: KeyEntry; fader: FaderEntry; knob: KnobEntry; dial: DialEntry; roller: RollerEntry } & Record<ModuleName, ModuleEntry>;
  presets: (PresetInfo | null)[]; // the six slots in order; null for an empty one
  history: HistoryState;
  /**
   * What the MasterHub shows: each Light where an Applet shows, and, under the name of each Module with a Screen, the number
   * of that Screen's newest picture (`GET /shown/<module>`).
   */
  shown: { lights: { place: PlaceName; light: Light }[]; key: number; dial: number; [module: ModuleName]: number | { place: PlaceName; light: Light }[] };
  /**
   * Every LED that is not simply its Light, in Place order: what it plays, and which Placement set it. Only what shows: what
   * a Light's holder set under an LED another Placement holds is not listed.
   */
  leds: { place: PlaceName; show: LedShow }[];
  /** The shared clock when this `hello` was made, in ms: a `start` is a time on it, and a Client draws a played LED from it. */
  clock: number;
  /** The Applets that can be placed, by id; empty until the Service has read its Applet folders (an `applets` message follows). */
  applets: AppletInfo[];
  /** Every Placement in force, the Pinned first. */
  placements: PlacementInfo[];
  /** What a person chose for the Service itself: when the MasterHubs go dark, and what the first touch in the dark does. */
  settings: Settings;
  /** True while the MasterHubs are dark: every Screen black at brightness 1 and every Light off, over everything, changing nothing. */
  dark: boolean;
  /** The computer's displays as the Service last read them: `unknown` when it has nowhere to read them or none is connected. */
  display: DisplayState;
  /** Present, and true, only when the MasterHub is simulated (`bun run sim`): no device is attached, and `simulate` operates it. */
  simulated?: true;
}

/**
 * What an LED plays: `timeline`, as it is sent (every colour after the share of 330 an LED); `phase`, how far along the loop
 * this LED is shifted, in ms; `start`, when its loop began, on the shared clock (0: the Service's epoch, so everything that
 * plays from the epoch is in step); `placement`, the Placement that set it. Where the LED is in its loop at shared-clock time
 * `T` is `(T - start + phase) mod period`, and its colour there is the Timeline's (leds/timeline.ts, colourAt).
 */
export interface LedShow { timeline: Timeline; phase: number; start: number; placement: string }

/** To every Client: what an LED plays from now on, or `null`: it is simply its Light again. */
export interface LedMessage { type: "led"; place: PlaceName; show: LedShow | null }

/**
 * `running`; `blocked`: a Pinned Placement holds one of its Places; `missing`: its Applet is not listed, or its Places no
 * longer fit the Applet; `failed`: its Worker failed, and it stays stopped until restarted.
 */
export type PlacementState = "running" | "blocked" | "missing" | "failed";

/** A Placement as Clients see it. `error` says why it is not running, or what last went wrong; null when nothing has. */
export interface PlacementInfo {
  placement: string; // its id, given by the Service
  applet: string;
  places: PlaceName[];
  settings: Record<string, SettingValue>; // what a person chose; the Applet's defaults fill in the rest
  pinned: boolean;
  state: PlacementState;
  error: string | null;
}

/** To every Client: a Placement placed or changed (always full), or removed. `id` only on the writer's copy. */
export type PlacementEcho = ({ type: "placement"; id?: string } & PlacementInfo) | { type: "placement"; placement: string; removed: true; id?: string };

/** To every Client: the Applets that can be placed, whenever the list changes (first when the Service has read its folders). */
export interface AppletsMessage {
  type: "applets";
  applets: AppletInfo[];
}

/** To every Client: a line a Placement logged, or one the Service says about it (a message it dropped, a failure). */
export interface AppletLogMessage {
  type: "applet-log";
  placement: string;
  line: string;
}

/** What a Control did, as an input report says it: a Control event without the Module it happened on. */
export type InputChange =
  | { type: "key"; index: number; down: boolean }
  | { type: "fader"; index: number; at: number }
  | { type: "knob"; index: number; clicks: 1 | -1 }
  | { type: "knob"; index: number; down: boolean }
  | { type: "dial"; clicks: 1 | -1 }
  | { type: "dial"; down: boolean }
  | { type: "roller"; index: number; clicks: 1 | -1 }; // a step of a roller: one report from the Module, not one detent

/** One per change of a Control: `type` is the Control's kind, `module` the name of the Module it is on. */
export type ControlEvent = InputChange & { module: ModuleName };

/** A Module joined or left: inside the Service, before it is told to Clients with the Module's whole entry. */
export interface ModuleChange {
  type: "module";
  module: ModuleName;
  present: boolean;
}

/**
 * A Module joined or left, or something else its entry says changed (its Base, its pad, the serial its name is bound to): the
 * Module's name and its whole `hello` entry, so a Client learns of a Module first seen in mid-session. `forgotten`: the name
 * is gone, with everything kept under it. `id` only on the copy of the Client whose `module` write caused it.
 */
export type ModuleMessage =
  | ({ type: "module"; module: ModuleName; id?: string } & ModuleEntry)
  | { type: "module"; module: ModuleName; forgotten: true; present: false; id?: string };

/**
 * What a Key module's Screen is sent for its void pixels (those in no Key window): `black`, the default, so nothing lit between
 * the Keys bleeds into a window's edge, or `shown`, as they were written. Part of the hand-set look.
 */
export type VoidLook = "black" | "shown";
export const VOID_LOOKS: readonly VoidLook[] = ["black", "shown"];

/** How far a Key's hand-set image is moved from its Key slot, in canvas pixels: whole numbers, -5 to 5 each way. */
export interface Nudge { x: number; y: number }

/** One per Light, always full; `index` is absent for the Base. `id` only on the writer's copy. */
export interface LightEcho extends Light {
  type: "light";
  module: ModuleName; // a Base, a Fader module or a Knob module
  index?: number;
  id?: string;
}

/** A Screen's hand-set values as they are now, always full: the brightness, and for a Key module its void. `id` only on the writer's copy. */
export interface ScreenEcho {
  type: "screen";
  module: ModuleName; // a Key module or a Dial module
  brightness: number;
  void?: VoidLook; // a Key module's; a Dial Screen has none
  id?: string;
}

export interface ImageEcho {
  type: "image";
  module: ModuleName; // a Key module or a Dial module
  index?: number; // a Key image
  panel?: true; // the whole-panel image
  url: string | null; // null for black
  id?: string;
}

/** To every Client: the nudge of one Key's hand-set image, as it is now. `id` only on the writer's copy. */
export interface NudgeEcho {
  type: "nudge";
  module: ModuleName; // a Key module
  index: number;
  x: number;
  y: number;
  id?: string;
}

/**
 * What a probe shows on a Key Screen, in place of everything else: one white line on black, one pixel wide (a column of the
 * canvas at x `at`, 0 to 479, or a row at y `at`, 0 to 271), or the ruler picture (probe.ts).
 */
export type ProbePicture = { show: "column" | "row"; at: number } | { show: "ruler" };

/** To every Client: the probe of one Key module as it is now; `show: null` when it has none. `id` only on the writer's copy. */
export interface ProbeEcho {
  type: "probe";
  module: ModuleName; // a Key module
  show: ProbePicture["show"] | null;
  at?: number; // with a column or a row only
  id?: string;
}

/** To every Client: the table of Key windows of one Key module as it is in force now. `id` only on the writer's copy. */
export interface WindowsEcho extends WindowsNow {
  type: "windows";
  module: ModuleName; // a Key module
  id?: string;
}

/** Whether the computer's displays are on, all off, or not to be read (no folder to read, or no connected connector). */
export type DisplayState = "on" | "off" | "unknown";

/** To every Client: the settings as they are now, always full, with the displays' state as it is read then. `id` only on the writer's copy. */
export interface SettingsEcho extends Settings {
  type: "settings";
  display: DisplayState;
  id?: string;
}

/** To every Client: the MasterHubs went dark, or woke. `id` only on the copy of the Client whose `dark` write it answers. */
export interface DarkMessage {
  type: "dark";
  dark: boolean;
  id?: string;
}

export type ErrorCode = "bad-message" | "bad-value" | "bad-image" | "too-big" | "not-simulated";

export interface ErrorMessage {
  type: "error";
  code: ErrorCode;
  message: string;
  id?: string;
}

/** One undo or redo step as every Client is told it: its words, the colour before and after when it changed one, and when it was made (ms since 1970). */
export interface HistoryStep { text: string; from?: string; to?: string; when: number }

/** The steps, oldest first; `at` of them are in force. `undo` is `at`, `redo` is `steps.length - at`. */
export interface HistoryState { undo: number; redo: number; at: number; steps: HistoryStep[] }

/**
 * The undo and redo steps; sent to every Client whenever what it says changes (so once for each write of a gesture that
 * changes the gesture's step, with the counts as they were), and after every undo, redo and Preset load.
 */
export interface HistoryMessage extends HistoryState {
  type: "history";
  id?: string; // after an undo, redo or Preset load, on its sender's copy only
}

/** To the sender only: an uploaded file is kept, under the SHA-256 of its bytes in hex, which a `picture` setting names. */
export interface FileMessage {
  type: "file";
  file: string;
  id?: string;
}

/** A Preset slot after a save or clear. `id` only on the sender's copy. */
export interface PresetEcho {
  type: "preset";
  slot: number;
  name: string | null; // null: the slot is empty now
  savedAt?: string;
  id?: string;
}

export type ServerMessage =
  | Hello | ControlEvent | ModuleMessage | LightEcho | ScreenEcho | ImageEcho | NudgeEcho | ProbeEcho | WindowsEcho | ErrorMessage | HistoryMessage | PresetEcho | ShownMessage
  | SettingsEcho | DarkMessage | PlacementEcho | AppletsMessage | AppletLogMessage | FileMessage | LedMessage;

// --- Client to Service ---

export interface LightWrite {
  type: "light";
  module: ModuleName; // a Base, a Fader module or a Knob module
  index?: number; // absent on the Fader or Knob module sets every Light; the Base has none
  colour?: string;
  brightness?: number;
  effect?: Effect;
  id?: string;
  gesture?: string; // consecutive writes from one Client with the same gesture are one undo step; not echoed
}

/** Sets a Screen's brightness, a Key module's void, or both: it carries at least one. What it leaves out stays as it is. */
export interface ScreenWrite {
  type: "screen";
  module: ModuleName; // a Key module or a Dial module
  brightness?: number;
  void?: VoidLook; // a Key module only
  id?: string;
  gesture?: string;
}

/** Sets the nudge of one Key's hand-set image: `x` and `y` are the new nudge, not a step. It moves nothing else. */
export interface NudgeWrite {
  type: "nudge";
  module: ModuleName; // a Key module
  index: number; // 0 to 14
  x: number; // whole pixels, -5 to 5: positive is right
  y: number; // whole pixels, -5 to 5: positive is down
  id?: string;
  gesture?: string; // as for `light`: a run of arrow presses is one undo step
}

/**
 * Sets, changes or ends (`show: null`) the probe of one Key module: what its Screen shows over everything else while it is
 * set. No part of the hand-set look: not saved, no undo step, untouched by undo, redo and Preset loads. It ends when the
 * Client that wrote it last disconnects, when the Module is forgotten, and when the Service stops.
 */
export interface ProbeWrite {
  type: "probe";
  module: ModuleName; // a Key module
  show: ProbePicture["show"] | null;
  at?: number; // a column's x (0 to 479) or a row's y (0 to 271); none with the ruler or null
  id?: string;
}

/**
 * Sets the table of Key windows of one Key module (`columns`: five ranges, `rows`: three, each `[first, last]`, both ends
 * in), or puts the default back (both null). The table belongs to the Module, not to the hand-set look: it is kept by the
 * Module's serial number, is no undo step, and no undo, redo or Preset load touches it.
 */
export interface WindowsWrite {
  type: "windows";
  module: ModuleName; // a Key module
  columns: readonly Range[] | null;
  rows: readonly Range[] | null; // null exactly when `columns` is
  id?: string;
}

/** Changes any of the settings: what it leaves out stays as it is. Kept at once (settings.json), outside every state: no undo step. */
export interface SettingsWrite extends SettingsPatch {
  type: "settings";
  id?: string;
}

/** Makes the MasterHubs dark now, or wakes them now. Dark asked for this way stays until a Control is touched or a Client wakes it. */
export interface DarkWrite {
  type: "dark";
  dark: boolean;
  id?: string;
}

/** Goes `steps` undo (or redo) steps as one action; refused whole, `bad-value`, when there are fewer. */
export interface UndoWrite {
  type: "undo" | "redo";
  steps?: number; // a whole number, 1 or more; absent: 1
  id?: string;
}

export interface PresetWrite {
  type: "preset";
  slot: number; // 0 to 5; people see 1 to 6
  action: "save" | "load" | "clear";
  name?: string; // save only, trimmed: absent keeps the slot's name, or "Preset <slot + 1>" for an empty slot
  id?: string;
}

/**
 * Places an Applet on these Places as a new Placement. The Places are checked here; the Applet, whether the Places fit it,
 * the settings (against the Applet's own) and whether a Place is held are checked by the Service when the write takes its turn.
 */
export interface PlaceWrite {
  type: "place";
  applet: string;
  places: PlaceName[]; // at least one, none twice
  settings?: Record<string, unknown>; // absent: none chosen, every setting its default
  pinned?: boolean;
  history?: false; // the change is made as ever, and is no undo step (see PlacementWrite)
  id?: string;
}

/** Changes one Placement: exactly one of `settings` (all of them, replacing what it had), `places`, `pinned`, `restart`, `remove`. */
export interface PlacementWrite {
  type: "placement";
  placement: string;
  settings?: Record<string, unknown>;
  places?: PlaceName[];
  pinned?: boolean;
  restart?: true;
  remove?: true;
  /**
   * With `false` the change is made, echoed and saved as ever and makes no undo step: both stacks stay as they are, and it is
   * part of the state in force from then on. For a Client that arranges things itself for a while (the Bench's Tour), so what
   * the person did is not buried under it.
   */
  history?: false;
  id?: string;
}

/**
 * Changes which Module has which Module name: exactly one of `swap` (the two names, of one kind, change hands: everything kept
 * under a name stays with the name, so the look and the Placements of each now show on the other Module) or `forget` (the
 * name is unbound, and everything kept under it dropped: only for a Module that is not plugged in and holds no Place of a
 * Placement in force). Neither is an undo step. Answered with `module` messages.
 */
export interface ModuleWrite {
  type: "module";
  module: ModuleName;
  swap?: ModuleName;
  forget?: true;
  id?: string;
}

/**
 * One thing a hand does to a simulated MasterHub: a Control operated (a Key pressed or let go, a Fader moved, a Knob or the
 * Dial turned by `clicks` Clicks, clockwise when positive, or pressed or let go; a roller of a Roller module stepped by `clicks`
 * Clicks, `+1` down and `-1` up), on the Module `module` names (absent: the
 * first of the Control's kind); a Module plugged in or pulled out; or something added that was never there. The fields are
 * the Control events' and the `module` message's own.
 */
export type Operation =
  | { control: "key"; index: number; down: boolean; module?: ModuleName }
  | { control: "fader"; index: number; at: number; module?: ModuleName }
  | { control: "knob"; index: number; clicks: number; module?: ModuleName }
  | { control: "knob"; index: number; down: boolean; module?: ModuleName }
  | { control: "dial"; clicks: number; module?: ModuleName }
  | { control: "dial"; down: boolean; module?: ModuleName }
  | { control: "roller"; index: number; clicks: number; module?: ModuleName }
  | { module: ModuleName; present: boolean }
  | { add: "masterhub" } // a whole MasterHub that was never there: a Base and a Module of each kind but the Roller module
  | { add: Kind; hub?: ModuleName }; // one Module that was never there, on the MasterHub of that Base (absent: the first)

/** A hand on a simulated MasterHub (see Operation). A Service that drives a real one refuses it, `not-simulated`. */
export type SimulateWrite = { type: "simulate"; id?: string } & Operation;

/** The JSON header of a binary image frame: header, one 0x0A byte, then the PNG or JPEG bytes. */
export interface ImageHeader {
  type: "image";
  module: ModuleName; // a Key module (with `index` or `panel`) or a Dial module
  index?: number;
  panel?: boolean;
  id?: string;
}

/** The JSON header of an upload: header, one 0x0A byte, then the file's bytes, at most 16 MB. Answered with `file`. */
export interface FileHeader {
  type: "file";
  id?: string;
}
