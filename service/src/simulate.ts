// The Service on a simulated MasterHub, or on several, so the whole thing can be tried with no device:
//   bun run sim [--port 2517] [--state <dir>] [--own <folder>] [--minute <seconds>] [--firmware open|vendor] [--hubs <n> | --hub <list> ... | --modules <list>]
// It is the real Service, with the real timings, the built-in Applets and the examples, over the simulated MasterHub the tests
// use (src/simulated/). The Bench it serves says it is a simulation and has an Operate mode, in which the pointer presses
// Keys, moves Faders, turns and presses Knobs and the Dial, and plugs Modules in and out; any other Client can do the same
// with `simulate` messages. It never opens a device, and never reads or writes a real Service's folders: the state, the run
// folder and ctx.configDir (`config/`) are all in one folder of its own, a fresh one in the temporary folder that is removed
// on quit unless --state names one to keep. --own: a folder of your own Applets, watched as a real Service's is. The
// MasterHubs attached at start are one with a Module of each kind, unless one of these says otherwise: --hubs <n>, that many
// such MasterHubs; --hub <list>, once for each MasterHub, its Modules as kinds joined by commas (a kind may come twice: two
// Fader modules on one Base); or --modules <list>, one MasterHub with each kind at most once (`none` for none). More can be
// added while it runs, with `simulate` messages.
// Dark when idle can be tried too. The displays it follows are simulated as well: a folder `displays/` in its state folder,
// in the shape of the kernel's /sys/class/drm, made with one connected display that is on (`card0-SIM-1`); writing `Off` or
// `On` to its `dpms` file is that display going to sleep or waking. The real one is never read. --minute: how many seconds a
// minute lasts where the MasterHubs go dark after so many minutes, so nobody waits ten.
// Its Base, Fader and Knob modules run the open firmware, which lights each LED, so every LED its own can be seen; with
// --firmware vendor they run the vendor firmware, as every real Module does today, and show what a real MasterHub shows.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { TIMINGS } from "./constants";
import { startService, type RunningService } from "./service";
import { FakeMasterHub } from "./simulated/fake-masterhub";
import { Hand } from "./simulated/hand";
import { SIM_USAGE, simOptions } from "./simulated/options";
import { prepareRunFolders, serviceFolders } from "./store";

const log = console.log;
const o = simOptions(process.argv.slice(2));
if (typeof o === "string") { console.error(`${o}\n${SIM_USAGE}`); process.exit(2); }
if ("help" in o) { log(SIM_USAGE); process.exit(0); }

const kept = o.state !== undefined;
// Never a real Service's own state folder, nor one inside it: the simulation would save its Arrangement and Presets over the
// real ones. Compared by real path, so another name for the same folder is caught too.
if (kept) {
  const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const own = real(serviceFolders(process.env, process.pid).stateDir), asked = real(resolve(o.state!));
  if (asked === own || asked.startsWith(own + sep)) { console.error(`--state ${o.state} is the real Service's state folder: name another, so the simulation never writes over a real MasterHub's saved state`); process.exit(2); }
}
let stateDir: string;
try {
  stateDir = kept ? resolve(o.state!) : mkdtempSync(join(tmpdir(), "masterhub-sim-"));
  mkdirSync(join(stateDir, "config"), { recursive: true });
} catch (e) {
  log(`could not make the state folder: ${(e as Error).message}`);
  process.exit(1);
}
// The simulated displays: one connector, connected and on, unless a run before left it otherwise in a kept state folder.
const displays = join(stateDir, "displays");
try {
  const connector = join(displays, "card0-SIM-1");
  mkdirSync(connector, { recursive: true });
  if (!existsSync(join(connector, "status"))) writeFileSync(join(connector, "status"), "connected\n");
  if (!existsSync(join(connector, "dpms"))) writeFileSync(join(connector, "dpms"), "On\n");
} catch (e) {
  log(`could not make the simulated displays: ${(e as Error).message}`);
  process.exit(1);
}
/** A fresh state folder goes on quit, once the stop has saved into it; one named with --state stays. */
const removeState = () => { if (!kept) rmSync(stateDir, { recursive: true, force: true }); };

// A rule of the hardware the Service breaks is a bug in the Service: said the moment the simulated MasterHub sees it.
const fake = new FakeMasterHub({ timings: TIMINGS, hubs: o.hubs, firmware: o.firmware, onViolation: (v) => log(`simulated MasterHub: the Service broke a rule of the hardware: ${v}`) });
let service: RunningService;
try {
  const runs = join(stateDir, "run");
  const staging = await prepareRunFolders(runs, process.pid, log);
  service = await startService({
    transport: fake, port: o.port, log, stateDir, configDir: join(stateDir, "config"), simulated: new Hand(fake), displays,
    ...(o.minuteMs === undefined ? {} : { timings: { minuteMs: o.minuteMs } }),
    applets: { ...(o.own === undefined ? {} : { own: resolve(o.own) }), ...(staging ? { stage: join(runs, `run-${process.pid}`) } : {}) },
  });
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  log(err.code === "EADDRINUSE" ? `port ${o.port} is in use: is a Service or another simulation running there? Choose another with --port.` : `could not start: ${err.message}`);
  removeState();
  process.exit(1);
}
log(`Simulated MasterHub${o.hubs.length === 1 ? "" : `s (${o.hubs.length})`}, no device attached: the Bench is at http://127.0.0.1:${service.port}/ (state in ${stateDir}${kept ? "" : ", removed on quit"})`);

/** Stops once, however many signals come; the state folder goes only after the stop has saved into it. */
let quitting: Promise<never> | undefined;
const quit = (code: number) => (quitting ??= (async () => {
  try { await service.stop(); } catch (e) { log(`could not stop cleanly: ${(e as Error).message}`); code = 1; }
  removeState();
  process.exit(code);
})());
process.on("SIGINT", () => void quit(0));
process.on("SIGTERM", () => void quit(0));
process.on("SIGHUP", () => void quit(0));
process.on("uncaughtException", (e) => { log(`uncaught exception: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`); void quit(1); });
process.on("unhandledRejection", (e) => { log(`unhandled rejection: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`); void quit(1); });
