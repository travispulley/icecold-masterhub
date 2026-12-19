// What an Applet says of itself (its definition: name, description, `places`, `settings`), and a Placement's settings, both
// checked. Pure: the host, the Worker and the Bench share it. A definition is read from the Applet's file inside a Worker and
// checked here in the Service; settings come from a Client and are checked here before they are kept.
import type { SettingValue } from "../arrangement";
import { isColour } from "../masterhub";
import { LEDS } from "../leds/layout";
import { PLACES, parsePlace, type PlacesSpec } from "../places";

/** One field of an Applet's settings, as the Bench shows it in a form. */
export type SettingSpec =
  | { type: "text"; label: string; default?: string }
  | { type: "number"; label: string; default?: number; min?: number; max?: number; step?: number }
  | { type: "colour"; label: string; default?: string }
  | { type: "toggle"; label: string; default?: boolean }
  | { type: "choice"; label: string; options: string[]; default?: string }
  | { type: "picture"; label: string };

/**
 * An Applet the Service can run: `applet` is its id, the name of its file. `builtin`: from the Service's own folder of
 * built-ins; `example`: from its folder of worked examples; neither: from the person's own folder.
 */
export interface AppletInfo { applet: string; name: string; description: string; places: PlacesSpec; settings: Record<string, SettingSpec>; builtin: boolean; example: boolean }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** An uploaded file is named by the SHA-256 of its bytes, so a picture setting can never name a path. */
const FILE_NAME = /^[0-9a-f]{64}$/;

/** How many Places there are of each counted kind. */
const count = (kind: string) => PLACES.filter((p) => parsePlace(p)!.kind === kind).length;
/** The LEDs are counted by themselves: those of the first Base, Fader module and Knob module together. */
const COUNT = { keys: count("key"), faders: count("fader"), knobs: count("knob"), rollers: count("roller"), leds: Object.values(LEDS).reduce((n, l) => n + l.count, 0) };

/** Why `v` does not fit the setting, as words to follow its name; undefined when it fits. */
export function settingProblem(spec: SettingSpec, v: unknown): string | undefined {
  switch (spec.type) {
    case "text": return typeof v === "string" ? undefined : "must be text";
    case "number":
      if (!isNumber(v)) return "must be a number";
      if (spec.min !== undefined && v < spec.min) return `must be at least ${spec.min}`;
      if (spec.max !== undefined && v > spec.max) return `must be at most ${spec.max}`;
      return undefined;
    case "colour": return isColour(v) ? undefined : "must be a colour, #rrggbb";
    case "toggle": return typeof v === "boolean" ? undefined : "must be true or false";
    case "choice": return typeof v === "string" && spec.options.includes(v) ? undefined : `must be one of ${spec.options.join(", ")}`;
    case "picture":
      return isObj(v) && Object.keys(v).length === 1 && typeof v.file === "string" && FILE_NAME.test(v.file) ? undefined : "must be { file } naming an uploaded file";
  }
}

/**
 * A Placement's settings as kept, or a sentence saying what is wrong. Unknown keys and wrong types are refused; any setting
 * may be left out. Defaults are filled in by the Worker, not here, so what is kept is only what a person chose.
 */
export function checkSettings(spec: Record<string, SettingSpec>, values: unknown): Record<string, SettingValue> | string {
  if (!isObj(values)) return "settings must be an object";
  const kept: Record<string, SettingValue> = {};
  for (const [key, v] of Object.entries(values)) {
    const s = Object.hasOwn(spec, key) ? spec[key] : undefined;
    if (!s) return `there is no setting ${key}`;
    const bad = settingProblem(s, v);
    if (bad) return `setting ${key} ${bad}`;
    kept[key] = s.type === "picture" ? { file: (v as { file: string }).file } : (v as SettingValue);
  }
  return kept;
}

function checkPlaces(v: unknown): PlacesSpec | string {
  if (!isObj(v)) return "places must be an object, such as { keys: { min: 1, max: 15 } }";
  const out: PlacesSpec = {};
  for (const [kind, x] of Object.entries(v)) {
    if (x === undefined) continue;
    if (kind === "keys" || kind === "faders" || kind === "knobs" || kind === "rollers" || kind === "leds") {
      if (!isObj(x) || !isWhole(x.min) || !isWhole(x.max) || x.min > x.max) return `places.${kind} must be { min, max }, whole numbers with min no more than max`;
      if (x.min > COUNT[kind]) return `places.${kind} asks for at least ${x.min}, and there are ${COUNT[kind]}`;
      if (kind !== "keys") { out[kind] = { min: x.min, max: x.max }; continue; }
      if (x.shape !== undefined && x.shape !== "any" && x.shape !== "row" && x.shape !== "block") return "places.keys.shape must be any, row or block";
      out.keys = { min: x.min, max: x.max, ...(x.shape === undefined ? {} : { shape: x.shape }) };
    } else if (kind === "dial" || kind === "base") {
      if (x !== true && x !== false && x !== "optional") return `places.${kind} must be true, false or "optional"`;
      out[kind] = x;
    } else return `places.${kind} is not a kind of Place: they are keys, faders, knobs, rollers, dial, base and leds`;
  }
  const most = (out.keys?.max ?? 0) + (out.faders?.max ?? 0) + (out.knobs?.max ?? 0) + (out.rollers?.max ?? 0) + (out.leds?.max ?? 0) + (out.dial ? 1 : 0) + (out.base ? 1 : 0);
  return most > 0 ? out : "places allows no Place: give at least one of keys, faders, knobs, rollers, dial, base or leds";
}

function checkSettingSpec(v: unknown): SettingSpec | string {
  if (!isObj(v)) return "must be { type, label }";
  if (typeof v.label !== "string") return "needs a label";
  const { label } = v;
  let spec: SettingSpec;
  switch (v.type) {
    case "text": case "colour": case "toggle": spec = { type: v.type, label }; break;
    case "picture":
      if (v.default !== undefined) return "a picture setting takes no default";
      return { type: "picture", label };
    case "number": {
      const n: SettingSpec = { type: "number", label };
      for (const k of ["min", "max", "step"] as const) {
        if (v[k] === undefined) continue;
        if (!isNumber(v[k])) return `${k} must be a number`;
        n[k] = v[k];
      }
      if (n.min !== undefined && n.max !== undefined && n.min > n.max) return "min must be no more than max";
      if (n.step !== undefined && n.step <= 0) return "step must be more than 0";
      spec = n;
      break;
    }
    case "choice": {
      const o = v.options;
      if (!Array.isArray(o) || o.length === 0 || !o.every((x) => typeof x === "string") || new Set(o).size !== o.length) return "options must be a list of different strings";
      spec = { type: "choice", label, options: [...o] };
      break;
    }
    default: return "type must be text, number, colour, toggle, choice or picture";
  }
  if (v.default === undefined) return spec;
  const bad = settingProblem(spec, v.default);
  return bad ? `its default ${bad}` : { ...spec, default: v.default } as SettingSpec;
}

/**
 * What an Applet says of itself, checked and copied (nothing else of the definition is kept), or a sentence saying what is
 * wrong. `description` may be left out (empty), and `settings` (none).
 */
export function checkDefinition(v: unknown): Omit<AppletInfo, "applet" | "builtin" | "example"> | string {
  if (!isObj(v)) return "the definition is not an object";
  if (typeof v.name !== "string" || v.name.trim() === "") return "name must be a non-empty string";
  const description = v.description ?? "";
  if (typeof description !== "string") return "description must be a string";
  const places = checkPlaces(v.places);
  if (typeof places === "string") return places;
  const given = v.settings ?? {};
  if (!isObj(given)) return "settings must be an object of settings";
  const settings: Record<string, SettingSpec> = {};
  for (const [key, s] of Object.entries(given)) {
    const spec = checkSettingSpec(s);
    if (typeof spec === "string") return `setting ${key}: ${spec}`;
    settings[key] = spec;
  }
  return { name: v.name.trim(), description, places, settings };
}
