// Beacon: an LED or more that means one exact thing, read at a glance. It runs a check, a small program of your own in
// <configDir>/signals/, at the start and then every so often; while the last run exited 0, every LED it holds plays a look in
// a colour (steady, a blink, or breathing), and otherwise each is simply its Light again. "Mail from X is waiting" on one
// LED of the Base, "the build is red" on another.
// Places: 1 to 22 LEDs, of any Lights.
// Shows how to: hold single LEDs; give a look to the Module as a Timeline, once, when something changes, and send nothing
// while it lasts; give an LED back with `clear()`; run a program safely, as the built-in Signal does (named by a file, never
// by a path; under a time limit; killed on stop).
// Try it: put an executable file `mail` in the signals folder that exits 0 while there is unread mail, and place Beacon on
// base.0 with check `mail`. On a Module with the vendor firmware the whole Light shows the colour, steady, instead.
import { access, constants, stat } from "node:fs/promises";
import { join } from "node:path";
import { defineApplet, type Timeline } from "masterhub";
import type { Subprocess } from "bun";

/** A check's name: the name of a file in signals/, never a path. */
const NAME = /^[A-Za-z0-9._-]+$/;
/** The longest one run of the check may take, in seconds, however long `every` is. */
const LIMIT_S = 10;
const LOOKS = ["steady", "blink", "breathe"] as const;

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Why there is nothing to run, before any run: no check named, a name that is not a file's in signals/, or no folder to look in. */
function refusal(check: string | undefined, configDir: string | undefined): string | undefined {
  if (check === undefined || check === "") return `no check is named: name an executable file in ${configDir === undefined ? "the signals folder" : join(configDir, "signals")}`;
  if (!NAME.test(check) || check === "." || check === "..") return `check ${JSON.stringify(check)} refused: a check is named by a file in signals/, in letters, digits, ".", "_" and "-" only`;
  if (configDir === undefined) return `check ${JSON.stringify(check)} cannot be found: the Service has no configuration folder`;
  return undefined;
}

/** Kills a run that has not ended: `timeout`, the check and everything the check started, which share a process group. */
function kill(child: Subprocess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try { process.kill(-child.pid, "SIGKILL"); } catch {
    try { child.kill("SIGKILL"); } catch { /* it has ended */ } // before the child has made its process group
  }
}

/** The look as a Timeline: what the Module plays by itself for as long as the check passes. */
function timelineOf(look: string, colour: string): Timeline | string {
  if (look === "steady") return colour; // a plain colour is a Timeline of one keyframe
  if (look === "blink") return { period: 1000, keyframes: [{ at: 0, colour, fade: false }, { at: 500, colour: "#000000", fade: false }] };
  // breathe: up from dark to the colour over a second and a half, and down again; the loop closes, so both are fades
  return { period: 3000, keyframes: [{ at: 0, colour: "#000000", fade: true }, { at: 1500, colour, fade: true }] };
}

export default defineApplet({
  name: "Beacon",
  description: "Runs a check of your own from the signals folder every so often. While it exits 0, the LEDs it holds play a look in a colour.",
  places: { leds: { min: 1, max: 22 } },
  settings: {
    check: { type: "text", label: "Check: the name of a file in signals/" },
    // At most a day: setTimeout takes a delay over 2^31 - 1 ms (about 24.8 days) as 1 ms, which would run the check back to back.
    every: { type: "number", label: "Every (seconds)", default: 60, min: 1, max: 86400 },
    colour: { type: "colour", label: "Colour", default: "#ff0000" },
    look: { type: "choice", label: "Look", options: [...LOOKS], default: "breathe" },
  },
  start(ctx) {
    const { check, every, colour, look } = ctx.settings;
    const refused = refusal(check, ctx.configDir);
    if (refused) return ctx.log(refused);
    const name = JSON.stringify(check);
    const file = join(ctx.configDir!, "signals", check!);
    const limit = Math.min(every, LIMIT_S);
    const what = timelineOf(look, colour);

    let on = false, stopped = false;
    let running: Subprocess | undefined; // the run in progress
    let wait: ReturnType<typeof setTimeout> | undefined; // until the next run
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

    /** What the last run said, shown: only when it changed. The look is handed over once, and then plays by itself. */
    function show(ok: boolean): void {
      if (ok === on) return;
      on = ok;
      for (const led of ctx.leds) if (on) led.play(what); else led.clear();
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
