// The Mirror: everything the Bench draws, kept only from what the Service sends. Pure, so it is tested without a browser.
import type { AppletInfo } from "../src/applets/definitions";
import { PRESET_SLOTS } from "../src/constants";
import type { DisplayState, Hello, HistoryStep, LedMessage, LedShow, Light, PlacementInfo, PresetInfo, ServerMessage } from "../src/messages";
import type { ModuleName } from "../src/modules";
import { isLed, keyWindow, parsePlace, windowTable, type LedPlace, type PlaceName } from "../src/places";
import type { Settings } from "../src/settings";
import { ledWords } from "./words";

/** The Clicks heard from one roller of a Roller module since this connect: those down (`+1`) and those up (`-1`), counted apart, never netted. */
export interface RollerCount { down: number; up: number }

export interface Mirror {
  connected: boolean;
  modules: Hello["modules"] | null; // the hand-set look; null until the first hello
  /**
   * Clicks counted from this connect (the Service keeps no turn counts), by Module name: a Knob module's three, a Dial module's
   * one, a Roller module's two rollers each with its Clicks down and up. A Module not yet turned has no entry (see clicksOf
   * and rollerClicksOf).
   */
  clicks: { knob: number[]; dial: number; [module: ModuleName]: number | number[] | RollerCount[] };
  presets: (PresetInfo | null)[]; // the six slots, slot 0 first; null for an empty one (six nulls until a hello)
  /**
   * The undo and redo steps as the Service last said: how many each has, the steps oldest first, and how many of them are in
   * force (`at`). `steps` is null while it is a Service from before the list (then `at` is `undo`).
   */
  history: { undo: number; redo: number; at: number; steps: HistoryStep[] | null };
  applets: AppletInfo[]; // the Applets that can be placed, as the Service last listed them
  placements: PlacementInfo[]; // every Placement in force, the Pinned first
  /** What the MasterHub shows over the hand-set look: each Light where an Applet shows, and the `r` of each Screen's newest picture (`/shown/<module>`; 0 until a hello tells one). */
  shown: { lights: Partial<Record<PlaceName, Light>>; key: number; dial: number; [module: string]: number | Partial<Record<PlaceName, Light>> };
  /**
   * Every LED that is not simply its Light, by its Place, as the Service last told: what it plays and which Placement set it.
   * Empty until a hello, and from a Service from before every LED its own. A new object whenever one changes.
   */
  leds: Partial<Record<PlaceName, LedShow>>;
  /** The Service's shared clock as the last hello said it, in ms; null from a Service that says none. It is not the time of day. */
  clock: number | null;
  /** How many hellos this Mirror has taken: the page notes its own time whenever this rises, to count the clock on from there. */
  hellos: number;
  /** The Applet of every Placement this Mirror was told of, removed ones included (no `placement` is used twice), so a line a Placement logs as it stops still names it. */
  appletOf: Record<string, string>;
  log: string[]; // newest first
  folds: Fold[]; // one per log line, in the same order: what the line may fold with
  /** The Service's settings, as it last said them; null until a hello, and with a Service from before them. */
  settings: Settings | null;
  /** The MasterHub is dark, as the Service last said: its Screens black and its Lights off, over what the page goes on drawing. */
  dark: boolean;
  /** The computer's displays as the Service last said them, with a hello or a `settings` echo; null where it said nothing. */
  display: DisplayState | null;
  /** The MasterHub is simulated (`bun run sim`), as the last hello said: no device is attached, and the Bench may operate it. */
  simulated: boolean;
}

/** What a log line may fold with: its `key` (none: it never folds), and how many messages it stands for. */
export interface Fold { key?: string; n: number }

export const LOG_LINES = 200;

const HISTORY = "history";
/** Fold-key prefixes: a line a Placement logged (`applet-log:<placement>`), what an Applet shows on a Light (`shown:<place>`), and what an LED plays (`led:<place>`). */
const APPLET_LOG = "applet-log:", SHOWN = "shown:", LED = "led:";

/** True for the log line of a line a Placement logged. */
export const isAppletLine = (f: Fold): boolean => f.key?.startsWith(APPLET_LOG) === true;

const emptySlots = (): (PresetInfo | null)[] => Array(PRESET_SLOTS).fill(null);

/** What a `hello` or a `history` message says of the steps, as copies. A Service from before the list says the two counts alone, and one from before Presets nothing. */
function historyOf(h: { undo: number; redo: number; at?: number; steps?: HistoryStep[] } | undefined): Mirror["history"] {
  if (!h) return { undo: 0, redo: 0, at: 0, steps: null };
  const steps = Array.isArray(h.steps) ? h.steps.map((s) => ({ ...s })) : null;
  return { undo: h.undo, redo: h.redo, at: steps && typeof h.at === "number" ? h.at : h.undo, steps };
}

/**
 * True for a `history` that only brought a row up to date (a gesture's, as its writes arrive): no `id`, the counts the Mirror
 * holds, and the same steps by the time each was made. A new step where the list is full leaves the counts as they were
 * too, but its times differ. From a Service from before the list the counts are all there is to compare.
 */
function sameSteps(was: Mirror["history"], msg: { undo: number; redo: number; steps?: HistoryStep[]; id?: string }): boolean {
  if (msg.id !== undefined || msg.undo !== was.undo || msg.redo !== was.redo) return false;
  if (!Array.isArray(msg.steps) || !was.steps) return !Array.isArray(msg.steps) && !was.steps;
  return msg.steps.length === was.steps.length && msg.steps.every((s, i) => s.when === was.steps![i].when);
}

export function initial(): Mirror {
  return {
    connected: false, modules: null, clicks: { knob: [0, 0, 0], dial: 0 }, presets: emptySlots(), history: historyOf(undefined),
    applets: [], placements: [], shown: { lights: {}, key: 0, dial: 0 }, appletOf: {}, log: [], folds: [], simulated: false,
    settings: null, dark: false, display: null, leds: {}, clock: null, hellos: 0,
  };
}

/** The Placement that holds `place`: the one listing it that is not `blocked` (where one is blocked, a Pinned one holds it). */
export function holderOf(m: Mirror, place: PlaceName): PlacementInfo | undefined {
  return m.placements.find((p) => p.state !== "blocked" && p.places.includes(place));
}

/** What a Place's label says of the Placements on it; each part absent when there is none (see placeMarks). */
export interface PlaceMarks {
  /** The holder: its Applet's name, whether it is Pinned, its own word when it is `missing` or `failed`, and the label's title: its `error` when it has a word, else its name, id, whether Pinned and any last error. */
  holder?: { name: string; pinned: boolean; word?: "missing" | "failed"; title: string };
  /** The `blocked` Placements that list the Place, apart from the holder: the first by name, then the word, then `+n` for the rest (`Drift blocked +1`); the title has one line for each, `Name (placement): error`. */
  blocked?: { text: string; title: string };
  /** Why something on the Place is not running, one line per Placement (the holder's error, then each blocked one's line): the title of the Place's element. */
  why?: string;
}

/** An Applet's name as it says of itself; its id while it is not listed (a `missing` Placement's, say). */
export const appletName = (m: Mirror, applet: string): string => m.applets.find((a) => a.applet === applet)?.name ?? applet;

/**
 * What the label of `place` says. The holder is named with its own state; a `blocked` Placement listing the Place is named apart,
 * so a running Pin over a blocked Placement never reads as blocked itself. A blocked Placement holds none of its Places, so on
 * those the Pin does not hold there is no holder: the label then names only the blocked one.
 */
export function placeMarks(m: Mirror, place: PlaceName): PlaceMarks {
  const marks: PlaceMarks = {};
  const why: string[] = [];
  const holder = holderOf(m, place);
  if (holder) {
    const name = appletName(m, holder.applet);
    const word = holder.state === "missing" || holder.state === "failed" ? holder.state : undefined;
    const title = word ? (holder.error ?? word) : `${name} (${holder.placement})${holder.pinned ? ", pinned" : ""}${holder.error ? `: ${holder.error}` : ""}`;
    marks.holder = { name, pinned: holder.pinned, ...(word ? { word } : {}), title };
    if (word) why.push(title);
  }
  const blocked = m.placements.filter((p) => p.state === "blocked" && p.places.includes(place));
  if (blocked.length > 0) {
    const lines = blocked.map((p) => `${appletName(m, p.applet)} (${p.placement}): ${p.error ?? "blocked"}`);
    marks.blocked = { text: `${appletName(m, blocked[0].applet)} blocked${blocked.length > 1 ? ` +${blocked.length - 1}` : ""}`, title: lines.join("\n") };
    why.push(...lines);
  }
  if (why.length > 0) marks.why = why.join("\n");
  return marks;
}

/** The Clicks counted for one Knob (`index`) of a Knob module, or for a Dial module's Dial, since this connect. */
export function clicksOf(m: Mirror, module: ModuleName, index = 0): number {
  const c = m.clicks[module];
  const n = typeof c === "number" ? c : c?.[index];
  return typeof n === "number" ? n : 0;
}

/** The Clicks counted for one roller (`index`) of a Roller module since this connect, down and up apart; none heard is none each way. */
export function rollerClicksOf(m: Pick<Mirror, "clicks">, module: ModuleName, index: number): RollerCount {
  const c = m.clicks[module];
  const n = Array.isArray(c) ? c[index] : undefined;
  return typeof n === "object" ? n : { down: 0, up: 0 };
}

/** What shows on the Light of `place` (the Base, a Fader or a Knob): the Applet's Light where one shows, else the hand-set one. Only after a hello. */
export function lightShown(m: Mirror, place: PlaceName): Light {
  const shown = m.shown.lights[place];
  if (shown) return shown;
  if (!m.modules) throw new Error("lightShown: there has been no hello");
  const p = parsePlace(place), e = p && m.modules[p.module];
  if (e?.kind === "base") return e.light;
  if (e?.kind === "fader") return e.faders[p!.index].light;
  if (e?.kind === "knob") return e.knobs[p!.index].light;
  throw new RangeError(`${place} has no Light`);
}

/** The fold key of a `light`, `screen`, `nudge` or `probe` message, write or echo: its kind and target, e.g. `light:knob:1`, `nudge:key:7`, `probe:key:`, or `light:fader:` for every Fader Light. */
export function foldKey(m: { type: string; module: string; index?: number }): string {
  return `${m.type}:${m.module}:${m.index ?? ""}`;
}

const IN = "←", OUT = "→";

/** The key of the newest `light`, `screen`, `nudge` or `probe` line the Bench sent, if any. */
function newestSentKey(m: Mirror): string | undefined {
  for (let i = 0; i < m.log.length; i++) if (m.log[i][0] === OUT && m.folds[i].key !== undefined) return m.folds[i].key;
  return undefined;
}

/**
 * The log line a new line with a fold key folds into, or -1 for none.
 *
 * A line a Placement logged folds only into the line just before it, when that is from the same Placement.
 *
 * A `light`, `screen`, `nudge`, `probe` or `shown` line folds into the newest line of its direction for the same target (a run of
 * presses on a Key's nudge arrows is a line each way, as a drag is, and so is a probe line stepped across a Screen). The search looks back
 * past `history` lines and past the other direction's `light`, `screen`, `nudge` and `history` lines (a drag's writes and echoes
 * interleave), and a `shown` line and a `light`, `screen` or `nudge` line look past each other (what an Applet shows on a Light comes at
 * times of its own, between the echoes of a drag); any other line ends it: a note, a Control event, an image, an error, a
 * Preset, a Placement, a line a Placement logged, an undo sent, or a line of this direction and kind for another target. So
 * each echo stays beside its own write.
 *
 * An `led` line looks past the lines of other LEDs as well: a Placement sets its LEDs one after another, each time it sets
 * them, so each LED keeps its one line.
 *
 * One exception, for the drag of a whole Module: a write to every Light of a Module is echoed once per Light, so while the newest
 * line the Bench sent is such a write (key `light:<module>:`), an echo also looks past that Module's other Lights.
 */
function foldTarget(m: Mirror, line: string, key: string): number {
  if (key.startsWith(APPLET_LOG)) return m.folds[0]?.key === key ? 0 : -1;
  const dir = line[0];
  const shown = key.startsWith(SHOWN), led = key.startsWith(LED);
  const module = key.slice(0, key.lastIndexOf(":") + 1); // `light:fader:`: also the key of a write to every Fader Light
  const wholeModule = dir === IN && newestSentKey(m) === module;
  for (let i = 0; i < m.log.length; i++) {
    const k = m.folds[i].key;
    if (k === undefined || k.startsWith(APPLET_LOG)) return -1;
    if (m.log[i][0] !== dir || k === HISTORY) continue;
    if (k === key) return i;
    if (led && k.startsWith(LED)) continue;
    if (k.startsWith(SHOWN) !== shown) continue;
    if (wholeModule && k.startsWith(module)) continue;
    return -1;
  }
  return -1;
}

/** The log with `line` added, newest first; a line with a fold key replaces the line it folds into, with " ×N" appended. A `history` line never folds: its key only lets the search pass it. */
function logged(m: Mirror, line: string, key?: string): Pick<Mirror, "log" | "folds"> {
  const i = key === undefined || key === HISTORY ? -1 : foldTarget(m, line, key);
  if (i < 0) return { log: [line, ...m.log].slice(0, LOG_LINES), folds: [{ key, n: 1 }, ...m.folds].slice(0, LOG_LINES) };
  const n = m.folds[i].n + 1;
  return { log: m.log.with(i, `${line} ×${n}`), folds: m.folds.with(i, { key, n }) };
}

/** The fold key of a message's log line (see `foldTarget`); none for a line that never folds. */
function keyOf(msg: ServerMessage): string | undefined {
  switch (msg.type) {
    case "light": case "screen": case "nudge": case "probe": return foldKey(msg);
    case "history": return HISTORY;
    case "applet-log": return `${APPLET_LOG}${msg.placement}`;
    case "shown": return "place" in msg ? `${SHOWN}${msg.place}` : undefined;
    case "led": return `${LED}${msg.place}`;
    default: return undefined;
  }
}

/**
 * Whether `show` is what an `led` message may carry: null, or a Timeline of at least one keyframe (a time, a colour as six hex
 * digits, whether it fades) with its period, phase, start and Placement. The Service sends nothing else; anything else is ignored
 * here, so that nothing the page draws from (leds.ts) meets a Timeline it cannot play.
 */
function showOk(show: unknown): show is LedShow | null {
  if (show === null) return true;
  if (typeof show !== "object") return false;
  const s = show as Partial<LedShow>, t = s.timeline as Partial<LedShow["timeline"]> | undefined;
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  return num(s.phase) && num(s.start) && typeof s.placement === "string" && typeof t === "object" && t !== null && num(t.period)
    && Array.isArray(t.keyframes) && t.keyframes.length > 0
    && t.keyframes.every((k: unknown) => typeof k === "object" && k !== null && num((k as { at?: unknown }).at)
      && typeof (k as { colour?: unknown }).colour === "string" && /^#[0-9a-f]{6}$/i.test((k as { colour: string }).colour) && typeof (k as { fade?: unknown }).fade === "boolean");
}

/**
 * The LED an `led` message is about, when the Mirror lists its Module and the message is well formed (showOk); undefined for
 * any other Place, a malformed message, and before a hello.
 */
function ledOf(m: Mirror, msg: LedMessage): LedPlace | undefined {
  const p = typeof msg.place === "string" ? parsePlace(msg.place) : undefined;
  return p && isLed(p) && m.modules?.[p.module] && showOk(msg.show) ? p : undefined;
}

/**
 * The log line of an `led` message: what the LED plays from now on, and the Applet that set it, by its name (its id while it
 * is not listed, and the Placement's id where the Mirror was never told of the Placement).
 */
function ledLine(m: Mirror, p: LedPlace, show: LedShow | null): string {
  if (show === null) return `${ledWords(p.name)} is its Light's again`;
  const applet = m.appletOf[show.placement];
  const who = applet === undefined ? show.placement : appletName(m, applet);
  const t = show.timeline;
  return `${ledWords(p.name)} ${t.keyframes.length === 1 ? `shows ${t.keyframes[0].colour}` : `plays a Timeline of ${t.period} ms`} (${who})`;
}

/**
 * The log line for a message from the Service. A hello and the list of Applets are summed up: each is a whole state. So is a
 * `module` message, which carries its Module's whole entry: the line says which Module, and whether it is there. A `history`
 * line is its counts and its `id`: the steps are in the History panel. A line a Placement logged is `<applet> <placement>: <line>`.
 * An `led` message is said in words (see ledLine).
 */
function describe(m: Mirror, msg: ServerMessage): string {
  if (msg.type === "hello") return `${IN} hello (protocol ${msg.protocol})`;
  if (msg.type === "module") return `${IN} ${JSON.stringify({ type: msg.type, module: msg.module, present: msg.present, ...("forgotten" in msg ? { forgotten: true } : {}) })}`;
  if (msg.type === "history") return `${IN} ${JSON.stringify({ type: msg.type, undo: msg.undo, redo: msg.redo, ...(msg.id !== undefined ? { id: msg.id } : {}) })}`;
  if (msg.type === "applets") return `${IN} applets: ${msg.applets.map((a) => a.applet).join(", ") || "none"}`;
  if (msg.type === "led") { const p = ledOf(m, msg); return p ? `${IN} ${ledLine(m, p, msg.show)}` : `${IN} ${JSON.stringify(msg)}`; }
  if (msg.type === "applet-log") return `${[m.appletOf[msg.placement], msg.placement].filter(Boolean).join(" ")}: ${msg.line}`;
  return `${IN} ${JSON.stringify(msg)}`;
}

/** The list with the Pinned first, each part in its own order. */
const pinnedFirst = (ps: PlacementInfo[]) => [...ps.filter((p) => p.pinned), ...ps.filter((p) => !p.pinned)];

/**
 * The Mirror after one message from the Service. Every message adds one log line, or folds into one (see `foldTarget`), but for
 * a `shown` message for a Screen: that says only that a new picture is there to draw, up to ten times a second per Screen;
 * and for a `history` that only brought a row up to date (see `sameSteps`), once per write of a drag; and for an `led`
 * message about a Module the Mirror does not list, or a malformed one, which changes nothing at all.
 */
export function apply(m: Mirror, msg: ServerMessage): Mirror {
  if (msg.type === "led" && !ledOf(m, msg)) return m;
  const quiet = (msg.type === "shown" && "module" in msg) || (msg.type === "history" && sameSteps(m.history, msg));
  const lines = quiet ? {} : logged(m, describe(m, msg), keyOf(msg));
  if (msg.type === "hello") {
    // a Service from before Presets sends neither presets nor history, and one from before Applets none of applets, placements and shown
    const presets = Array.from({ length: PRESET_SLOTS }, (_, i) => msg.presets?.[i] ?? null).map((p) => (p ? { ...p } : null));
    const history = historyOf(msg.history);
    const placements = structuredClone(msg.placements ?? []);
    const { lights: shownLights, ...screens } = msg.shown ?? { lights: [] }; // the rest: each Screen's number, by Module name
    const shown = {
      ...(screens as Record<string, number>),
      lights: Object.fromEntries((shownLights ?? []).map(({ place, light }) => [place, { ...light }])),
      key: msg.shown?.key ?? 0, dial: msg.shown?.dial ?? 0,
    };
    const appletOf = { ...m.appletOf, ...Object.fromEntries(placements.map((p) => [p.placement, p.applet])) };
    return {
      ...m, connected: true, modules: structuredClone(msg.modules), clicks: { knob: [0, 0, 0], dial: 0 }, presets, history,
      applets: structuredClone(msg.applets ?? []), placements, shown, appletOf, simulated: msg.simulated === true,
      // a Service from before the settings sends none of the three: nothing to set, and it is never dark
      settings: msg.settings ? structuredClone(msg.settings) : null, dark: msg.dark === true, display: msg.display ?? null,
      // a Service from before every LED its own says neither: no LED is drawn, and there is no clock to draw one from
      leds: Object.fromEntries((msg.leds ?? []).filter((l) => l && typeof l.place === "string" && l.show !== null && showOk(l.show)).map(({ place, show }) => [place, structuredClone(show)])), clock: msg.clock ?? null, hellos: m.hellos + 1, ...lines,
    };
  }
  switch (msg.type) {
    case "preset": {
      const info = msg.name === null ? null : { name: msg.name, savedAt: msg.savedAt ?? "" };
      return { ...m, presets: m.presets.map((p, i) => (i === msg.slot ? info : p)), ...lines };
    }
    case "history":
      return { ...m, history: historyOf(msg), ...lines };
    case "settings":
      return { ...m, settings: { dark: { ...msg.dark } }, display: msg.display, ...lines };
    case "dark":
      return { ...m, dark: msg.dark, ...lines };
    case "applets":
      return { ...m, applets: structuredClone(msg.applets), ...lines };
    case "placement": {
      if ("removed" in msg) return { ...m, placements: m.placements.filter((p) => p.placement !== msg.placement), ...lines };
      const { type: _type, id: _id, ...info } = structuredClone(msg);
      const at = m.placements.findIndex((p) => p.placement === info.placement);
      const placements = pinnedFirst(at < 0 ? [...m.placements, info] : m.placements.with(at, info));
      return { ...m, placements, appletOf: { ...m.appletOf, [info.placement]: info.applet }, ...lines };
    }
    case "shown": {
      if ("module" in msg) return { ...m, shown: { ...m.shown, [msg.module]: msg.r } };
      const lights = { ...m.shown.lights };
      if (msg.light) lights[msg.place] = { ...msg.light };
      else delete lights[msg.place];
      return { ...m, shown: { ...m.shown, lights }, ...lines };
    }
    case "led": {
      // a new object each time, as for the Lights an Applet shows: the page draws the desk again when it is another
      const leds = { ...m.leds };
      if (msg.show) leds[msg.place] = structuredClone(msg.show);
      else delete leds[msg.place];
      return { ...m, leds, ...lines };
    }
  }
  if (!m.modules) return { ...m, ...lines }; // nothing more to update before the first hello
  // Every Module is kept by its name, as the Service lists it. A message about a name the Mirror does not hold (the Service
  // tells of each Module before anything about it) changes nothing. Only the entry of the Module the message names is copied:
  // every other entry is the object it was, so the page can tell which Modules to draw again, however many there are.
  const name = "module" in msg && typeof msg.module === "string" ? msg.module : undefined;
  const modules = { ...m.modules };
  let clicks = m.clicks, shown = m.shown, leds = m.leds;
  const on = name !== undefined && modules[name] && msg.type !== "module" ? (modules[name] = structuredClone(modules[name])) : undefined;
  switch (msg.type) {
    case "key":
      if (on?.kind === "key") on.keys[msg.index].down = msg.down;
      break;
    case "fader":
      if (on?.kind === "fader") on.faders[msg.index].at = msg.at;
      break;
    case "knob":
      if ("clicks" in msg) {
        if (on?.kind !== "knob") break;
        const was = clicks[msg.module];
        const knob = Array.isArray(was) ? [...(was as number[])] : [0, 0, 0];
        knob[msg.index] += msg.clicks;
        clicks = { ...clicks, [msg.module]: knob };
      } else if (on?.kind === "knob") on.knobs[msg.index].down = msg.down;
      break;
    case "roller": {
      // One Click is one report from the Module (`+1` down, `-1` up). The two directions are counted apart: a roller is stroked
      // up and down, so the net of them says little and the Bench keeps both.
      if (on?.kind !== "roller") break;
      const was = clicks[msg.module];
      const rollers: RollerCount[] = [0, 1].map((i) => ({ down: 0, up: 0, ...(Array.isArray(was) ? (was[i] as RollerCount | undefined) : undefined) }));
      if (msg.index === 0 || msg.index === 1) rollers[msg.index][msg.clicks === 1 ? "down" : "up"]++;
      clicks = { ...clicks, [msg.module]: rollers };
      break;
    }
    case "dial":
      if ("clicks" in msg) { if (on?.kind === "dial") clicks = { ...clicks, [msg.module]: clicksOf(m, msg.module) + msg.clicks }; }
      else if (on?.kind === "dial") on.down = msg.down;
      break;
    case "module": {
      // The message is the Module's whole entry: one first seen in mid-session is added, and a forgotten one goes, with its
      // turn count and its Screen's picture number (a kind name stays, and the Service tells its entry instead).
      const { type: _type, module, id: _id, ...entry } = msg;
      if ("forgotten" in entry) {
        delete modules[module];
        const { [module]: _turns, ...counted } = clicks;
        const { [module]: _picture, ...screens } = shown;
        clicks = counted as Mirror["clicks"];
        shown = screens as Mirror["shown"];
        const played = Object.keys(leds).filter((place) => parsePlace(place)?.module === module);
        if (played.length > 0) leds = Object.fromEntries(Object.entries(leds).filter(([place]) => !played.includes(place)));
      } else modules[module] = { ...modules[module], ...entry };
      break;
    }
    case "light": {
      const light = { colour: msg.colour, brightness: msg.brightness, effect: msg.effect };
      if (on?.kind === "base") on.light = light;
      else if (on?.kind === "fader") on.faders[msg.index!].light = light;
      else if (on?.kind === "knob") on.knobs[msg.index!].light = light;
      break;
    }
    case "screen":
      if (on?.kind === "key" || on?.kind === "dial") on.screen.brightness = msg.brightness;
      if (on?.kind === "key" && msg.void !== undefined) on.screen.void = msg.void;
      break;
    case "nudge":
      if (on?.kind === "key" && on.keys[msg.index]) on.keys[msg.index].nudge = { x: msg.x, y: msg.y };
      break;
    case "windows":
      // The table in force, and each Key's window by it, as a hello says them.
      if (on?.kind === "key") {
        const table = windowTable(msg.columns, msg.rows);
        if (typeof table === "string") break; // not a table: the entry stays as it is
        on.windows = { columns: table.columns, rows: table.rows, custom: msg.custom };
        on.keys.forEach((k, i) => { k.window = keyWindow(i, table); });
      }
      break;
    case "probe":
      if (on?.kind === "key") on.screen.probe = msg.show === null ? null : msg.show === "ruler" ? { show: "ruler" } : { show: msg.show, at: msg.at ?? 0 };
      break;
    case "image":
      if (on?.kind === "dial") on.screen.image = msg.url;
      else if (on?.kind === "key") { if (msg.panel) on.screen.panel = msg.url; else on.keys[msg.index!].image = msg.url; }
      break;
    case "error":
      break; // only logged
  }
  return { ...m, modules, clicks, shown, leds, ...lines };
}

/** The Mirror after the Bench sent `text` (a log line; an image frame is described, not dumped). Lines sent with the same `key` fold (see `foldTarget`); with none a line never folds. */
export function sent(m: Mirror, text: string, key?: string): Mirror {
  return { ...m, ...logged(m, `→ ${text}`, key) };
}

/** The Mirror after the connection opened or closed. A new hello redraws everything. */
export function connection(m: Mirror, connected: boolean): Mirror {
  return { ...m, connected, ...logged(m, connected ? "connected" : "disconnected") };
}
