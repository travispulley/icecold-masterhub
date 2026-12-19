// Arranging Applets onto Places in the Bench, pure so it is tested without a browser: a pick (the Places a person chooses for
// a new Placement), the Placement inspector's form and its colour edits, who else lists a Placement's Places, a pin or unpin
// seen from another Client, and settings sent but not yet answered.
import type { AppletInfo, SettingSpec } from "../src/applets/definitions";
import type { SettingValue } from "../src/arrangement";
import type { PlacementInfo } from "../src/messages";
import type { ModuleName } from "../src/modules";
import { byPlace, fits, isLed, lightPlaceOf, parsePlace, type PlaceName } from "../src/places";
import type { Mirror } from "./mirror";
import type { PickerEdits } from "./picker";
import { placesText } from "./words";

/** A new Placement being made: the Applet chosen, and the Places picked for it so far, in Place order. */
export interface Picking { applet: AppletInfo; picked: PlaceName[] }

/**
 * Whether the pick can have `place`: no Placement in force lists it (a `blocked` one included, as the Service counts it, for a
 * Pinned Placement and any other), the Applet takes its kind, and with it the pick has no more of that kind than the Applet's
 * most. A Place already picked can always be had, so it can be let go. The Keys' shape is left to `problem`.
 *
 * An LED is a Place of its own, never its Light's Control: it can be had when the Applet takes LEDs, on any Modules, and under
 * a Placement that holds its Light (the smaller claim wins). But an LED of a Light whose holder is Pinned is had only by a pick
 * that is itself to be Pinned (`pinned`: the pick bar's box), since the Service blocks any other there. `pinned` changes
 * nothing for any other kind of Place.
 *
 * With more than one Module of a kind, a pick never gets as far as what the Service refuses: once a Key is picked, only Keys
 * of the same Key module can be had (a Placement's Keys are all on one Key module), and a pick has one Dial and one Base at
 * most. Faders, Knobs and rollers can be had on any Module.
 */
export function canTake(m: Mirror, p: Picking, place: PlaceName, pinned = false): boolean {
  if (p.picked.includes(place)) return true;
  if (m.placements.some((x) => x.places.includes(place))) return false;
  const at = parsePlace(place), kind = at?.kind;
  const spec = p.applet.places;
  const picked = p.picked.map((x) => parsePlace(x)).filter((x) => x?.kind === kind);
  if (at && isLed(at)) {
    if (!spec.leds) return false;
    if (!pinned && m.placements.some((x) => x.pinned && x.places.includes(at.lightPlace))) return false;
    return picked.length < spec.leds.max;
  }
  if (kind === "dial" || kind === "base") return (spec[kind] === true || spec[kind] === "optional") && picked.length === 0;
  const count = kind === "key" ? spec.keys : kind === "fader" ? spec.faders : kind === "knob" ? spec.knobs : kind === "roller" ? spec.rollers : undefined;
  if (!count) return false;
  if (kind === "key" && picked.some((x) => x!.module !== at!.module)) return false;
  return picked.length < count.max;
}

/** The Key module the pick's Keys are on; undefined while it has no Key. */
export function keyModuleOf(p: Picking): ModuleName | undefined {
  return p.picked.map((x) => parsePlace(x)).find((x) => x?.kind === "key")?.module;
}

/** The pick with `place` added, or taken away when it is picked already. The Places stay in Place order. */
export function toggle(p: Picking, place: PlaceName): Picking {
  const picked = p.picked.includes(place) ? p.picked.filter((x) => x !== place) : [...p.picked, place];
  return { applet: p.applet, picked: picked.sort(byPlace) };
}

/** The picked LEDs that lie on a Light whose holder is Pinned, in Place order: an unpinned pick cannot have them (see canTake). */
function onPinnedLights(m: Mirror, p: Picking): PlaceName[] {
  return p.picked.filter((place) => {
    const at = parsePlace(place);
    return at !== undefined && isLed(at) && m.placements.some((x) => x.pinned && x.places.includes(at.lightPlace));
  });
}

/**
 * Why the pick cannot be placed; undefined when it can. With the Mirror given, first what the Pinned box made wrong: LEDs of
 * a Pinned Light, picked while the box was ticked, cannot be had once it is not (`pinned`: the box), and the Service would
 * refuse the pick. They stay picked, named here, so that a person ticks the box again or clicks each to let it go. Then, and
 * with no Mirror only, why the picked Places do not fit the Applet, as the Service would say it.
 */
export function problem(p: Picking, m?: Mirror, pinned = false): string | undefined {
  const out = m && !pinned ? onPinnedLights(m, p) : [];
  if (out.length > 0) {
    const one = out.length === 1, lights = new Set(out.map((place) => lightPlaceOf(place))).size;
    return `${placesText(out)} ${one ? "lies" : "lie"} on ${lights === 1 ? "a Pinned Light" : "Pinned Lights"}: tick Pinned, or click ${one ? "it to let it go" : "them to let them go"}.`;
  }
  return fits(p.applet.places, p.picked);
}

/** One input of the Placement inspector's form: the setting, and the Placement's value for it (undefined: its default is used). */
export interface FormField { key: string; spec: SettingSpec; value: SettingValue | undefined }

/** One field per setting of the Applet, in the order the Applet lists them. */
export function formFields(info: AppletInfo, values: Record<string, SettingValue>): FormField[] {
  return Object.entries(info.settings).map(([key, spec]) => ({ key, spec, value: Object.hasOwn(values, key) ? values[key] : undefined }));
}

/** The settings with `key` set to `value`; with `value` undefined, without `key`, so the Applet's default is used. A `settings` write replaces them all. */
export function withSetting(values: Record<string, SettingValue>, key: string, value: SettingValue | undefined): Record<string, SettingValue> {
  const { [key]: _was, ...rest } = values;
  return value === undefined ? rest : { ...rest, [key]: value };
}

/**
 * What a `colour` setting makes of its picker's edits: one colour per edit, given to `settle` when the edit ends, and nothing
 * while it goes on, since every settings write restarts the Placement. An edit ends at a commit (the end of a drag, a swatch,
 * a hex typed in), at end() (the drag taken away, the disc left), or `quietMs` (400) after the last arrow-key step, so a run of
 * key presses is one write. `ended` is called each time an edit ends; end() with no edit under way does nothing.
 */
export function settingEdits(
  settle: (colour: string) => void,
  o: { quietMs?: number; later?: (fn: () => void, ms: number) => () => void; ended?: () => void } = {},
): PickerEdits {
  const quietMs = o.quietMs ?? 400;
  const later = o.later ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); });
  let held: string | undefined; // the newest colour of the edit under way
  let cancelQuiet: (() => void) | undefined; // the timer that ends a run of key presses
  const stopQuiet = () => {
    cancelQuiet?.();
    cancelQuiet = undefined;
  };
  const finish = (colour: string) => {
    stopQuiet();
    held = undefined;
    settle(colour);
    o.ended?.();
  };
  const end = () => { if (held !== undefined) finish(held); };
  return {
    input(colour) {
      stopQuiet(); // a drag ends with commit() or end(), not with quiet
      held = colour;
    },
    step(colour) {
      held = colour;
      stopQuiet();
      cancelQuiet = later(end, quietMs);
    },
    commit: finish,
    end,
  };
}

/**
 * The other Placements that list one of `p`'s Places, in the Mirror's order. For a Pin, the `blocked` ones under it: while any
 * is there the Service refuses to unpin it. For a blocked one, the Pin in its way.
 */
export function sharing(m: Mirror, p: PlacementInfo): PlacementInfo[] {
  return m.placements.filter((x) => x.placement !== p.placement && x.places.some((place) => p.places.includes(place)));
}

/** The same settings, in any key order. */
function sameSettings(a: Record<string, SettingValue>, b: Record<string, SettingValue>): boolean {
  const sorted = (s: Record<string, SettingValue>) => JSON.stringify(Object.keys(s).sort().map((k) => [k, s[k]]));
  return sorted(a) === sorted(b);
}

/**
 * Whether `next` is `gone` moved by a pin or an unpin: a new `placement` with the same Applet, Places and settings and the
 * other pin. The Service tells every Client of a pin or unpin in one batch, the `removed` of the old id first and then the
 * Placement under its new one; no other write makes such a pair (Preset loads, undo and redo never touch a Pinned Placement,
 * and a `place` onto held Places is refused). So a Client that did not send the pin can still follow the Placement.
 */
export function movedByPin(gone: PlacementInfo, next: PlacementInfo): boolean {
  const places = (p: PlacementInfo) => JSON.stringify([...p.places].sort());
  return next.placement !== gone.placement && next.pinned !== gone.pinned && next.applet === gone.applet
    && places(next) === places(gone) && sameSettings(next.settings, gone.settings);
}

/**
 * Settings writes this page sent and the Service has not yet answered, by Placement: their `id`s, oldest first, and the
 * settings the newest one sent. A `settings` write replaces them all, so a second write sent before the first is echoed is
 * built on what the first sent, not on the Mirror, or it would undo the first's change.
 */
export type Unanswered = Record<string, { ids: string[]; settings: Record<string, SettingValue> }>;

/** The settings to send for `p` with `key` set to `value` (undefined: left out): built on what this page last sent for it while that is unanswered, else on the Mirror's. */
export function nextSettings(un: Unanswered, p: PlacementInfo, key: string, value: SettingValue | undefined): Record<string, SettingValue> {
  return withSetting(Object.hasOwn(un, p.placement) ? un[p.placement].settings : p.settings, key, value);
}

/** After a settings write with `id` was sent for `placement`: it is the newest unanswered one. */
export function settingsSent(un: Unanswered, placement: string, id: string, settings: Record<string, SettingValue>): Unanswered {
  const ids = Object.hasOwn(un, placement) ? un[placement].ids : [];
  return { ...un, [placement]: { ids: [...ids, id], settings } };
}

/**
 * After the answer to the write with `id`. An echo ends only that write: once the newest is echoed the Mirror holds what was
 * sent, and is the base again. A refusal ends them all, since a later write carried the refused change too: the Mirror is the
 * base again. An answer to any other write changes nothing.
 */
export function settingsAnswered(un: Unanswered, id: string, refused: boolean): Unanswered {
  const placement = Object.keys(un).find((k) => un[k].ids.includes(id));
  if (placement === undefined) return un;
  const { [placement]: was, ...rest } = un;
  const ids = was.ids.filter((x) => x !== id);
  return refused || ids.length === 0 ? rest : { ...rest, [placement]: { ids, settings: was.settings } };
}

/** The heading of the examples in the Applets panel, and the line under it. */
export const EXAMPLES_HEADING = "Examples";
export const EXAMPLES_HINT = "Worked examples. Copy one into your own Applets folder to change it.";

/**
 * The Applets panel's list in its parts, each in the order the Service lists it: the built-ins and the person's own together,
 * with no heading, as before; then the examples under their own heading. A part with no Applet is left out.
 */
export function appletSections(applets: AppletInfo[]): { heading?: { title: string; hint: string }; applets: AppletInfo[] }[] {
  const ours = applets.filter((a) => !a.example), examples = applets.filter((a) => a.example);
  return [
    ...(ours.length > 0 ? [{ applets: ours }] : []),
    ...(examples.length > 0 ? [{ heading: { title: EXAMPLES_HEADING, hint: EXAMPLES_HINT }, applets: examples }] : []),
  ];
}
