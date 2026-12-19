// Command: one Key that runs a program of yours when pressed. The Key shows its label; while the program runs, an amber ring and
// three dots, and presses are let go; then, for a moment, a green ring and tick for exit 0, or a red ring and cross for anything
// else. The program is named by its file in commands/, never given as a path, so no setting a Client sends can make the Service
// run a program that is not already a file in your own commands folder.
// Places: one Key.
// Shows how to: let a Key start a program safely, as Signal runs its check; run it asynchronously, under a time limit that holds
// without the Worker, in a process group of its own that onStop ends; show the three states of a job on one Key.
// It is for short jobs: a run is ended (asked to, then killed) whenever its Placement stops, and that includes a change to its
// settings and the Service restarting. A long job should be handed to something that outlives the Service, by the program
// itself (`systemd-run --user`, say), so that the Key only starts it.
// Try it: put an executable script in the commands folder beside applets/ in the configuration folder
// (~/.config/masterhub/commands/backup, say, with a #! line and chmod +x), and place Command on a Key with command `backup`.
import { access, constants, stat } from "node:fs/promises";
import { join } from "node:path";
import { defineApplet, draw, KEY_PICTURE, type Pixels } from "masterhub";
import type { Subprocess } from "bun";

/** A command's name: the name of a file in commands/, never a path. */
const NAME = /^[A-Za-z0-9._-]+$/;
const MARK_MS = 1500; // how long the green or red mark shows

type Look = "ready" | "running" | "ok" | "failed";
const RING: Record<Look, string> = { ready: "", running: "#ffaa00", ok: "#40d060", failed: "#ff4040" };
const SIGN: Record<Look, string> = {
  ready: "",
  running: `<circle cx="26" cy="54" r="3"/><circle cx="36" cy="54" r="3"/><circle cx="46" cy="54" r="3"/>`,
  ok: `<path d="M27 54 l6 6 l12 -12" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
  failed: `<path d="M29 47 l14 14 M43 47 l-14 14" fill="none" stroke-width="5" stroke-linecap="round"/>`,
};

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Text as it goes into SVG: the control characters XML does not allow left out (a setting may hold any), the rest escaped. */
const escape = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Why there is nothing to run, before any press: no command named, a name that is not a file's in commands/, or no folder. */
function refusal(command: string | undefined, configDir: string | undefined): string | undefined {
  if (command === undefined || command === "") return `no command is named: name an executable file in ${configDir === undefined ? "the commands folder" : join(configDir, "commands")}`;
  if (!NAME.test(command) || command === "." || command === "..") return `command ${JSON.stringify(command)} refused: a command is named by a file in commands/, in letters, digits, ".", "_" and "-" only`;
  if (configDir === undefined) return `command ${JSON.stringify(command)} cannot be found: the Service has no configuration folder`;
  return undefined;
}

/** How long a run asked to end is given before it is killed. `timeout` keeps this, so it holds when the Worker is gone. */
const STOP_GRACE_S = 0.5;

/**
 * Asks a run that has not ended to end. The SIGTERM goes to `timeout`, which passes it to the program and everything it
 * started (they share a process group) and, STOP_GRACE_S later, kills whatever is left.
 */
function end(child: Subprocess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try { child.kill("SIGTERM"); } catch { /* it has ended */ }
}

/** The Key: the label over black, a ring round it in the colour of the state, and the state's sign beneath. */
function picture(label: string, look: Look): Promise<Pixels> {
  const size = Math.min(22, Math.floor(64 / (0.6 * Math.max(1, label.length)))); // a glyph is about 0.6 of the size wide
  return draw.svg(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72"><rect width="72" height="72" fill="#000000"/>`
    + (RING[look] ? `<rect x="3" y="3" width="66" height="66" rx="10" fill="none" stroke="${RING[look]}" stroke-width="4"/>` : "")
    + `<text x="36" y="${look === "ready" ? 36 + size * 0.35 : 34}" font-family="sans-serif" font-weight="bold" font-size="${size}" fill="#e8e8e8"`
    + ` text-anchor="middle">${escape(label)}</text>`
    + `<g fill="${RING[look]}" stroke="${RING[look]}">${SIGN[look]}</g></svg>`, KEY_PICTURE.width, KEY_PICTURE.height);
}

export default defineApplet({
  name: "Command",
  description: "One Key that runs a program of yours from the commands folder, and shows while it runs and how it ended.",
  places: { keys: { min: 1, max: 1 } },
  settings: {
    command: { type: "text", label: "Command: the name of a file in commands/" },
    label: { type: "text", label: "Label (else the command's name)" },
    // A wait, so it has a max, as every such setting should: any Client can fill in settings. Ten minutes at most, because
    // a run is ended whenever its Placement stops (see onStop below): Command is for short jobs.
    limit: { type: "number", label: "Time limit (seconds)", default: 60, min: 1, max: 600 },
  },
  async start(ctx) {
    const { command, limit } = ctx.settings;
    const refused = refusal(command, ctx.configDir);
    if (refused) return ctx.log(refused);
    const key = ctx.keys[0];
    const name = JSON.stringify(command);
    const file = join(ctx.configDir!, "commands", command!);
    const label = (ctx.settings.label || command!).slice(0, 40);
    // The pictures are drawn below, after the handlers are set: a press reaches only handlers already set, so nothing is
    // awaited before key.on. Until the pictures are ready a look is only remembered, and shown when they are.
    let looks: Record<Look, Pixels> | undefined, look: Look = "ready";
    const show = (l: Look) => { look = l; if (looks) key.show(looks[l]); };

    let running: Subprocess | undefined, busy = false, stopped = false;
    let back: ReturnType<typeof setTimeout> | undefined; // until the mark goes
    let said = ""; // what was last said of a run that could not start or end: said once, until a run ends by itself
    const say = (line: string) => { if (line !== said) ctx.log(line); said = line; };

    /**
     * One run: true when it exited 0. `timeout` runs it with no arguments and no input, its output thrown away, and kills it,
     * with everything it started, after `limit` seconds, even if this Worker is gone by then; such a run counts as not 0.
     * `-k` is for a stop (see onStop): told to end, `timeout` kills what has not ended STOP_GRACE_S later.
     */
    async function run(): Promise<boolean> {
      const s = await stat(file).catch(() => undefined);
      if (!s?.isFile() || !(await access(file, constants.X_OK).then(() => true, () => false))) {
        say(`command ${name}: there is no executable file ${file}`);
        return false;
      }
      if (stopped) return false;
      let child: Subprocess;
      try {
        child = Bun.spawn(["timeout", "-k", String(STOP_GRACE_S), "-s", "KILL", String(limit), file], { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true });
      } catch (e) {
        say(`command ${name}: cannot run ${file}: ${describe(e)}`);
        return false;
      }
      running = child;
      await child.exited;
      running = undefined;
      if (child.signalCode === "SIGKILL") { // timeout killed its process group, itself with it
        if (!stopped) say(`command ${name} did not end within ${limit} s: killed`);
        return false;
      }
      said = "";
      return child.exitCode === 0;
    }

    key.on("down", () => {
      if (busy || stopped) return; // one run at a time
      busy = true;
      clearTimeout(back);
      show("running");
      void run().catch((e) => { say(`command ${name}: ${describe(e)}`); return false; }).then((ok) => {
        busy = false;
        if (stopped) return;
        show(ok ? "ok" : "failed");
        back = setTimeout(() => show("ready"), MARK_MS);
      });
    });

    // A Worker that ends does not take a running program with it, so the run in progress is ended here: asked to end
    // (SIGTERM, which a program can catch to tidy up), and killed half a second later if it has not. This happens on every
    // stop of the Placement: removed, its settings changed, pinned or unpinned, a Preset loaded without it, the Service
    // stopping. The kill is `timeout`'s to do, not a timer here: this Worker is gone before it would fire.
    ctx.onStop(() => {
      stopped = true;
      clearTimeout(back);
      if (running) end(running);
    });
    looks = Object.fromEntries(await Promise.all((["ready", "running", "ok", "failed"] as const).map(async (l) => [l, await picture(label, l)] as const))) as Record<Look, Pixels>;
    if (!stopped) key.show(looks[look]);
  },
});
