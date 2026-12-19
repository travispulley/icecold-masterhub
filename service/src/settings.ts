// The settings: what a person chose for the Service itself, outside every state (no undo step, no Preset). So far only when
// the MasterHubs go dark. Pure: the values, their defaults, and the one check both a Client's write and settings.json pass.

/** When the MasterHubs go dark: with the computer's displays, after `minutes` with no Control touched, or never. */
export type DarkWhen = "display" | "idle" | "never";
/** What the first touch in the dark does: wake only, or wake and act. */
export type FirstTouch = "wake" | "act";

export interface DarkSettings {
  when: DarkWhen;
  minutes: number; // 1 to 240, whole
  firstTouch: FirstTouch;
}

export interface Settings { dark: DarkSettings }

/** What a `settings` write carries: any of the three, and at least one. */
export interface SettingsPatch { dark: Partial<DarkSettings> }

export const DARK_WHEN: readonly DarkWhen[] = ["display", "idle", "never"];
export const FIRST_TOUCH: readonly FirstTouch[] = ["wake", "act"];
export const DARK_MINUTES_MIN = 1, DARK_MINUTES_MAX = 240;

/** Nothing changes for a person who has not asked: never dark. */
export const DEFAULT_SETTINGS: Settings = { dark: { when: "never", minutes: 10, firstTouch: "wake" } };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The settings of `dark` that are given, each checked; or the sentence saying which rule one breaks. */
export function darkPatch(dark: Record<string, unknown>): Partial<DarkSettings> | string {
  const out: Partial<DarkSettings> = {};
  if (dark.when !== undefined) {
    if (!(DARK_WHEN as readonly unknown[]).includes(dark.when)) return "dark.when is display, idle or never";
    out.when = dark.when as DarkWhen;
  }
  if (dark.minutes !== undefined) {
    const m = dark.minutes;
    if (typeof m !== "number" || !Number.isInteger(m) || m < DARK_MINUTES_MIN || m > DARK_MINUTES_MAX) return `dark.minutes must be a whole number ${DARK_MINUTES_MIN} to ${DARK_MINUTES_MAX}`;
    out.minutes = m;
  }
  if (dark.firstTouch !== undefined) {
    if (!(FIRST_TOUCH as readonly unknown[]).includes(dark.firstTouch)) return "dark.firstTouch is wake or act";
    out.firstTouch = dark.firstTouch as FirstTouch;
  }
  return out;
}

/** A `settings` write's fields, checked: what it sets, or the sentence refusing it. It sets at least one setting. */
export function settingsPatch(o: Record<string, unknown>): SettingsPatch | string {
  const nothing = "nothing to set: give dark with when, minutes or firstTouch";
  if (!isObject(o.dark)) return nothing;
  const dark = darkPatch(o.dark);
  if (typeof dark === "string") return dark;
  return Object.keys(dark).length === 0 ? nothing : { dark };
}

/** The settings with a patch laid over them. */
export function withPatch(s: Settings, p: SettingsPatch): Settings {
  return { dark: { ...s.dark, ...p.dark } };
}
