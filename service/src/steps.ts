// The words of an undo step, made once, by the Service, from the write that caused the step: what, then what happened to it.
// A step that changed a colour carries the colour before and after. Pure: nothing here reads or changes any state.
import type { SettingSpec } from "./applets/definitions";
import type { Placement } from "./arrangement";
import type { StepWords } from "./history";
import { isColour } from "./masterhub";
import type { ImageHeader, Kind, Light, LightWrite, NudgeWrite, ScreenWrite, VoidLook } from "./messages";
import { kindOfName, type ModuleName } from "./modules";
import { byPlace, isLed, parsePlace, type PlaceName } from "./places";

const capital = (kind: Kind) => `${kind[0].toUpperCase()}${kind.slice(1)}`;
/** A Module's own name and a space before everything else, on any Module but the first of its kind: `key2 `, `base2 `. */
const prefix = (module: ModuleName) => (module === kindOfName(module) ? "" : `${module} `);

/**
 * `Key 3`, `Fader 2`, `Knob 0`, `Dial`, `Base`; on a later Module `key2 Key 3`, `dial2 Dial`, `base2 Base`. An LED is its
 * Light's words and its number there: `Knob 0 LED 2`, `Base LED 14`, `fader2 Fader 3 LED 7`.
 */
export function placeWords(place: PlaceName): string {
  const p = parsePlace(place);
  if (!p) return place;
  if (isLed(p)) return `${placeWords(p.lightPlace)} LED ${p.led}`;
  return `${prefix(p.module)}${capital(p.kind as Kind)}${p.kind === "dial" || p.kind === "base" ? "" : ` ${p.index}`}`;
}

/** The fields of a Light a step can name, in the order it names them. */
const FIELDS = ["colour", "brightness", "effect"] as const;
type Field = (typeof FIELDS)[number];
/** One field alone is said with its value, but for a colour, which the swatches show; several are their names. */
const fieldWords = (fields: readonly Field[], value: (f: Field) => unknown): string =>
  fields.length === 1 && fields[0] !== "colour" ? `${fields[0]} ${value(fields[0])}` : fields.join(", ");

/**
 * `before` and `after`: that Module's Lights (`HandSet.lights[w.module]`) when the step began and now. The step names the
 * fields that differ between the two on any Light the write names; when none does (a gesture back where it began), the fields
 * the write itself carries. Its colours are those of the lowest Light the write names whose colour differs.
 */
export function lightWords(w: LightWrite, before: readonly Light[], after: readonly Light[]): StepWords {
  const kind = kindOfName(w.module);
  const what = kind === "base" ? "Base Light" : w.index === undefined ? `${capital(kind)} module Lights` : `${capital(kind)} ${w.index} Light`;
  const named = kind === "base" ? [0] : w.index !== undefined ? [w.index] : after.map((_, i) => i);
  /** The lowest Light the write names on which that field differs, or undefined. */
  const lowest = (f: Field) => named.find((i) => before[i] !== undefined && after[i] !== undefined && before[i][f] !== after[i][f]);
  const differ = FIELDS.filter((f) => lowest(f) !== undefined);
  const fields = differ.length > 0
    ? fieldWords(differ, (f) => after[lowest(f)!][f])
    : fieldWords(FIELDS.filter((f) => w[f] !== undefined), (f) => w[f]);
  const text = `${prefix(w.module)}${what}: ${fields}`;
  const i = lowest("colour");
  return i === undefined ? { text } : { text, from: before[i].colour, to: after[i].colour };
}

/** A Screen's hand-set values: its brightness, and a Key module's void (absent for a Dial Screen, which has none). */
export interface ScreenLook { brightness: number; void?: VoidLook }

/**
 * `before` and `after`: that Screen's values when the step began and now. The step names what differs between the two,
 * brightness then void, each with its value as it is now: `brightness 60`, `void shown`, `brightness 60, void shown`. A
 * Screen has no colour to leave to swatches, so several are said with their values too, where a Light's are names alone.
 * When nothing differs (a gesture back where it began), what the write itself carries.
 */
export function screenWords(w: ScreenWrite, before: ScreenLook, after: ScreenLook): StepWords {
  const fields = (["brightness", "void"] as const).filter((f) => before[f] !== after[f]);
  const said = fields.length > 0
    ? fields.map((f) => `${f} ${after[f]}`)
    : (["brightness", "void"] as const).filter((f) => w[f] !== undefined).map((f) => `${f} ${w[f]}`);
  return { text: `${prefix(w.module)}${capital(kindOfName(w.module))} module Screen: ${said.join(", ")}` };
}

export function imageWords(h: ImageHeader, cleared: boolean): StepWords {
  const what = kindOfName(h.module) === "dial" ? "Dial image" : h.panel ? "Whole-panel image" : `Key ${h.index}: image`;
  return { text: `${prefix(h.module)}${what} ${cleared ? "cleared" : "set"}` };
}

export function nudgeWords(w: NudgeWrite): StepWords {
  return { text: `${prefix(w.module)}Key ${w.index}: nudged to ${w.x}, ${w.y}` };
}

/** Where a Placement is, as a step says it: the first of its Places in Place order, and how many more: `Key 3`, `Key 0 +14`, `Dial`. */
const where = (places: readonly PlaceName[]): string => {
  const sorted = [...places].sort(byPlace);
  return `${placeWords(sorted[0])}${sorted.length > 1 ? ` +${sorted.length - 1}` : ""}`;
};

/**
 * `name`: the Applet's name, its id while it is not listed. `before` undefined: placed; `after` undefined: removed. Else its
 * Places changed (moved) or its settings did. Every step says which Placement, by where it is: a removal where it was, a move
 * where it now is (two Placements of one Applet are two different rows). `settings`: the Applet's own, for the colours: those of the first setting, in the
 * Applet's own order, of type `colour` whose value differs and is a colour both before and after; where the Placement holds
 * none, its value is the setting's default, which is what the Applet showed.
 */
export function placementWords(name: string, before: Placement | undefined, after: Placement | undefined, settings?: Record<string, SettingSpec>): StepWords {
  if (!after) return { text: `Removed ${name} from ${where(before!.places)}` };
  if (!before) return { text: `Placed ${name} on ${where(after.places)}` };
  if (JSON.stringify(before.places) !== JSON.stringify(after.places)) return { text: `${name} on ${where(after.places)}: moved` };
  const text = `${name} on ${where(after.places)}: settings`;
  for (const [key, spec] of Object.entries(settings ?? {})) {
    if (spec.type !== "colour") continue;
    const [from, to] = [before.settings[key] ?? spec.default, after.settings[key] ?? spec.default];
    if (from !== to && isColour(from) && isColour(to)) return { text, from, to };
  }
  return { text };
}

/** `Loaded Preset Night`; a name that already begins `Preset ` is not doubled: `Loaded Preset 3`. */
export function presetWords(name: string): StepWords {
  return { text: name.startsWith("Preset ") ? `Loaded ${name}` : `Loaded Preset ${name}` };
}
