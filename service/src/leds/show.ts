// What each LED shows. Two layers for every LED: what the holder of the LED's own Place plays on it, over what the holder of
// its Light's Place plays on it. The top one that is set is what shows; with neither, the LED is simply its Light (the
// hand-set Light, or what an Applet set for the whole Light: the Shown layer's business). What is held is kept whatever the
// Module runs and whether or not it is there, so an arrangement is the same on either firmware.
//
// A Module that lights each LED (the open firmware) is handed the top of every LED through the link (link.ts), which makes
// the reports. One that lights whole Lights (the vendor firmware) is sent nothing new: a Light with an LED set alone shows
// one steady colour instead of its Effect (see steady), through the Shown layer, at the vendor firmware's own pace.
//
// Dark is laid over it here as it is in the Shown layer: every LED of a Module that lights each LED goes back to its Light,
// which the Shown layer has turned off, and nothing held changes.
import type { LedMessage, LedShow, LightKind } from "../messages";
import { kindOf, kindOfName, isLightKind, type ModuleName } from "../modules";
import { byPlace, isLed, ledPlace, parsePlace, type PlaceName } from "../places";
import { isOpenFirmware } from "../protocol/reports";
import { LEDS } from "./layout";
import type { LedLink, LedSource } from "./link";
import { brightest, shared, SLOTS, timelineKey, type Timeline } from "./timeline";

export interface Leds {
  /**
   * What a Placement plays on an LED. `layer`: "led" when it holds the LED's own Place, "light" when it holds the Light's.
   * `show` null takes away what that Placement set in that layer. `start`: on the shared clock. Returns the sentence
   * refusing it (then nothing changed), else undefined.
   */
  play(placement: string, place: PlaceName, layer: "led" | "light", show: { timeline: Timeline; phase: number; start: number } | null): string | undefined;
  /** Takes away everything that Placement set, in both layers. */
  clear(placement: string): void;
  /** A Module's firmware was read at a join. */
  firmware(module: ModuleName, version: string): void;
  /** Whether that Module lights each LED. False before its firmware was ever read. */
  each(module: ModuleName): boolean;
  /** A Module joined: its bus time and everything it is to show are sent (through the link). */
  restore(module: ModuleName, group: string): void;
  /**
   * The group of a Module is now this one (its Base, not known when it joined, has become known): where it is joined and
   * lights each LED, and was in another, it is attached again in this one, so its bus time is compared with that group's and
   * everything is sent again.
   */
  regroup(module: ModuleName, group: string): void;
  left(module: ModuleName): void;
  lost(module: ModuleName): void;
  drop(module: ModuleName): void;
  setDark(dark: boolean): void;
  /** The steady colour a Light of a Module that lights whole Lights shows in place of its Effect; undefined when no LED of it is set alone, and always on a Module that lights each LED. */
  steady(module: ModuleName, light: number): string | undefined;
  /** Every LED that is not simply its Light, in Place order. */
  shows(): { place: PlaceName; show: LedShow }[];
  stop(): Promise<void>;
}

/** What one Placement plays on one LED, in one layer. The Timeline is as it is sent: through the share. */
interface Played { placement: string; timeline: Timeline; key: string; phase: number; start: number }
/** One LED: what its own holder plays, and what its Light's holder plays underneath. */
interface Led { led?: Played; light?: Played }

const top = (l: Led): Played | undefined => l.led ?? l.light;
const sameShow = (a: Played | undefined, b: Played | undefined) =>
  a === b || (!!a && !!b && a.placement === b.placement && a.key === b.key && a.phase === b.phase && a.start === b.start);
const told = (p: Played): LedShow => ({ timeline: structuredClone(p.timeline), phase: p.phase, start: p.start, placement: p.placement });

export function createLeds(d: { link: LedLink; log: (line: string) => void; tell: (m: LedMessage) => void; steadyChanged: (module: ModuleName, light: number) => void }): Leds {
  const { link } = d;
  /** Every Module anything was ever played on, or that joined: its LEDs by their number among the Module's LEDs. */
  const held = new Map<ModuleName, Led[]>();
  const versions = new Map<ModuleName, string>();
  /** The Modules that are joined now, and the group each joined in. */
  const joined = new Map<ModuleName, string>();
  let dark = false, stopped = false;

  const shape = (module: ModuleName) => LEDS[kindOfName(module) as LightKind];
  const ledsOf = (module: ModuleName): Led[] => {
    let leds = held.get(module);
    if (!leds) held.set(module, (leds = Array.from({ length: shape(module).count }, () => ({}))));
    return leds;
  };
  const each = (module: ModuleName) => isOpenFirmware(versions.get(module));
  /** Whether the link holds that Module now: joined, and lighting each LED. */
  const linked = (module: ModuleName) => joined.has(module) && each(module);

  /** What that Module is wanted to show: the top of every LED; all on their Lights while it is dark. */
  const wanted = (module: ModuleName): (LedSource | null)[] =>
    ledsOf(module).map((l) => { const p = dark ? undefined : top(l); return p ? { timeline: p.timeline, start: p.start, phase: p.phase } : null; });
  const want = (module: ModuleName) => { if (!stopped && linked(module)) link.want(module, wanted(module)); };

  /** The steady colour of a Light, whatever the Module runs: that of its lowest-numbered LED whose top is set. */
  function steadyOf(module: ModuleName, light: number): string | undefined {
    const leds = held.get(module);
    if (!leds) return undefined;
    const { perLight } = shape(module);
    for (let i = light * perLight; i < (light + 1) * perLight; i++) { const p = leds[i] && top(leds[i]); if (p) return brightest(p.timeline); }
    return undefined;
  }
  const steady = (module: ModuleName, light: number) => (each(module) ? undefined : steadyOf(module, light));
  const lightsOf = (module: ModuleName) => Array.from({ length: shape(module).count / shape(module).perLight }, (_, i) => i);

  /**
   * Makes a change to what is held for one Module, then says what came of it: each LED whose top changed is told to every
   * Client; the Module is wanted its new list, when it lights each LED; and the Shown layer is told of each Light whose
   * steady colour changed, when it lights whole Lights.
   */
  function change(module: ModuleName, make: (leds: Led[]) => void): void {
    const leds = ledsOf(module);
    const before = leds.map(top), was = lightsOf(module).map((light) => steady(module, light));
    make(leds);
    let changed = false;
    leds.forEach((l, i) => {
      const now = top(l);
      if (sameShow(before[i], now)) return;
      changed = true;
      const { perLight } = shape(module);
      d.tell({ type: "led", place: ledPlace(module, Math.floor(i / perLight), i % perLight), show: now ? told(now) : null });
    });
    if (!changed) return;
    want(module);
    was.forEach((colour, light) => { if (steady(module, light) !== colour) d.steadyChanged(module, light); });
  }

  /** How many distinct Timelines are held for that Module, in both layers together, with `one` put in place of `instead`. */
  function timelines(leds: Led[], one: Played, instead: Played | undefined): number {
    const keys = new Set<string>([one.key]);
    for (const l of leds) for (const p of [l.led, l.light]) if (p && p !== instead) keys.add(p.key);
    return keys.size;
  }

  return {
    play(placement, place, layer, show) {
      const p = parsePlace(place);
      if (!p || !isLed(p)) return `${place} is not an LED`;
      const leds = ledsOf(p.module), now = leds[p.index][layer];
      if (show === null) {
        if (now?.placement === placement) change(p.module, (all) => { delete all[p.index][layer]; });
        return undefined;
      }
      const timeline = shared(show.timeline);
      const played: Played = { placement, timeline, key: timelineKey(timeline), phase: show.phase, start: show.start };
      if (timelines(leds, played, now) > SLOTS) return `${p.module} can hold ${SLOTS} Timelines, and this would be the ${SLOTS + 1}th: the LED keeps what it showed`;
      change(p.module, (all) => { all[p.index][layer] = played; });
      return undefined;
    },

    clear(placement) {
      for (const module of [...held.keys()]) {
        if (!held.get(module)!.some((l) => l.led?.placement === placement || l.light?.placement === placement)) continue;
        change(module, (leds) => {
          for (const l of leds) {
            if (l.led?.placement === placement) delete l.led;
            if (l.light?.placement === placement) delete l.light;
          }
        });
      }
    },

    firmware(module, version) {
      const was = each(module);
      // What each Light showed in place of its Effect before, to tell the Shown layer of each that changes with the firmware.
      const before = held.has(module) ? lightsOf(module).map((light) => steady(module, light)) : [];
      versions.set(module, version);
      if (each(module) === was) return;
      // It came back on the other firmware. On the vendor's now: the link lets it go, and its Lights go steady. On the open
      // one now: its Lights go back to what they were; its LEDs are sent when the join restores it.
      if (was && joined.has(module)) link.detach(module);
      before.forEach((colour, light) => { if (steady(module, light) !== colour) d.steadyChanged(module, light); });
    },

    each,

    restore(module, group) {
      if (stopped || !kindOf(module) || !isLightKind(kindOfName(module))) return;
      joined.set(module, group);
      if (!each(module)) return;
      link.attach(module, group);
      link.want(module, wanted(module));
    },

    regroup(module, group) {
      if (stopped || !joined.has(module) || joined.get(module) === group) return;
      joined.set(module, group);
      if (!each(module)) return;
      link.attach(module, group);
      link.want(module, wanted(module));
    },

    left(module) {
      const was = linked(module);
      joined.delete(module);
      if (was) link.detach(module);
    },

    lost(module) { if (linked(module)) link.lost(module); },

    drop(module) {
      const was = linked(module);
      joined.delete(module);
      if (was) link.detach(module);
      held.delete(module);
      versions.delete(module);
    },

    setDark(on) {
      if (stopped || on === dark) return;
      dark = on;
      for (const module of joined.keys()) want(module);
    },

    steady,

    shows() {
      const out: { place: PlaceName; show: LedShow }[] = [];
      for (const [module, leds] of held) {
        const { perLight } = shape(module);
        leds.forEach((l, i) => { const p = top(l); if (p) out.push({ place: ledPlace(module, Math.floor(i / perLight), i % perLight), show: told(p) }); });
      }
      return out.sort((a, b) => byPlace(a.place, b.place));
    },

    stop() {
      stopped = true;
      return link.stop();
    },
  };
}
