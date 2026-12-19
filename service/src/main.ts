// The entry point: the Service on the real MasterHub, over hidraw, on ws://127.0.0.1:2516. Travis's own Applets are in the
// configuration folder, which every Applet is told of (its signals/ holds Signal's checks); the Applets load from a run folder
// of this run's own, in the runtime folder (else the state directory), when the folder that holds it is safe.
import { PORT, TIMINGS } from "./constants";
import { DISPLAYS_FOLDER } from "./displays";
import { tickWatch } from "./resume";
import { startService, type RunningService } from "./service";
import { prepareRunFolders, serviceFolders } from "./store";
import { createHidrawTransport } from "./transport/hidraw";

const log = console.log;
const folders = serviceFolders(process.env, process.pid);

let service: RunningService;
try {
  // The host makes this run's folder afresh, and takes only a new one; with no safe folder to make it in, there is none.
  const staging = await prepareRunFolders(folders.runs, process.pid, log);
  service = await startService({
    transport: createHidrawTransport({ log, timings: TIMINGS }), port: PORT, log, stateDir: folders.stateDir, resume: tickWatch(), displays: DISPLAYS_FOLDER,
    configDir: folders.configDir, applets: { own: folders.applets, ...(staging ? { stage: folders.stage } : {}) },
  });
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  if (err.code === "EADDRINUSE") log(`port ${PORT} is in use: is the Service already running?`);
  log(`could not start: ${err.message}`); // no Module has been opened
  process.exit(1);
}

/** Hands back and exits; a second signal or error while it runs waits for the same hand-back. */
async function shutdown(code: number): Promise<never> {
  try { await service.stop(); } catch (e) { log(`hand-back failed: ${(e as Error).message}`); code = 1; }
  process.exit(code);
}

process.on("SIGTERM", () => void shutdown(0));
process.on("SIGINT", () => void shutdown(0));
process.on("SIGHUP", () => void shutdown(0)); // the terminal of a hand-run Service closed
process.on("uncaughtException", (e) => { log(`uncaught exception: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`); void shutdown(1); });
process.on("unhandledRejection", (e) => { log(`unhandled rejection: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`); void shutdown(1); });
