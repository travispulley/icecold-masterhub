// Dark when idle: when the MasterHubs go dark and when they wake. It decides only that; what dark is, and what is sent for
// it, is the Shown layer's (shown.ts), through `apply`. Dark is part of no state: never saved, no undo step, not kept over a
// restart.
//
// - `display`: dark while the computer's displays are off, awake when one is on. Their state is read every displayReadMs
//   while this is the setting (displays.ts), and acted on when it changes. A touch wakes even while they are off; it then goes
//   dark again after one minute untouched if they still are. When their state cannot be read it behaves as `idle`.
// - `idle`: dark once no Control has been touched, and no Client has written, for `minutes`.
// - `never`: only when a Client asks.
// - Any Control wakes at once, in every mode. With `firstTouch: "wake"` the Control events of the touch that woke are told
//   to no one: a press until its release, a turn's Clicks and a Fader's moves until touchQuietMs pass without one. The
//   waking touch is the whole hand: every Control first touched while one of that touch is still down or turning is of it
//   too, each until it ends. A Control first touched once all of it has ended is told.
// - A Client's write wakes MasterHubs that went dark by themselves. Dark a Client asked for is held against that: only a
//   Control, a Client's `dark: false` or the displays coming on wakes it.
// - A resting Fader wobbles by 1 (protocol.md), so a Fader is touched only when it has moved 2 or more from where it stood
//   at the end of its last touch: else a wobbling Fader would keep every MasterHub awake, and wake it in the night. Where it
//   stands is first known from where it was found when its Module joined (`joined`), which is no touch; a Fader nothing is
//   known of says where it stands with its first report, which is none either.
import type { Timings } from "./constants";
import type { ControlEvent, DisplayState } from "./messages";
import type { DarkSettings } from "./settings";

/** The least a Fader moves, from where it stood at its last touch, to count as touched. */
export const FADER_TOUCH = 2;

export interface Dark {
  /** Whether the MasterHubs are dark now. */
  dark(): boolean;
  /**
   * A Client's `dark` write: dark now, or awake now. Dark asked for this way is held: no Client's write wakes it, only a
   * Control, a Client's `dark: false`, or the displays coming on.
   */
  ask(dark: boolean): void;
  /** The displays' state, read now. */
  display(): DisplayState;
  /**
   * A Control event from a Module, before anyone is told of it. It is a touch (but see FADER_TOUCH), which wakes. Returns
   * whether it is told to Clients and Applets: false for the events of a first touch that only wakes.
   */
  control(e: ControlEvent): boolean;
  /**
   * A Control the Service lets go itself, because its Module left with it down: no touch, and nothing wakes. Returns whether
   * that release is told: false when its press was swallowed, so no one hears a release of a press they were never told of.
   * It is no longer of the waking touch either way.
   */
  letGo(e: ControlEvent): boolean;
  /** A Client wrote something: a touch, which wakes MasterHubs that went dark by themselves. */
  written(): void;
  /**
   * A Fader module joined, with its Faders found there: that is where each stands, and no touch. What was known of them
   * before it left is forgotten.
   */
  joined(module: string, faders: readonly number[]): void;
  /** The settings changed: they are these from now on. The minutes count from the last touch. */
  set(settings: DarkSettings): void;
  /** The Service is stopping: nothing more is timed, and nothing more goes dark or wakes. */
  stop(): void;
}

export interface DarkDeps {
  settings: DarkSettings;
  timings: Timings;
  log: (line: string) => void;
  /** Reads the displays' state now (displays.ts, over the Service's folder). */
  displays: () => DisplayState;
  /** Makes every MasterHub dark, or wakes them all, and tells every Client. Called only when it changes. */
  apply: (dark: boolean) => void;
}

/** One Control's press, or its turn or move, as the thing a touch is of. */
function touchOf(e: ControlEvent): string {
  const index = "index" in e ? e.index : "";
  return `${e.module} ${e.type} ${index} ${"down" in e ? "press" : "turn"}`;
}

export function createDark(d: DarkDeps): Dark {
  const { timings, log, apply } = d;
  let settings = { ...d.settings };
  let dark = false;
  let held = false; // dark because a Client asked: a Client's write does not wake it
  let stopped = false;
  let touchedAt = performance.now(); // when a Control was last touched or a Client last wrote
  let timer: ReturnType<typeof setTimeout> | undefined; // set to go dark when the minutes have passed untouched
  // The waking touch, told to no one (firstTouch "wake"): each Control of it, a press until its release, a turn or a Fader's
  // moves until touchQuietMs pass without one, by the timer kept here. It goes on while any is left here.
  const swallowed = new Map<string, ReturnType<typeof setTimeout> | undefined>();
  // Where each Fader stood at the end of its last touch, or was found, and when it was last touched.
  const faderAt = new Map<string, number>(), faderTouchedAt = new Map<string, number>();
  // The displays' state as last read while they are followed (`when` is `display`); undefined while they are not.
  let seen: DisplayState | undefined;
  let reading: ReturnType<typeof setInterval> | undefined;

  const minutes = (n: number) => `${n} minute${n === 1 ? "" : "s"}`;

  /** Sets the timer by which the MasterHubs go dark, from the last touch; none while dark, or when nothing is to make them. */
  function arm(): void {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || dark || settings.when === "never") return;
    // Following the displays: none while one is on; one minute after a touch that woke it while they are still off; and as
    // idle while their state cannot be read.
    if (settings.when === "display" && seen === "on") return;
    const still = settings.when === "display" && seen === "off";
    const n = still ? 1 : settings.minutes;
    const wait = touchedAt + n * timings.minuteMs - performance.now();
    timer = setTimeout(() => goDark(`${still ? "the displays are still off, and " : ""}no Control touched for ${minutes(n)}`, false), Math.max(0, wait));
  }

  /** Reads the displays and acts on a change: off, and it is dark at once; on, and it is awake; unknown, and it is as idle. */
  function look(): void {
    if (stopped) return;
    const now = d.displays(), first = seen === undefined;
    if (now === seen) return;
    seen = now;
    if (now === "off") goDark("the displays are off", false);
    // Displays found on at the first look have not come on: dark a Client asked for is held against that, as against a write.
    else if (now === "on") { if (dark && !(first && held)) wake("the displays are on"); else arm(); }
    else {
      log(`dark: the displays' power state cannot be read (there is no folder to read it from, or no display is connected): dark after ${minutes(settings.minutes)} with no Control touched, as idle is`);
      arm();
    }
  }

  /** Follows the displays while that is the setting, from a first look now; else stops looking. */
  function follow(): void {
    clearInterval(reading);
    reading = undefined;
    seen = undefined;
    if (stopped || settings.when !== "display") return;
    reading = setInterval(look, timings.displayReadMs);
    look();
  }

  function goDark(why: string, asked: boolean): void {
    if (stopped) return;
    held ||= asked;
    if (dark) return;
    dark = true;
    held = asked;
    clearTimeout(timer);
    timer = undefined;
    log(`dark: the MasterHubs go dark (${why})`);
    apply(true);
  }

  function wake(why: string): void {
    if (stopped || !dark) return;
    dark = false;
    held = false;
    log(`dark: awake again (${why})`);
    apply(false);
    arm();
  }

  /** A touch, now: the minutes count from here. */
  function touched(): void {
    touchedAt = performance.now();
    if (!dark) arm();
  }

  /**
   * Whether that event is a touch: every one is, but a Fader's move of less than FADER_TOUCH from where it stood at the end
   * of its last touch, and the first report of a Fader nothing is known of. A move of less that comes within touchQuietMs of
   * the Fader's last touch is the end of that touch, so the Fader stands there: a move that ends on a step of 1 leaves it
   * where it came to rest, and its wobble there is none.
   */
  function isTouch(e: ControlEvent): boolean {
    if (e.type !== "fader") return true;
    const key = `${e.module} ${e.index}`, was = faderAt.get(key), now = performance.now();
    if (was === undefined) { faderAt.set(key, e.at); return false; }
    if (Math.abs(e.at - was) < FADER_TOUCH) {
      if (now - (faderTouchedAt.get(key) ?? -Infinity) < timings.touchQuietMs) faderAt.set(key, e.at);
      return false;
    }
    faderAt.set(key, e.at);
    faderTouchedAt.set(key, now);
    return true;
  }

  follow();
  arm();

  return {
    dark: () => dark,
    ask(on) {
      if (stopped) return;
      touchedAt = performance.now();
      if (on) goDark("a Client asked", true); else if (dark) wake("a Client asked"); else arm();
    },
    control(e) {
      if (stopped) return true;
      const touch = touchOf(e), press = "down" in e;
      // Asked of every event, those of a swallowed touch too: it keeps where each Fader stands.
      const real = isTouch(e);
      // A press of a Control whose swallowed press never ended (its Module left with it down) is a touch of its own.
      if (press && e.down && swallowed.has(touch)) swallowed.delete(touch);
      if (swallowed.has(touch)) {
        // More of the touch that woke it: a release ends a press; a Click or a move puts the end of its turn off again. A
        // Fader's wobble meanwhile is told to no one either, and puts nothing off.
        if (!real) return false;
        touched();
        if (dark) wake("a Control was touched"); // made dark again while this one was still down or turning
        clearTimeout(swallowed.get(touch));
        if (press) { if (!e.down) swallowed.delete(touch); } else swallowed.set(touch, setTimeout(() => swallowed.delete(touch), timings.touchQuietMs));
        return false;
      }
      if (!real) return true;
      const was = dark;
      touched();
      if (was) wake("a Control was touched");
      // A release is told, one that wakes too: its press was, before it went dark, and no Client is left with a Control down.
      if (settings.firstTouch !== "wake" || (press && !e.down)) return true;
      // The waking touch begins with the Control that woke it, and takes in every Control first touched while it goes on.
      if (!was && swallowed.size === 0) return true;
      swallowed.set(touch, press ? undefined : setTimeout(() => swallowed.delete(touch), timings.touchQuietMs));
      return false;
    },
    letGo(e) {
      const touch = touchOf(e);
      if (!swallowed.has(touch)) return true;
      clearTimeout(swallowed.get(touch));
      swallowed.delete(touch);
      return false;
    },
    written() {
      if (stopped) return;
      touched();
      if (dark && !held) wake("a Client's write");
    },
    display: () => d.displays(),
    joined(module, faders) {
      for (const key of [...faderAt.keys()]) if (key.startsWith(`${module} `)) { faderAt.delete(key); faderTouchedAt.delete(key); }
      faders.forEach((at, index) => faderAt.set(`${module} ${index}`, at));
    },
    set(next) {
      const followed = settings.when === "display";
      settings = { ...next };
      if (followed !== (settings.when === "display")) follow();
      arm();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearInterval(reading);
      for (const t of swallowed.values()) clearTimeout(t);
      swallowed.clear();
    },
  };
}
