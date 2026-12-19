// The Settings panel's sums and words, and the mark the page shows while the MasterHub is dark. Pure, so it is tested without
// a browser. The settings are the Service's: the page shows what it was last told and sends a `settings` write for each change.
import type { DisplayState, SettingsWrite } from "../src/messages";
import { DARK_MINUTES_MAX, DARK_MINUTES_MIN, type DarkSettings, type DarkWhen, type FirstTouch } from "../src/settings";

/** The choices of "Go dark", in the order the panel lists them. */
export const WHEN_CHOICES: readonly [DarkWhen, string][] = [
  ["never", "Never"],
  ["idle", "When no Control is touched for a while"],
  ["display", "When the computer's displays are off"],
];

/** The choices of "The first touch in the dark". */
export const FIRST_TOUCH_CHOICES: readonly [FirstTouch, string][] = [
  ["wake", "Only wakes it"],
  ["act", "Wakes it and acts"],
];

const minutes = (n: number) => `${n} minute${n === 1 ? "" : "s"}`;

/** Whether the minutes are what makes it dark: when idle, and with the displays only while their state cannot be read. */
export function minutesApply(dark: DarkSettings, display: DisplayState | null): boolean {
  return dark.when === "idle" || (dark.when === "display" && display === "unknown");
}

/** The line under the settings: what will happen with them as they are. */
export function darkNote(dark: DarkSettings, display: DisplayState | null): string {
  if (dark.when === "never") return "The MasterHub stays on. Dark now makes it dark until a Control is touched or it is woken here.";
  if (dark.when === "idle") return `Dark after ${minutes(dark.minutes)} in which no Control is touched and nothing is changed from a page like this one.`;
  if (display === "unknown") return `The displays' power state cannot be read on this computer, or no display is connected, so it goes dark after ${minutes(dark.minutes)} with no Control touched, as when idle.`;
  return "Dark while the computer's displays are off. A touch wakes it even then, and it goes dark again after one minute untouched. A locked computer with its display on leaves it on.";
}

/** The write for minutes as typed, or why they are not sent. */
export function minutesWrite(text: string): SettingsWrite | string {
  const t = text.trim(), n = Number(t);
  if (!/^\d+$/.test(t) || n < DARK_MINUTES_MIN || n > DARK_MINUTES_MAX) return `Minutes are a whole number from ${DARK_MINUTES_MIN} to ${DARK_MINUTES_MAX}`;
  return { type: "settings", dark: { minutes: n } };
}

/** What the panel's button says: it makes the MasterHub dark, or wakes it. */
export const darkNowLabel = (dark: boolean): string => (dark ? "Wake" : "Dark now");

/** The mark across the page while it is dark, for so many MasterHubs. */
export const DARK_BAR = (hubs: number): string => (hubs > 1
  ? "The MasterHubs are dark: their Screens are black and their Lights are off. The page shows, dimmed, what they would show. Touch any Control to wake them."
  : "The MasterHub is dark: its Screens are black and its Lights are off. The page shows, dimmed, what it would show. Touch any Control to wake it.");

/** Where the page keeps whether the Settings panel is open. */
export const SETTINGS_PANEL_KEY = "masterhub.bench.settings";

/** Whether the panel is open, from what localStorage holds under SETTINGS_PANEL_KEY: open only for "open". */
export function settingsOpen(stored: string | null): boolean {
  return stored === "open";
}
