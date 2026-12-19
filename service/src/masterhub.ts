// The held state of the MasterHub: what each Module shows and holds, from the defaults at start.
// An absent Module keeps its state. Clients' writes are validated here and taken into it.
import { DEFAULTS, LIGHT_COUNT, MAX_GESTURE_LENGTH, MAX_IMAGE_BYTES, MAX_PRESET_NAME, NUDGE_MAX, PRESET_SLOTS, PROTOCOL, presetName, SIMULATE_CLICKS_MAX, SIZES } from "./constants";
import type { Placement } from "./arrangement";
import { EFFECTS, VOID_LOOKS, type ControlEvent, type Effect, type FileHeader, type Hello, type ImageEcho, type ImageHeader, type Kind, type Light, type LightEcho, type LightKind, type LightWrite, type ModuleEntry, type ModuleWrite, type Nudge, type NudgeEcho, type NudgeWrite, type Operation, type PlacementWrite, type PlaceWrite, type PresetWrite, type ProbeEcho, type ProbePicture, type ProbeWrite, type ScreenEcho, type ScreenWrite, type SimulateWrite, type UndoWrite, type VoidLook, type DarkWrite, type SettingsWrite, type WindowsEcho, type WindowsNow, type WindowsWrite } from "./messages";
import { LEDS, ledSeats } from "./leds/layout";
import { lieOf } from "./lie";
import { hasLights, hasScreen, kindOf, kindOfName, KINDS, Modules, spoken, type ModuleName } from "./modules";
import type { Fitted } from "./pictures";
import { DEFAULT_WINDOWS, keyWindow, parsePlace, sameWindows, tableProblem, windowTable, type PlaceName, type Range, type WindowTable } from "./places";
import { PROBE_LINES } from "./probe";
import type { Controls, InputChange } from "./protocol/parse";
import { isOpenFirmware, type LightProp } from "./protocol/reports";
import { settingsPatch } from "./settings";

export type Rejection = { code: "bad-message" | "bad-value"; message: string };
export type ImageRejection = { code: Rejection["code"] | "too-big"; message: string };
export type ParsedBinary = { ok: true; header: ImageHeader | FileHeader; bytes: Uint8Array } | ({ ok: false; id?: string } & ImageRejection);
export type ParsedWrite = { ok: true; write: LightWrite | ScreenWrite | NudgeWrite | ProbeWrite | UndoWrite | PresetWrite | PlaceWrite | PlacementWrite | SimulateWrite | ModuleWrite | WindowsWrite | SettingsWrite | DarkWrite } | ({ ok: false; id?: string } & Rejection);

const WRITE_TYPES = ["light", "screen", "nudge", "probe", "undo", "redo", "preset", "place", "placement", "simulate", "module", "windows", "settings", "dark"];
/** What a `placement` message can do; it does exactly one. */
const PLACEMENT_CHANGES = ["settings", "places", "pinned", "restart", "remove"] as const;

/**
 * The hand-set look: everything a person sets by hand, every Light, every Screen's brightness, every picture, every Key's
 * nudge and every Key module's void, each under the name of its Module. Controls, `present` and a Key module's probe are not in it.
 */
export interface HandSet {
  lights: Record<ModuleName, Light[]>; // each Base (1 Light), Fader module (5) and Knob module (3): copies, never the held objects
  brightness: Record<ModuleName, number>; // each Key module and Dial module
  keys: Record<ModuleName, (Fitted | null)[]>; // each Key module's 15 Key images, shared by reference: the same Fitted is the same picture
  panel: Record<ModuleName, Fitted | null>; // each Key module's Whole-panel image
  dial: Record<ModuleName, Fitted | null>; // each Dial module's image
  nudge: Record<ModuleName, Nudge[]>; // each Key module's 15, one for each Key's hand-set image: copies, never the held objects
  void?: Record<ModuleName, VoidLook>; // each Key module's; absent, or absent for a Key module, is "black"
}

/** What saved state, a Preset and an undo step hold: the hand-set look and every Placement that is not Pinned. */
export type Snapshot = HandSet & { placements: Placement[] };

/** What a restore changed: the echoes to send every Client (no `id`), and what to send the Modules. */
export interface Restored {
  echoes: (LightEcho | ScreenEcho | ImageEcho | NudgeEcho)[]; // one per Light, Screen (its brightness, its void or both), picture or nudge that changed
  lights: { module: ModuleName; index: number; prop: LightProp; value: Effect | string | number }[];
  brightness: ModuleName[]; // the Modules whose Screen's brightness changed
  pictures: ModuleName[]; // a Key module when its void, any of its Key images, its Whole-panel image or a nudge changed; a Dial module when its image did
}

/** A restore lists a Light's properties in the join's order (the Shown layer's restore): the Effect first. */
const LIGHT_PROPS = ["effect", "brightness", "colour"] as const;

const bad = (code: Rejection["code"], message: string, id?: string): ParsedWrite => ({ ok: false, code, message, ...(id === undefined ? {} : { id }) });
const isLevel = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 100;

/** A colour as a Light, a Client and an Applet give it: `#rrggbb`. */
export const isColour = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

/**
 * The Light properties `o` sets (colour, brightness, Effect), each checked, the colour lower-cased; a sentence when one is
 * wrong or none is given. The one check of a Light's value, for a Client's write and for an Applet's Light alike.
 */
export function lightProps(o: Record<string, unknown>): Partial<Light> | string {
  const l: Partial<Light> = {};
  if (o.colour !== undefined) {
    if (!isColour(o.colour)) return "colour must be #rrggbb";
    l.colour = o.colour.toLowerCase();
  }
  if (o.brightness !== undefined) {
    if (!isLevel(o.brightness)) return "brightness must be an integer 1 to 100";
    l.brightness = o.brightness;
  }
  if (o.effect !== undefined) {
    if (typeof o.effect !== "string" || !(EFFECTS as readonly string[]).includes(o.effect)) return `effect must be one of ${EFFECTS.join(", ")}`;
    l.effect = o.effect as Effect;
  }
  if (l.colour === undefined && l.brightness === undefined && l.effect === undefined) return "nothing to set: give colour, brightness or effect";
  return l;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The Places a write names, as given: a list of Place names, none twice. A sentence when it is not one. */
function placesOf(v: unknown): PlaceName[] | string {
  if (!Array.isArray(v) || v.length === 0) return `places must be a list of Places, such as ["key:3"]`;
  const seen = new Set<string>();
  for (const p of v) {
    if (!parsePlace(p)) return `${typeof p === "string" ? p : JSON.stringify(p)} is not a Place`;
    if (seen.has(p)) return `${p} is listed twice`;
    seen.add(p);
  }
  return [...v];
}

/** Checks a `place` or `placement` message; what needs the Applet's definition or the Arrangement is the Service's to check. */
function parsePlacing(o: Record<string, unknown>, id: string | undefined): ParsedWrite {
  const fail = (message: string) => bad("bad-value", message, id);
  const settings = (): Record<string, unknown> | string => (isObject(o.settings) ? o.settings : "settings must be an object, such as { \"colour\": \"#ff0000\" }");
  if (o.history !== undefined && o.history !== false) return fail("history is false or left out");
  const noStep = o.history === false ? { history: false as const } : {};
  if (o.type === "place") {
    if (typeof o.applet !== "string" || o.applet === "") return fail("applet must be the name of an Applet");
    const places = placesOf(o.places);
    if (typeof places === "string") return fail(places);
    const w: PlaceWrite = { type: "place", applet: o.applet, places };
    if (o.settings !== undefined) {
      const s = settings();
      if (typeof s === "string") return fail(s);
      w.settings = s;
    }
    if (o.pinned !== undefined) {
      if (typeof o.pinned !== "boolean") return fail("pinned must be true or false");
      w.pinned = o.pinned;
    }
    if (id !== undefined) w.id = id;
    return { ok: true, write: { ...w, ...noStep } };
  }
  if (typeof o.placement !== "string" || o.placement === "") return fail("placement must be the id of a Placement");
  const given = PLACEMENT_CHANGES.filter((k) => o[k] !== undefined);
  if (given.length !== 1) return fail("a placement message takes exactly one of settings, places, pinned, restart or remove");
  const w: PlacementWrite = { type: "placement", placement: o.placement, ...noStep };
  switch (given[0]) {
    case "settings": {
      const s = settings();
      if (typeof s === "string") return fail(s);
      w.settings = s;
      break;
    }
    case "places": {
      const places = placesOf(o.places);
      if (typeof places === "string") return fail(places);
      w.places = places;
      break;
    }
    case "pinned":
      if (typeof o.pinned !== "boolean") return fail("pinned must be true or false");
      w.pinned = o.pinned;
      break;
    case "restart":
      if (o.restart !== true) return fail("restart must be true");
      w.restart = true;
      break;
    case "remove":
      if (o.remove !== true) return fail("remove must be true");
      w.remove = true;
      break;
  }
  if (id !== undefined) w.id = id;
  return { ok: true, write: w };
}

/** One way of a nudge: a whole number of pixels, -NUDGE_MAX to NUDGE_MAX. */
export const isNudge = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && Math.abs(v) <= NUDGE_MAX;
const isIndex = (v: unknown, count: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < count;

/**
 * Checks a `simulate` message: exactly one of `control` (with what that Control takes: a Key `index` and `down`, a Fader
 * `index` and `at`, a Knob `index` and one of `clicks` or `down`, the Dial one of `clicks` or `down`, a roller an `index` and `clicks`) or `module` with
 * `present`. Whether the Service is simulated, and whether the Module is plugged in, are the Service's to check.
 */
function parseSimulate(o: Record<string, unknown>, id: string | undefined): ParsedWrite {
  const fail = (message: string) => bad("bad-value", message, id);
  const ok = (op: Operation): ParsedWrite => ({ ok: true, write: { type: "simulate", ...op, ...(id === undefined ? {} : { id }) } as SimulateWrite });
  if (o.add !== undefined) {
    if (o.control !== undefined || o.module !== undefined || o.present !== undefined) return fail("a simulate message that adds takes add, and hub for a Module: nothing else");
    if (o.add !== "masterhub" && !(KINDS as readonly unknown[]).includes(o.add)) return fail("add must be masterhub, base, key, fader, knob, dial or roller");
    if (o.hub === undefined) return ok({ add: o.add as "masterhub" | Kind });
    if (o.add === "masterhub" || o.add === "base") return fail("a MasterHub and a Base are added on their own: only a Module takes a hub");
    if (kindOf(o.hub) !== "base") return fail("hub must be the name of a Base, such as base or base2");
    return ok({ add: o.add as Kind, hub: o.hub as ModuleName });
  }
  if (o.control === undefined && o.module === undefined) return fail("a simulate message takes a control, a module with present, or add");
  if (o.module !== undefined && !kindOf(o.module)) return fail("module must be the name of a Module, such as key, fader2 or dial");
  const module = o.module as ModuleName | undefined;
  if (o.control === undefined) {
    if (typeof o.present !== "boolean") return fail("present must be true or false");
    return ok({ module: module!, present: o.present });
  }
  if (o.present !== undefined) return fail("a simulate message takes a control or a module with present, not both");
  if (module !== undefined && kindOf(module) !== o.control) return fail(`${module} has no ${String(o.control)}: module must name a Module of the Control's kind`);
  const on = module === undefined ? {} : { module };
  const down = (): boolean | string => (typeof o.down === "boolean" ? o.down : "down must be true or false");
  // positive is clockwise for a Knob or the Dial, and down for a roller: each says its own
  const clicks = (): number | string => (typeof o.clicks === "number" && Number.isInteger(o.clicks) && o.clicks !== 0 && Math.abs(o.clicks) <= SIMULATE_CLICKS_MAX
    ? o.clicks : `clicks must be an integer 1 to ${SIMULATE_CLICKS_MAX}, or -1 to -${SIMULATE_CLICKS_MAX}: positive is ${o.control === "roller" ? "down" : "clockwise"}`);
  /** A Knob or the Dial takes exactly one of clicks or down. */
  const turnOrPress = (): { clicks: number } | { down: boolean } | string => {
    if ((o.clicks === undefined) === (o.down === undefined)) return `a ${o.control} takes exactly one of clicks or down`;
    const v = o.clicks !== undefined ? clicks() : down();
    return typeof v === "string" ? v : o.clicks !== undefined ? { clicks: v as number } : { down: v as boolean };
  };
  switch (o.control) {
    case "key": {
      if (!isIndex(o.index, 15)) return fail("index must be an integer 0 to 14");
      const d = down();
      return typeof d === "string" ? fail(d) : ok({ control: "key", index: o.index, down: d, ...on });
    }
    case "fader":
      if (!isIndex(o.index, 5)) return fail("index must be an integer 0 to 4");
      if (!isIndex(o.at, 101)) return fail("at must be an integer 0 to 100");
      return ok({ control: "fader", index: o.index, at: o.at, ...on });
    case "knob": {
      if (!isIndex(o.index, 3)) return fail("index must be an integer 0 to 2");
      const t = turnOrPress();
      return typeof t === "string" ? fail(t) : ok({ control: "knob", index: o.index, ...t, ...on });
    }
    case "roller": {
      if (!isIndex(o.index, 2)) return fail("index must be an integer 0 to 1");
      if (o.down !== undefined) return fail("a roller takes clicks"); // it has no press
      const c = clicks();
      return typeof c === "string" ? fail(c) : ok({ control: "roller", index: o.index, clicks: c, ...on });
    }
    case "dial": {
      if (o.index !== undefined) return fail("the Dial takes no index");
      const t = turnOrPress();
      return typeof t === "string" ? fail(t) : ok({ control: "dial", ...t, ...on });
    }
    default:
      return fail("control must be key, fader, knob, dial or roller");
  }
}

/** Checks a text frame from a Client: `bad-message` when it is not a write we know, `bad-value` when a write we know has something wrong in it. */
export function parseWrite(text: string): ParsedWrite {
  let m: unknown;
  try { m = JSON.parse(text); } catch { return bad("bad-message", "not JSON"); }
  if (!isObject(m)) return bad("bad-message", "not a JSON object");
  const o = m;
  const id = typeof o.id === "string" ? o.id : undefined; // an error carries it even when the message is not a write we know
  if (typeof o.type !== "string") return bad("bad-message", "no type", id);
  if (o.type === "image") return bad("bad-message", "images are sent as binary frames", id);
  if (!WRITE_TYPES.includes(o.type)) return bad("bad-message", `unknown type ${JSON.stringify(o.type)}`, id);
  const fail = (message: string) => bad("bad-value", message, id);
  if (o.id !== undefined && id === undefined) return fail("id must be a string");
  if (o.type === "undo" || o.type === "redo") {
    if (o.steps !== undefined && !(typeof o.steps === "number" && Number.isInteger(o.steps) && o.steps >= 1)) return fail("steps must be a whole number, 1 or more");
    return { ok: true, write: { type: o.type, ...(o.steps === undefined ? {} : { steps: o.steps }), ...(id === undefined ? {} : { id }) } };
  }
  if (o.type === "settings") {
    const patch = settingsPatch(o);
    if (typeof patch === "string") return fail(patch);
    return { ok: true, write: { type: "settings", ...patch, ...(id === undefined ? {} : { id }) } };
  }
  if (o.type === "dark") {
    if (typeof o.dark !== "boolean") return fail("dark must be true or false");
    return { ok: true, write: { type: "dark", dark: o.dark, ...(id === undefined ? {} : { id }) } };
  }
  if (o.type === "place" || o.type === "placement") return parsePlacing(o, id);
  if (o.type === "simulate") return parseSimulate(o, id);
  if (o.type === "module") {
    if (!kindOf(o.module)) return fail("module must be the name of a Module, such as key, fader2 or dial");
    if ((o.swap === undefined) === (o.forget === undefined)) return fail("a module message takes exactly one of swap or forget");
    const w: ModuleWrite = { type: "module", module: o.module as ModuleName };
    if (o.swap !== undefined) {
      if (o.swap === o.module || kindOf(o.swap) !== kindOf(o.module)) return fail(`swap must be the name of another Module of the same kind as ${o.module}`);
      w.swap = o.swap as ModuleName;
    } else {
      if (o.forget !== true) return fail("forget must be true");
      w.forget = true;
    }
    if (id !== undefined) w.id = id;
    return { ok: true, write: w };
  }

  // A table of Key windows says what is wrong in this order: the Module, both or neither, then the table's own rules.
  if (o.type === "windows") {
    if (kindOf(o.module) !== "key") return fail("module must be the name of a Key module");
    if ((o.columns === null) !== (o.rows === null)) return fail("columns and rows are both given, or both null to put the default back");
    const w: WindowsWrite = { type: "windows", module: o.module as ModuleName, columns: null, rows: null };
    if (o.columns !== null) {
      const why = tableProblem(o.columns, o.rows);
      if (why !== undefined) return fail(why);
      w.columns = o.columns as Range[];
      w.rows = o.rows as Range[];
    }
    if (id !== undefined) w.id = id;
    return { ok: true, write: w };
  }

  if (o.type === "preset") {
    if (typeof o.slot !== "number" || !Number.isInteger(o.slot) || o.slot < 0 || o.slot >= PRESET_SLOTS) return fail(`slot must be an integer 0 to ${PRESET_SLOTS - 1}`);
    if (o.action !== "save" && o.action !== "load" && o.action !== "clear") return fail("action must be save, load or clear");
    const w: PresetWrite = { type: "preset", slot: o.slot, action: o.action };
    if (o.name !== undefined) {
      if (o.action !== "save") return fail("only a save takes a name");
      const name = presetName(o.name);
      if (name === undefined) return fail(`name must be 1 to ${MAX_PRESET_NAME} characters`);
      w.name = name;
    }
    if (id !== undefined) w.id = id;
    return { ok: true, write: w };
  }

  // A probe says what is wrong in this order: the Module, what it shows, where. It takes no gesture: it is no undo step.
  if (o.type === "probe") {
    if (kindOf(o.module) !== "key") return fail("module must be the name of a Key module");
    const w: ProbeWrite = { type: "probe", module: o.module as ModuleName, show: null };
    if (o.show === "column" || o.show === "row") {
      if (!isIndex(o.at, PROBE_LINES[o.show])) return fail(`a ${o.show} is a whole number from 0 to ${PROBE_LINES[o.show] - 1}`);
      w.show = o.show;
      w.at = o.at;
    } else if (o.show === "ruler" || o.show === null) {
      if (o.at !== undefined) return fail("only a column or a row takes at");
      w.show = o.show;
    } else return fail("a probe shows column, row, ruler or null");
    if (id !== undefined) w.id = id;
    return { ok: true, write: w };
  }

  const badGesture = o.gesture !== undefined && (typeof o.gesture !== "string" || o.gesture.length > MAX_GESTURE_LENGTH);
  const gesture = o.gesture as string | undefined;

  // A nudge says what is wrong with its own fields first, in this order: the Module, the Key, the nudge; then the gesture.
  if (o.type === "nudge") {
    if (kindOf(o.module) !== "key") return fail("module must be the name of a Key module");
    if (!isIndex(o.index, 15)) return fail(`there is no Key ${typeof o.index === "number" ? o.index : JSON.stringify(o.index)}`);
    if (!isNudge(o.x) || !isNudge(o.y)) return fail(`a nudge is whole pixels from -${NUDGE_MAX} to ${NUDGE_MAX} each way`);
    if (badGesture) return fail(`gesture must be a string of at most ${MAX_GESTURE_LENGTH} characters`);
    return { ok: true, write: { type: "nudge", module: o.module as ModuleName, index: o.index, x: o.x, y: o.y, ...(id === undefined ? {} : { id }), ...(gesture === undefined ? {} : { gesture }) } };
  }
  if (badGesture) return fail(`gesture must be a string of at most ${MAX_GESTURE_LENGTH} characters`);

  // A screen write carries a brightness, a Key module's void, or both. A Dial module takes the brightness alone, so without
  // one its write is told what it always was.
  if (o.type === "screen") {
    if (!hasScreen(o.module)) return fail("module must be the name of a Key module or a Dial module, such as key or dial");
    const dial = kindOf(o.module) === "dial";
    if (o.void !== undefined && dial) return fail("a Dial Screen has no void");
    if (o.brightness === undefined && o.void === undefined && !dial) return fail("nothing to set: give brightness or void");
    if ((o.brightness !== undefined || dial) && !isLevel(o.brightness)) return fail("brightness must be an integer 1 to 100");
    if (o.void !== undefined && !(VOID_LOOKS as readonly unknown[]).includes(o.void)) return fail("void is black or shown");
    return { ok: true, write: {
      type: "screen", module: o.module,
      ...(o.brightness === undefined ? {} : { brightness: o.brightness as number }), ...(o.void === undefined ? {} : { void: o.void as VoidLook }),
      ...(id === undefined ? {} : { id }), ...(gesture === undefined ? {} : { gesture }),
    } };
  }

  if (!hasLights(o.module)) return fail("module must be the name of a Base, a Fader module or a Knob module, such as base, fader or knob");
  const w: LightWrite = { type: "light", module: o.module };
  const lit = kindOfName(o.module) as LightKind;
  if (lit === "base") {
    if (o.index !== undefined) return fail("the Base has one Light and no index");
  } else if (o.index !== undefined) {
    if (typeof o.index !== "number" || !Number.isInteger(o.index) || o.index < 0 || o.index >= LIGHT_COUNT[lit]) return fail(`index must be an integer 0 to ${LIGHT_COUNT[lit] - 1}`);
    w.index = o.index;
  }
  const props = lightProps(o);
  if (typeof props === "string") return fail(props);
  Object.assign(w, props);
  if (id !== undefined) w.id = id;
  if (gesture !== undefined) w.gesture = gesture;
  return { ok: true, write: w };
}

/**
 * Checks a binary frame from a Client: the JSON header, one 0x0A byte, then the bytes. An `image` header brings a picture
 * (no bytes clears it); a `file` header, a file to keep for a `picture` setting. The bytes are not looked at here.
 */
export function parseBinary(frame: Uint8Array): ParsedBinary {
  const fail = (code: ImageRejection["code"], message: string, id?: string): ParsedBinary => ({ ok: false, code, message, ...(id === undefined ? {} : { id }) });
  const nl = frame.indexOf(0x0a);
  if (nl < 0) return fail("bad-message", "a binary frame is a JSON header, a newline, then the bytes");
  let m: unknown;
  try { m = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(frame.subarray(0, nl))); } catch { return fail("bad-message", "the header is not JSON"); }
  if (typeof m !== "object" || m === null || Array.isArray(m)) return fail("bad-message", "the header is not a JSON object");
  const o = m as Record<string, unknown>;
  const id = typeof o.id === "string" ? o.id : undefined;
  if (o.type !== "image" && o.type !== "file") return fail("bad-message", "binary frames carry type \"image\" or \"file\"", id);
  const bad = (message: string) => fail("bad-value", message, id);
  if (o.id !== undefined && id === undefined) return bad("id must be a string");
  const bytes = frame.subarray(nl + 1);
  if (o.type === "file") {
    if (bytes.length > MAX_IMAGE_BYTES) return fail("too-big", `a file is at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB`, id);
    return { ok: true, header: { type: "file", ...(id === undefined ? {} : { id }) }, bytes };
  }
  if (!hasScreen(o.module)) return bad("module must be the name of a Key module or a Dial module, such as key or dial");
  const header: ImageHeader = { type: "image", module: o.module };
  if (kindOf(o.module) === "key") {
    const panel = o.panel !== undefined, index = o.index !== undefined;
    if (panel === index) return bad("a Key image needs exactly one of index or panel");
    if (panel) {
      if (o.panel !== true) return bad("panel must be true");
      header.panel = true;
    } else {
      if (typeof o.index !== "number" || !Number.isInteger(o.index) || o.index < 0 || o.index >= 15) return bad("index must be an integer 0 to 14");
      header.index = o.index;
    }
  } else if (o.index !== undefined || o.panel !== undefined) return bad("a Dial image takes neither index nor panel");
  if (id !== undefined) header.id = id;
  if (bytes.length > MAX_IMAGE_BYTES) return fail("too-big", `a picture is at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB`, id);
  return { ok: true, header, bytes };
}

interface Picture { fitted: Fitted; url: string }

/** What is held for one Module: whether it is plugged in, where its Controls are, and the part of the hand-set look that is its own. */
interface Held {
  kind: Kind;
  present: boolean;
  controls: Controls;
  lights: Light[]; // a Base's one, a Fader module's five, a Knob module's three; none for a Module with a Screen
  brightness: number; // a Key or Dial module's Screen
  void: VoidLook; // a Key module's: whether its void pixels are sent black (the default) or as they were written
  keyPics: (Picture | null)[]; // a Key module's 15
  nudges: Nudge[]; // a Key module's 15: how far each Key's hand-set image is moved from its slot; none for any other Module
  panelPic: Picture | null; // a Key module's
  dialPic: Picture | null; // a Dial module's
  probe: ProbePicture | null; // a Key module's: shown over everything while it is set; no part of the hand-set look
  firmware: string | null; // a Module with Lighting's: the version it last answered with at a join; no part of the hand-set look
}

const LIT: readonly LightKind[] = ["base", "fader", "knob"];
const newControls = (): Controls => ({ keys: Array(15).fill(false), faders: [0, 0, 0, 0, 0], knobs: Array(3).fill(false), dial: false });

export class MasterHub {
  private held = new Map<ModuleName, Held>();
  // One counter for every image change, so a URL names one picture. It starts from the clock, so no URL of an earlier run names
  // another picture after a restart: a tab left open across one never shows a cached older picture under a reused URL.
  private revision = Date.now();
  // The table of Key windows of each Key module that has one of its own, by the Module's serial number: it is the Module's,
  // not the name's and not the look's, so it is in no snapshot, and a swap or a forget leaves it with its Module.
  private tables = new Map<string, WindowTable>();

  /**
   * `modules`: the Module names there are, and what each is bound to. Every name starts from the defaults, absent.
   * `windows`: the tables of Key windows kept from an earlier run (windows.json), by serial.
   */
  constructor(readonly modules: Modules = new Modules(), windows: Record<string, WindowTable> = {}) {
    for (const [serial, table] of Object.entries(windows)) if (!sameWindows(table, DEFAULT_WINDOWS)) this.tables.set(serial, table);
  }

  /**
   * The table of Key windows in force on that Module: the one kept for the serial its name is bound to, else the default.
   * The same object for as long as it is in force, so what is made from a table is made once.
   */
  windows(module: ModuleName): WindowTable {
    const serial = this.modules.binding(module)?.serial;
    return (serial ? this.tables.get(serial) : undefined) ?? DEFAULT_WINDOWS;
  }

  /** That table as Clients are told it: its columns and rows (copies), and whether it is the Module's own. */
  windowsNow(module: ModuleName): WindowsNow {
    const t = this.windows(module);
    return { columns: t.columns.map(([first, last]) => [first, last] as const), rows: t.rows.map(([first, last]) => [first, last] as const), custom: t !== DEFAULT_WINDOWS };
  }

  /**
   * The serial a table of Key windows for that name is kept by, or the sentence refusing one: a name there is not, a name no
   * Module has, and a Module that reports no serial have nothing to keep it by.
   */
  windowsOwner(module: ModuleName): { serial: string } | { refused: string } {
    const b = this.modules.binding(module);
    const kept = "a table of Key windows is kept by its Module's serial number";
    if (b === undefined) return { refused: `there is no Module ${module}` };
    if (b === null) return { refused: `no Module has the name ${module}: ${kept}` };
    if (!b.serial) return { refused: `${spoken(module)} reports no serial number: ${kept}` };
    return { serial: b.serial };
  }

  /**
   * Takes a checked `windows` write: the Module's own table, or (null, or a table equal to the default) none, so the default
   * is in force. The caller has asked windowsOwner first. Returns the echo (no `id`): the table now in force. It is held
   * beside the hand-set look and is no part of it: no snapshot holds it and no restore touches it.
   */
  applyWindows(w: WindowsWrite): WindowsEcho {
    const { serial, table } = this.windowsAsked(w);
    if (table === null) this.tables.delete(serial);
    else if (!this.sameAsHeld(serial, table)) this.tables.set(serial, table); // the same numbers again: the table in force stays the one object
    return { type: "windows", module: w.module, ...this.windowsNow(w.module) };
  }

  /**
   * Every Module's own table as that checked `windows` write would leave them, by serial: what windows.json is to keep
   * before the write is applied. Undefined when the write changes none (the table in force again). Changes nothing.
   */
  windowTablesWith(w: WindowsWrite): Record<string, WindowTable> | undefined {
    const { serial, table } = this.windowsAsked(w);
    if (this.sameAsHeld(serial, table)) return undefined;
    const { [serial]: _was, ...others } = this.windowTables();
    return table === null ? others : { ...others, [serial]: table };
  }

  /** What a checked `windows` write asks: the serial it is kept by, and the Module's own table, or null for none (the default). */
  private windowsAsked(w: WindowsWrite): { serial: string; table: WindowTable | null } {
    const owner = this.windowsOwner(w.module);
    if ("refused" in owner) throw new RangeError(owner.refused);
    const table = w.columns === null ? null : windowTable(w.columns, w.rows);
    if (typeof table === "string") throw new RangeError(table);
    return { serial: owner.serial, table: table === null || sameWindows(table, DEFAULT_WINDOWS) ? null : table };
  }

  /** Whether the table held for that serial is this one by its numbers; null is none held. */
  private sameAsHeld(serial: string, table: WindowTable | null): boolean {
    const now = this.tables.get(serial);
    return table === null || now === undefined ? table === null && now === undefined : sameWindows(now, table);
  }

  /** Every table of Key windows that is a Module's own, by serial: what windows.json keeps. */
  windowTables(): Record<string, WindowTable> { return Object.fromEntries(this.tables); }

  /** What is held for a Module, made from the defaults the first time its name is asked for. */
  private of(module: ModuleName): Held {
    let h = this.held.get(module);
    if (!h) {
      const kind = kindOfName(module);
      const lit = LIT.includes(kind as LightKind) ? (kind as LightKind) : undefined;
      h = {
        kind, present: false, controls: newControls(),
        lights: lit ? Array.from({ length: LIGHT_COUNT[lit] }, () => ({ ...DEFAULTS[lit] })) : [],
        brightness: DEFAULTS.screenBrightness, void: "black", keyPics: Array(15).fill(null), panelPic: null, dialPic: null, probe: null, firmware: null,
        nudges: kind === "key" ? Array.from({ length: 15 }, () => ({ x: 0, y: 0 })) : [],
      };
      this.held.set(module, h);
    }
    return h;
  }

  /** Every Module name there is, in order. */
  names(): ModuleName[] { return this.modules.names(); }
  /** The names of the Modules of these kinds, in order. */
  private namesOf(...kinds: Kind[]): ModuleName[] { return this.names().filter((n) => kinds.includes(kindOfName(n))); }
  /** Drops everything held under a name: its Module was forgotten. A kind name starts again from the defaults. */
  drop(module: ModuleName): void { this.held.delete(module); }

  /** The firmware version a Module with Lighting last answered with at a join; null before its first. */
  firmware(module: ModuleName): string | null { return this.of(module).firmware; }
  setFirmware(module: ModuleName, version: string | null): void { this.of(module).firmware = version; }
  present(module: ModuleName): boolean { return this.of(module).present; }
  setPresent(module: ModuleName, present: boolean): void { this.of(module).present = present; }
  /** Where that Module's Controls are held: Keys and Knobs down, Fader positions, the Dial down. */
  controls(module: ModuleName): Controls { return this.of(module).controls; }
  lights(module: ModuleName): Light[] { return this.of(module).lights; }
  screenBrightness(module: ModuleName): number { return this.of(module).brightness; }

  /** Takes a checked Light write into the held state. Returns one echo per Light written (always full, no `id`). */
  applyLight(w: LightWrite): LightEcho[] {
    const lights = this.of(w.module).lights;
    const props = (["colour", "brightness", "effect"] as const).filter((p) => w[p] !== undefined);
    const echoes: LightEcho[] = [];
    for (const i of this.targets(w)) {
      for (const p of props) (lights[i] as unknown as Record<LightProp, unknown>)[p] = w[p];
      echoes.push(this.lightEcho(w.module, i));
    }
    return echoes;
  }

  /** True when the write would leave the held state as it is. */
  same(w: LightWrite | ScreenWrite | NudgeWrite): boolean {
    if (w.type === "screen") { const m = this.of(w.module); return (w.brightness === undefined || m.brightness === w.brightness) && (w.void === undefined || m.void === w.void); }
    if (w.type === "nudge") { const n = this.of(w.module).nudges[w.index]; return n.x === w.x && n.y === w.y; }
    const lights = this.of(w.module).lights;
    return this.targets(w).every((i) => LIGHT_PROPS.every((p) => w[p] === undefined || lights[i][p] === w[p]));
  }

  /** True when the image write would leave the held state as it is: only clearing a picture that is already black (any picture makes a new URL). */
  sameImage(h: ImageHeader, fitted: Fitted | null): boolean {
    return fitted === null && this.pictureAt(h) === null;
  }

  /** The held Lights a write sets: the Base's one, the indexed one, or every Light of the Module. */
  private targets(w: LightWrite): number[] {
    return kindOf(w.module) === "base" ? [0] : w.index !== undefined ? [w.index] : this.of(w.module).lights.map((_, i) => i);
  }

  private lightEcho(module: ModuleName, index: number): LightEcho {
    return { type: "light", module, ...(kindOf(module) === "base" ? {} : { index }), ...this.of(module).lights[index] };
  }

  private pictureAt(h: ImageHeader): Picture | null {
    const m = this.of(h.module);
    return m.kind === "dial" ? m.dialPic : h.panel ? m.panelPic : m.keyPics[h.index!];
  }

  /**
   * Takes a checked Screen write into the held state: its brightness, a Key module's void, or both; what it leaves out stays.
   * Returns the echo (no `id`), always full: the brightness, and for a Key module its void.
   */
  applyScreen(w: ScreenWrite): ScreenEcho {
    const m = this.of(w.module);
    if (w.brightness !== undefined) m.brightness = w.brightness;
    if (w.void !== undefined && m.kind === "key") m.void = w.void;
    return { type: "screen", module: w.module, brightness: m.brightness, ...(m.kind === "key" ? { void: m.void } : {}) };
  }

  /** Takes a checked nudge into the held state: the Key's new nudge, whether or not it has an image; returns the echo (no `id`). */
  applyNudge(w: NudgeWrite): NudgeEcho {
    this.of(w.module).nudges[w.index] = { x: w.x, y: w.y };
    return { type: "nudge", module: w.module, index: w.index, x: w.x, y: w.y };
  }

  /** The probe set on that Module (a copy); null when it has none, and for any Module but a Key module. */
  probe(module: ModuleName): ProbePicture | null {
    const p = this.of(module).probe;
    return p && { ...p };
  }

  /**
   * Takes a checked probe: set, changed or ended (`show: null`). It is held beside the hand-set look and is no part of it: no
   * snapshot holds it and no restore touches it. Returns the echo (no `id`).
   */
  applyProbe(w: ProbeWrite): ProbeEcho {
    const probe: ProbePicture | null = w.show === null ? null : w.show === "ruler" ? { show: "ruler" } : { show: w.show, at: w.at! };
    this.of(w.module).probe = probe;
    return { type: "probe", module: w.module, ...(probe ?? { show: null }) };
  }

  /**
   * Takes a checked image into the held state (null clears it); returns the echo (no `id`). Every call bumps the revision, so
   * the URL changes. The Key's nudge is left as it is: only a person changes that.
   */
  applyImage(h: ImageHeader, fitted: Fitted | null): ImageEcho {
    const r = ++this.revision;
    const m = this.of(h.module);
    const path = m.kind === "dial" ? `/image/${h.module}` : h.panel ? `/image/${h.module}/panel` : `/image/${h.module}/${h.index}`;
    const pic = fitted && { fitted, url: `${path}?r=${r}` };
    if (m.kind === "dial") m.dialPic = pic;
    else if (h.panel) m.panelPic = pic;
    else m.keyPics[h.index!] = pic;
    return { type: "image", module: h.module, ...(m.kind === "key" ? (h.panel ? { panel: true as const } : { index: h.index }) : {}), url: pic?.url ?? null };
  }

  /** The held pictures that make up a Key module's Screen, the nudge of each Key's image (copies), its void, and its table of Key windows in force. */
  keyLayers(module: ModuleName): { panel: Fitted | null; keys: (Fitted | null)[]; nudges: Nudge[]; void: VoidLook; windows: WindowTable } {
    const m = this.of(module);
    return { panel: m.panelPic?.fitted ?? null, keys: m.keyPics.map((p) => p?.fitted ?? null), nudges: m.nudges.map((n) => ({ ...n })), void: m.void, windows: this.windows(module) };
  }

  dialImage(module: ModuleName): Fitted | null { return this.of(module).dialPic?.fitted ?? null; }

  /** The hand-set look as it is now, of every Module there is. Cheap: Lights are copied, pictures shared. */
  snapshot(): HandSet {
    const s: HandSet = { lights: {}, brightness: {}, keys: {}, panel: {}, dial: {}, nudge: {}, void: {} };
    for (const name of this.names()) {
      const m = this.of(name);
      if (m.kind === "key") { s.brightness[name] = m.brightness; s.keys[name] = m.keyPics.map((p) => p?.fitted ?? null); s.panel[name] = m.panelPic?.fitted ?? null; s.nudge[name] = m.nudges.map((n) => ({ ...n })); s.void![name] = m.void; }
      else if (m.kind === "dial") { s.brightness[name] = m.brightness; s.dial[name] = m.dialPic?.fitted ?? null; }
      else if (hasLights(name)) s.lights[name] = m.lights.map((l) => ({ ...l })); // a Module with no Lighting (the Roller module) has no look to keep: its name in `lights` would make the saved state unreadable
    }
    return s;
  }

  /**
   * Takes a hand-set look back into the held state, changing only what differs. A Module the look does not hold (one first seen
   * since it was taken) stays as it is, and what the look holds for a name there is not (a Module forgotten since) is left out.
   * Echoes come in the join's order: Lights (each Base, Fader module and Knob module, each by index), then Screens (each Key
   * module, each Dial module: one echo for a Screen whose brightness, void or both changed), then pictures (each Key module's Keys 0 to 14 and its Whole-panel image, with its
   * nudges, Keys 0 to 14, after them; then each Dial's). A restored picture gets a new URL, as every image change does. A Key
   * module the look holds no nudges for keeps those it has. A Key module the look holds, but no void for, gets black: a look
   * from before the void is one with every void black.
   */
  restore(s: HandSet): Restored {
    const r: Restored = { echoes: [], lights: [], brightness: [], pictures: [] };
    for (const module of this.namesOf("base", "fader", "knob")) {
      const wanted = s.lights[module];
      if (!wanted) continue;
      this.of(module).lights.forEach((light, index) => {
        const want = wanted[index];
        const props = want ? LIGHT_PROPS.filter((p) => light[p] !== want[p]) : [];
        if (props.length === 0) return;
        for (const prop of props) {
          (light as unknown as Record<LightProp, unknown>)[prop] = want[prop];
          r.lights.push({ module, index, prop, value: want[prop] });
        }
        r.echoes.push(this.lightEcho(module, index));
      });
    }
    for (const module of this.namesOf("key", "dial")) {
      const m = this.of(module);
      const brightness = s.brightness[module];
      const holds = brightness !== undefined || s.keys[module] !== undefined; // a Key module the look does not hold stays as it is
      const voidLook = m.kind !== "key" ? undefined : s.void?.[module] ?? (holds ? "black" : undefined);
      const w: ScreenWrite = { type: "screen", module, ...(brightness === undefined ? {} : { brightness }), ...(voidLook === undefined ? {} : { void: voidLook }) };
      if (this.same(w)) continue;
      if (brightness !== undefined && m.brightness !== brightness) r.brightness.push(module);
      if (voidLook !== undefined && m.void !== voidLook) r.pictures.push(module);
      r.echoes.push(this.applyScreen(w));
    }
    const picture = (h: ImageHeader, fitted: Fitted | null) => {
      if ((this.pictureAt(h)?.fitted ?? null) === fitted) return;
      r.echoes.push(this.applyImage(h, fitted));
      if (!r.pictures.includes(h.module)) r.pictures.push(h.module);
    };
    for (const module of this.namesOf("key")) {
      (s.keys[module] ?? []).slice(0, 15).forEach((fitted, index) => picture({ type: "image", module, index }, fitted));
      if (s.panel[module] !== undefined) picture({ type: "image", module, panel: true }, s.panel[module]);
      (s.nudge[module] ?? []).slice(0, 15).forEach(({ x, y }, index) => {
        const w: NudgeWrite = { type: "nudge", module, index, x, y };
        if (this.same(w)) return;
        r.echoes.push(this.applyNudge(w));
        if (!r.pictures.includes(module)) r.pictures.push(module);
      });
    }
    for (const module of this.namesOf("dial")) if (s.dial[module] !== undefined) picture({ type: "image", module }, s.dial[module]);
    return r;
  }

  /** The JPEG behind an image URL path (no query), or null when that picture is black or there is no such path. */
  image(path: string): Uint8Array | null {
    const m = /^\/image\/([a-z]+\d*)(?:\/(panel|0|[1-9]\d?))?$/.exec(path);
    if (!m || !this.modules.known(m[1])) return null;
    const held = this.of(m[1]);
    if (held.kind === "dial") return m[2] === undefined ? (held.dialPic?.fitted.jpeg ?? null) : null;
    if (held.kind !== "key" || m[2] === undefined) return null;
    if (m[2] === "panel") return held.panelPic?.fitted.jpeg ?? null;
    return held.keyPics[Number(m[2])]?.fitted.jpeg ?? null;
  }

  /** Takes the Control changes parsed from one Module's input report into the held state; returns the events to send, each naming the Module. */
  applyInput(module: ModuleName, changes: InputChange[]): ControlEvent[] {
    const c = this.of(module).controls;
    for (const e of changes) {
      if (e.type === "key") c.keys[e.index] = e.down;
      else if (e.type === "fader") c.faders[e.index] = e.at;
      else if (e.type === "knob" && "down" in e) c.knobs[e.index] = e.down;
      else if (e.type === "dial" && "down" in e) c.dial = e.down;
    }
    return changes.map(({ type, ...rest }) => ({ type, module, ...rest }) as ControlEvent);
  }

  /** A Module has left: marks it absent and returns a release event for each of its Controls that was down. Held Fader positions and Lighting stay. */
  release(module: ModuleName): ControlEvent[] {
    const m = this.of(module), c = m.controls, out: ControlEvent[] = [];
    m.present = false;
    if (m.kind === "key") c.keys.forEach((down, index) => { if (down) { c.keys[index] = false; out.push({ type: "key", module, index, down: false }); } });
    else if (m.kind === "knob") c.knobs.forEach((down, index) => { if (down) { c.knobs[index] = false; out.push({ type: "knob", module, index, down: false }); } });
    else if (m.kind === "dial" && c.dial) { c.dial = false; out.push({ type: "dial", module, down: false }); }
    return out;
  }

  /** Takes the Fader positions of a Fader module's GET `33` reply into the held state; returns a `fader` event per position that changed. Positions in `skip` moved by an input report since the GET was sent, so the reply is older than what is held and is left out. */
  setFaders(module: ModuleName, at: number[], skip?: ReadonlySet<number>): ControlEvent[] {
    const faders = this.of(module).controls.faders, out: ControlEvent[] = [];
    at.forEach((v, index) => {
      if (index >= faders.length || v > 100 || skip?.has(index) || v === faders[index]) return;
      faders[index] = v;
      out.push({ type: "fader", module, index, at: v });
    });
    return out;
  }

  /**
   * One Module as `hello` lists it: whether it is plugged in, its kind, where it sits, where it lies there, the serial its name
   * is bound to, then its hand-set look and where its Controls are. Its cells and its turn are worked out from its Base, its
   * pad and its kind each time, so they change exactly when its seat does; on no Base the Service knows, on a pad the table
   * of pads does not hold, or on a Base the table does not fit (one that has no cells itself: its controller is not where
   * the table has it), both are null. On such a Base a pad's name may be another pad's, so the table says nothing of where a
   * Module on it lies, whatever its pad. Clients are told a Module again when its Base or its pad changes (service.ts); a
   * Base's own pad is fixed by how it is wired, so whether the table fits a Module's Base changes only when its Base does.
   */
  entry(module: ModuleName): ModuleEntry {
    const m = this.of(module), c = m.controls;
    const { hub, pad } = this.modules.seat(module);
    const fits = hub !== null && lieOf("base", this.modules.seat(hub).pad) !== null;
    const lie = fits ? lieOf(m.kind, pad) : null;
    const common = <K extends Kind>(kind: K) => ({ present: m.present, kind, hub, pad, cells: lie?.cells ?? null, turn: lie?.turn ?? null, serial: this.modules.binding(module)?.serial ?? null });
    /** What a Module with Lighting says of its firmware and its LEDs: it lights each LED when its firmware is the open one. */
    const lit = (kind: LightKind) => ({ firmware: m.firmware, leds: { count: LEDS[kind].count, each: isOpenFirmware(m.firmware), seats: ledSeats(kind).map((s) => ({ ...s })) } });
    switch (m.kind) {
      case "base": return { ...common("base"), ...lit("base"), light: { ...m.lights[0] } };
      case "key": { const table = this.windows(module); return {
        ...common("key"),
        screen: { brightness: m.brightness, void: m.void, panel: m.panelPic?.url ?? null, width: SIZES.panel[0], height: SIZES.panel[1], probe: m.probe && { ...m.probe } },
        windows: this.windowsNow(module),
        keys: c.keys.map((down, i) => ({ down, image: m.keyPics[i]?.url ?? null, window: keyWindow(i, table), nudge: { ...m.nudges[i] } })),
      }; }
      case "fader": return { ...common("fader"), ...lit("fader"), faders: m.lights.map((light, i) => ({ at: c.faders[i], light: { ...light } })) };
      case "knob": return { ...common("knob"), ...lit("knob"), knobs: m.lights.map((light, i) => ({ down: c.knobs[i], light: { ...light } })) };
      case "dial": return { ...common("dial"), down: c.dial, screen: { brightness: m.brightness, image: m.dialPic?.url ?? null } };
      case "roller": return { ...common("roller"), rollers: [{}, {}] };
    }
  }

  /** Everything a new Client needs to draw every Module as it is now. A picture is `null` while it is black. The Service adds `presets`, `history`, `shown`, `applets` and `placements`. */
  hello(): Omit<Hello, "presets" | "history" | "shown" | "leds" | "clock" | "applets" | "placements" | "settings" | "dark" | "display"> {
    return { type: "hello", protocol: PROTOCOL, modules: Object.fromEntries(this.names().map((n) => [n, this.entry(n)])) as Hello["modules"] };
  }
}
