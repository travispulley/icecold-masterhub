// Signal: runs a check, a small program of Travis's own in <configDir>/signals/, at the start and then every so often. While its
// last run exited 0, every Light the Placement holds shows the colour with the Effect, and its Key windows and the Dial Screen
// fill with the colour, softly pulsing; otherwise it shows nothing, and the hand-set look shows through. The unread-message
// indicator, and anything else a small script can test. The check is named, never given as a path, so no setting a Client sends
// can make the Service run a program that is not already a file in Travis's signals folder.
import { access, constants, stat } from "node:fs/promises";
import { join } from "node:path";
import { DIAL_SCREEN, defineApplet, draw, EFFECTS, KEY_PICTURE, type Effect } from "masterhub";
import type { Subprocess } from "bun";

/** A check's name: the name of a file in signals/, never a path. */
const NAME = /^[A-Za-z0-9._-]+$/;
/** The longest one run of the check may take, in seconds, however long `every` is. */
const LIMIT_S = 10;
/** The pulse: from LOW of the colour up to all of it and back down every PERIOD_MS, a sine on the shared clock, drawn FRAME_MS apart. */
const PERIOD_MS = 2000, LOW = 0.35, FRAME_MS = 100;

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Why there is nothing to run, before any run: no check named, a name that is not a file's in signals/, or no folder to look in. */
function refusal(check: string | undefined, configDir: string | undefined): string | undefined {
  if (check === undefined || check === "") return `no check is named: name an executable file in ${configDir === undefined ? "the signals folder" : join(configDir, "signals")}`;
  if (!NAME.test(check) || check === "." || check === "..") return `check ${JSON.stringify(check)} refused: a check is named by a file in signals/, in letters, digits, ".", "_" and "-" only`;
  if (configDir === undefined) return `check ${JSON.stringify(check)} cannot be found: the Service has no configuration folder`;
  return undefined;
}

/**
 * Kills a run that has not ended: `timeout`, the check and everything the check started, which share a process group. Not one
 * that has ended, whose number may already be another process's.
 */
function kill(child: Subprocess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try { process.kill(-child.pid, "SIGKILL"); } catch {
    try { child.kill("SIGKILL"); } catch { /* it has ended */ } // before the child has made its process group
  }
}

export default defineApplet({
  name: "Signal",
  description: "Runs a check of your own from the signals folder every so often. While it exits 0, its Lights take the colour and its Screens pulse in it.",
  places: { keys: { min: 0, max: 15, shape: "any" }, faders: { min: 0, max: 5 }, knobs: { min: 0, max: 3 }, dial: "optional", base: "optional" },
  settings: {
    check: { type: "text", label: "Check: the name of a file in signals/" },
    // At most a day: setTimeout takes a delay over 2^31 - 1 ms (about 24.8 days) as 1 ms, which would run the check back to back.
    every: { type: "number", label: "Every (seconds)", default: 30, min: 1, max: 86400 },
    colour: { type: "colour", label: "Colour", default: "#ffaa00" },
    effect: { type: "choice", label: "Effect", options: [...EFFECTS], default: "breathing" },
  },
  start(ctx) {
    const { check, every, colour } = ctx.settings;
    const effect = ctx.settings.effect as Effect; // one of the options: the Service drops a setting that is not
    const refused = refusal(check, ctx.configDir);
    if (refused) return ctx.log(refused);
    const name = JSON.stringify(check);
    const file = join(ctx.configDir!, "signals", check!);
    const limit = Math.min(every, LIMIT_S);
    const lights = [...ctx.faders, ...ctx.knobs, ...(ctx.base ? [ctx.base] : [])].map((p) => p.light);
    const rgb = [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));

    let on = false, stopped = false;
    let running: Subprocess | undefined; // the run in progress
    let wait: ReturnType<typeof setTimeout> | undefined; // until the next run
    let stopFrames: (() => void) | undefined;
    let said = ""; // what was last said of a run that could not count: said once, until a run counts again
    const say = (line: string) => { if (line !== said) ctx.log(line); said = line; };

    /**
     * One run of the check: true when it exited 0. `timeout` runs it with no arguments and no input, and kills it, with
     * everything it started, after `limit` seconds, even if this Worker is gone by then; such a run counts as not 0.
     */
    async function run(): Promise<boolean> {
      const s = await stat(file).catch(() => undefined);
      if (!s?.isFile() || !(await access(file, constants.X_OK).then(() => true, () => false))) {
        say(`check ${name}: there is no executable file ${file}`);
        return false;
      }
      if (stopped) return false;
      let child: Subprocess;
      try {
        child = Bun.spawn(["timeout", "-s", "KILL", String(limit), file], { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true });
      } catch (e) {
        say(`check ${name}: cannot run ${file}: ${describe(e)}`);
        return false;
      }
      running = child;
      await child.exited;
      running = undefined;
      if (stopped) return false;
      if (child.signalCode === "SIGKILL") { // timeout killed its process group, itself with it
        say(`check ${name} did not end within ${limit} s: killed`);
        return false;
      }
      said = "";
      return child.exitCode === 0;
    }

    /** On each frame tick, once every FRAME_MS of the shared clock: the colour at the pulse's brightness then. */
    let drawn = -1;
    function pulse(now: number): void {
      const step = Math.floor(now / FRAME_MS);
      if (step === drawn) return;
      drawn = step;
      const level = LOW + (1 - LOW) * (0.5 - 0.5 * Math.cos((2 * Math.PI * step * FRAME_MS) / PERIOD_MS));
      const hex = `#${rgb.map((c) => Math.round(c * level).toString(16).padStart(2, "0")).join("")}`;
      if (ctx.keys.length > 0) {
        const px = draw.solid(hex, KEY_PICTURE.width, KEY_PICTURE.height); // laid on the Key slot; it is opaque, so the rest of the Key window is black
        for (const key of ctx.keys) key.show(px);
      }
      ctx.dial?.show(draw.solid(hex, DIAL_SCREEN.width, DIAL_SCREEN.height));
    }

    /** What the last run said, shown: the Lights are set once, the Screens pulse on the frame ticks; or everything cleared. */
    function show(ok: boolean): void {
      if (ok === on) return;
      on = ok;
      if (on) {
        for (const light of lights) light.set({ colour, effect }); // the hand-set brightness stays
        if (ctx.keys.length > 0 || ctx.dial) stopFrames = ctx.frames(pulse);
        return;
      }
      stopFrames?.();
      stopFrames = undefined;
      drawn = -1;
      for (const light of lights) light.clear();
      for (const key of ctx.keys) key.clear();
      ctx.dial?.clear();
    }

    /** A run, what it says shown, and the next run `every` seconds after this one ends. */
    async function next(): Promise<void> {
      const ok = await run().catch((e) => { say(`check ${name}: ${describe(e)}`); return false; });
      if (stopped) return;
      show(ok);
      wait = setTimeout(() => void next(), every * 1000);
    }

    // A Worker that ends does not take a running check with it: the run in progress is killed here.
    ctx.onStop(() => {
      stopped = true;
      clearTimeout(wait);
      if (running) kill(running);
    });
    void next();
  },
});
