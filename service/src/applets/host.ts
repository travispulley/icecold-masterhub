// The Applet host: the list of Applets, read from the folders (each definition in a short-lived Worker of its own), and one
// Worker per running Placement. It checks every message a Worker sends before it becomes a call on the Shown layer, passes
// each Control event to the Placement that holds its Place, and sends frame ticks to the Placements that ask for them. It
// tells each Placement which others hold the Keys beside its own, relays channel messages between Placements without reading
// them, and passes a Placement's Preset load to the Service. A Worker that crashes, or stops answering its pings, is started
// again after a wait that grows with each crash, until too many crashes make the Placement `failed`. The Applets come from
// three folders: the built-ins, the examples, and the person's own. The own folder (and the other two with watchBuiltin) is
// watched: a change to an Applet's files restarts its Placements. With a run folder (`stage`) every Worker loads from what was
// copied there at start, built-ins and examples alike, so the running Service never follows the checkout. The
// Service never imports an Applet into its own thread, and the host never waits for a Worker it has terminated: that Worker
// counts as gone at once.
import { watch, type FSWatcher } from "node:fs";
import { cp, lstat, mkdir, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Placement, SettingValue } from "../arrangement";
import { APPLET_FAIL_COUNT, APPLET_LOG_LINE_MAX, APPLET_LOG_LINES, APPLET_MESSAGES_MAX, PRESET_SLOTS, SIZES, type Timings } from "../constants";
import { sharedClock } from "../clock";
import { lightProps, type MasterHub } from "../masterhub";
import type { ControlEvent } from "../messages";
import type { ModuleName } from "../modules";
import type { Pixels } from "../pictures";
import { fits, isLed, KEY_COLUMNS, keyWindow, ledPlacesOf, parsePlace, surfaceRect, type LedPlace, type PlaceName, type Rect } from "../places";
import { ledSeats } from "../leds/layout";
import type { Leds } from "../leds/show";
import { PHASE_MAX, timelineOf } from "../leds/timeline";
import type { Shown } from "../shown";
import { unsafeFolder } from "../store";
import { checkDefinition, settingProblem, type AppletInfo } from "./definitions";
import { CHANNEL_MESSAGE_MAX, CHANNEL_NAME_MAX, isChannelName, pixelsProblem, type AppletSettingValue, type FromWorker, type LedStart, type Neighbours, type PresetsNow, type StartMessage, type ToWorker } from "./protocol";

export interface AppletHost {
  /** The Applets that can be placed, by id. */
  applets(): AppletInfo[];
  /** Resolves once the run folder is filled and the first read of the folders is done; sync throws before then. Never rejects. */
  ready(): Promise<void>;
  /** Starts what is new, stops what is gone, restarts what differs in applet, places or settings; the rest runs on untouched. */
  sync(running: Placement[]): void;
  state(id: string): { state: "running" | "missing" | "failed"; error: string | null };
  /** Starts it afresh: its crash count starts again, and a `failed` or `missing` Placement is tried again. */
  restart(id: string): void;
  /** To the Placement holding that Control's Place. */
  control(e: ControlEvent): void;
  /** A Module joined or left: to every Placement holding a Place on it. */
  present(module: ModuleName, present: boolean): void;
  /**
   * That Key module's table of Key windows changed: every Placement with Keys on it has a Surface and Key windows of another
   * size, so each that runs is ended and begun anew in the same Places with the same settings, told the new ones; one that
   * waits to start after a crash, or is `failed` or `missing`, stays so and is told them when it next starts.
   */
  windowsChanged(module: ModuleName): void;
  /** The Presets, or the slot last loaded, or whether anything changed since, may have changed: each Placement is told what did. */
  presetsChanged(): void;
  /**
   * Stops every Placement as sync([]) would, and the watch; resolves when each Worker has been told to end, and what the host
   * made of the run folder is removed. Safe to call twice.
   */
  stop(): Promise<void>;
}

export interface HostDeps {
  builtin: string;
  /**
   * The worked examples, read after the built-ins and listed with `example: true`. One with a built-in's id is left out, with
   * a line; one of the person's own with an example's id replaces it, with a line. A folder that is not there is no error.
   * Absent: none.
   */
  examples?: string;
  /**
   * Travis's own folder: an Applet in it replaces a built-in of the same id, with a log line. It is watched. The host makes it
   * when it is missing, and writes `masterhub.d.ts` and `tsconfig.json` into it when they are missing, for an editor.
   */
  own?: string;
  /**
   * A folder of the host's own for this run. The host makes it at start (parents and all, 0700) and puts in it the Worker entry
   * (bundled), a copy of `builtin` and a link to the Service's node_modules, and every Worker loads from there, so a change
   * to the checkout changes nothing until the next start; stop() removes it. A folder already there is not the host's: one
   * that holds anything, or that is a link, another user's, or writable by others, is left as it is, with a line, and
   * everything loads from where it lies; an empty one of this user's own is used, and stop() takes out only what the host put
   * in. Absent: everything loads from where it lies.
   */
  stage?: string;
  /** Follows edits to `builtin` and `examples` as to `own`, for building and testing them, which then load from their own folders, never from a copy. */
  watchBuiltin?: boolean;
  shown: Shown;
  /** What each LED shows (leds/show.ts). Absent: the host plays nothing on any LED, as in a test of the host by itself. */
  leds?: Leds;
  hub: MasterHub;
  timings: Timings;
  log: (line: string) => void;
  /** The monotonic clock at Service start (clock.ts): the shared clock is the time since then. */
  startedAt: number;
  /** An uploaded file's path; undefined when it is not kept. */
  filePath: (sha: string) => string | undefined;
  /** Handed to every Applet as ctx.configDir. */
  configDir?: string;
  /**
   * `state`: a Placement's state or error changed of itself (a crash, or a change to its Applet's files), not within a call to
   * sync or restart. `applets`: the list, after the first read of the folders and whenever it changes.
   */
  tell: (m: { type: "applet-log"; placement: string; line: string } | { type: "applets"; applets: AppletInfo[] } | { type: "state"; placement: string }) => void;
  /** The Presets as they are now, for every Placement's ctx.presets: the six slots, the slot last loaded or saved, and whether anything changed since. */
  presets: () => PresetsNow;
  /**
   * Loads a Preset slot (0 to 5) for a Placement, as a Client's load does; resolves once it is in force, or to the sentence
   * refusing it. Never rejects.
   */
  loadPreset: (slot: number) => Promise<string | undefined>;
}

type State = ReturnType<AppletHost["state"]>;
type Definition = Omit<AppletInfo, "applet" | "builtin" | "example">;
/** Which folder an Applet file was found in, in the order they are read. */
type Origin = "builtin" | "example" | "own";
const ORIGIN_WORD: Record<Origin, string> = { builtin: "built-in", example: "example", own: "own" };

/** An Applet's id: the name of its file, `<id>.ts` or `<id>/index.ts`. */
const APPLET_ID = /^[a-z0-9][a-z0-9-]*$/;
const WORKER_SOURCE = fileURLToPath(new URL("./worker.ts", import.meta.url));
/** What `import "masterhub"` gives an Applet, for an editor's types. */
const API_SOURCE = fileURLToPath(new URL("./api.ts", import.meta.url));
const SERVICE_NODE_MODULES = fileURLToPath(new URL("../../node_modules", import.meta.url));

/** One Placement the host was given, and the run of it in progress, if any. */
interface Slot {
  placement: Placement;
  same: string; // what decides whether a sync restarts it: applet, Places and settings
  held: Set<string>; // its Places
  modules: Set<ModuleName>; // the Modules they are on
  keyModule: ModuleName | null; // the Key module its Keys are on (they are all on one)
  keys: number[]; // its Keys, in index order
  surface: Rect | null;
  run?: Run;
  state: State["state"];
  /** A Module it lists a Place on that the Service does not know: it is `missing` for that, and is tried again when that Module is first seen. */
  unknown?: ModuleName;
  error: string | null; // the last error, kept while it runs again after a crash
  crashes: number[]; // performance.now() of each crash within appletFailWindowMs, oldest first
  waiting?: ReturnType<typeof setTimeout>; // its start after a crash
}

/** One Worker's run of a Placement. A restart makes a new Run, and what the old one sends is no longer shown. */
interface Run {
  slot: Slot;
  worker: Worker;
  stopping: boolean;
  faults: Set<string>; // the kinds of fault this run has been told of: each is logged once per run
  ticked: boolean; // a frame tick was sent and is not yet answered
  ready: boolean; // start(ctx) has been called: from now on it is pinged
  heard: number; // performance.now() when its Worker was made, then of its `ready` and of each pong
  sent: number; // messages from it since `sentFrom`
  sentFrom: number; // performance.now() of the first message of its current appletPingMs
  stopped?: () => void;
  neighbours: string; // the neighbours it was last told, as JSON
  taken: Set<PlaceName>; // the LEDs of the Lights it holds that it was last told are not its own
  listening: Set<string>; // the channels it listens on
}

/**
 * An Applet file found in a folder: where it lies, its files as they were when it was last read, and what it said of itself
 * then, or why it is not listed. `again`: that read timed out or its Worker ended, so another may answer with the same files.
 */
interface Entry { file: string; dir: string; origin: Origin; print: string; read: AppletInfo | string; again: boolean }

/** Why a definition cannot be listed; `again` when another read of the same files may yet answer (it timed out, or its Worker ended). */
interface LeftOut { why: string; again: boolean }
const isLeftOut = (r: Definition | LeftOut): r is LeftOut => "why" in r;

/** One Placement's log lines in the second that began with the first of them. */
interface LogWindow { sent: number; dropped: number; timer: ReturnType<typeof setTimeout> }

const sameAs = (p: Placement) => JSON.stringify([p.applet, [...p.places].sort(), Object.keys(p.settings).sort().map((k) => [k, p.settings[k]])]);
/** The error line of a Worker's error event: Bun's message carries a code frame above it. */
const errorLine = (message: unknown) => { const m = String(message ?? "the Worker failed"); return /^error: (.*)$/m.exec(m)?.[1] ?? m.trim().split("\n")[0]; };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const cut = (line: string) => (line.length > APPLET_LOG_LINE_MAX ? line.slice(0, APPLET_LOG_LINE_MAX) : line);
const why = (e: unknown) => (e as Error).message;

function placeOf(e: ControlEvent): PlaceName {
  return e.type === "dial" ? e.module : `${e.module}:${e.index}`;
}

/**
 * What a file or folder holds, as text that changes whenever a file in it is written, added, removed or replaced. A link is
 * looked through to what it names, never into a folder. Within a folder, `node_modules` and names beginning with a dot are
 * left out: packages, and what an Applet keeps in its own folder, are not edits, so an Applet that writes there does not
 * restart itself.
 */
async function print(path: string, name = "", out: string[] = []): Promise<string> {
  const s = await lstat(path, { bigint: true }).catch(() => undefined);
  if (s?.isDirectory()) {
    out.push(`${name}/`);
    for (const n of (await readdir(path).catch(() => [])).sort()) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      await print(join(path, n), `${name}/${n}`, out);
    }
  } else {
    const t = s?.isSymbolicLink() ? await stat(path, { bigint: true }).catch(() => undefined) : s;
    out.push(`${name} ${t ? `${t.ino} ${t.size} ${t.mtimeNs} ${t.ctimeNs}` : "-"}`);
  }
  return out.join("\n");
}

/** The files an editor needs to check Applets in Travis's folder as he types: the Service's own types for "masterhub", and Bun's. */
function editorFiles(): [string, string][] {
  const dts = `// For an editor: the types of what an Applet imports as "masterhub", which are the MasterHub Service's own. The Service
// wrote this file because it was missing, and never changes it; delete it, and the next start writes it again.
export * from ${JSON.stringify(API_SOURCE)};
`;
  const tsconfig = {
    compilerOptions: {
      target: "ESNext", module: "ESNext", moduleResolution: "bundler", strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true,
      typeRoots: [join(SERVICE_NODE_MODULES, "@types")], types: ["bun"],
      paths: { masterhub: ["./masterhub.d.ts"] },
    },
  };
  return [["masterhub.d.ts", dts], ["tsconfig.json", `${JSON.stringify(tsconfig, null, 2)}\n`]];
}

export function createAppletHost(d: HostDeps): AppletHost {
  const entries = new Map<string, Entry>(); // every Applet file found, by id
  let helpers = new Map<string, string>(); // each folder's shared helpers (names beginning `_`), as printed at the last read
  let notes = new Set<string>(); // what the last read of the folders said of files left out: each is logged once while it holds
  const slots = new Map<string, Slot>(); // by Placement id
  const holders = new Map<PlaceName, Slot>();
  const reading = new Set<() => void>(); // definitions being read: each call ends its read and its Worker
  const ending = new Set<Promise<void>>(); // runs being stopped
  const ticking = new Set<Run>(); // runs that asked for frame ticks
  const logWindows = new Map<string, LogWindow>(); // by Placement id
  const watchers: FSWatcher[] = [];
  let tickTimer: ReturnType<typeof setInterval> | undefined, pingTimer: ReturnType<typeof setInterval> | undefined;
  let rescanTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPing = 0;
  let workerFile = WORKER_SOURCE, builtinDir = d.builtin, examplesDir = d.examples; // in the run folder once it is filled
  // What stop() removes: the run folder, when the host made it; else what the host put into a folder it found there empty.
  const staged: string[] = [];
  let scanned = false, stopped = false, scanning = false, again = false;
  let presetsTold = ""; // the Presets every running Placement was last told, as JSON
  const rereads = new Set<string>(); // Applets to read at the next read of the folders though their files have not changed
  const rereadTimers = new Set<ReturnType<typeof setTimeout>>();

  /** A line of the host's own about the folders: none once it has stopped. */
  const note = (line: string) => { if (!stopped) d.log(line); };
  const listed = (id: string) => { const e = entries.get(id); return e && typeof e.read !== "string" ? { info: e.read, file: e.file } : undefined; };
  const list = () => [...entries.values()].flatMap((e) => (typeof e.read === "string" ? [] : [structuredClone(e.read)])).sort((a, b) => (a.applet < b.applet ? -1 : 1));

  // --- The run folder, and Travis's ---

  /**
   * Makes the run folder (parents and all, each 0700) and fills it: the Worker entry bundled (sharp stays a package, found
   * through the node_modules link), and a copy of the built-ins and of the examples unless they are watched where they lie. The folder must be the
   * host's own: one already there is used only when it is safe (a folder, not a link, this user's, writable by nobody else:
   * see unsafeFolder) and empty; any other is left as it is. What cannot be had or put there loads from where it lies, with a
   * line.
   */
  async function stage(dir: string): Promise<void> {
    const lies = "every Applet loads from where it lies";
    try {
      await mkdir(dirname(dir), { recursive: true, mode: 0o700 });
      await mkdir(dir, { mode: 0o700 });
      staged.push(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") return note(`applets: cannot make the run folder ${dir}: ${why(e)}; ${lies}`);
      const s = await lstat(dir).catch(() => undefined);
      const problem = s ? unsafeFolder(s, process.getuid?.()) : "cannot be read";
      if (problem) return note(`applets: the run folder ${dir} is already there and ${problem}: it is left as it is, and ${lies}`);
      const inside = await readdir(dir).catch(() => undefined);
      if (inside === undefined || inside.length > 0) return note(`applets: the run folder ${dir} is already there and is not an empty folder: it is left as it is, and ${lies}`);
    }
    /** In a folder the host found empty, each thing it puts there is noted before it is made, so stop() takes out even a part. */
    const put = (path: string) => { if (staged[0] !== dir) staged.push(path); };
    try {
      put(join(dir, "worker.js"));
      const built = await Bun.build({ entrypoints: [WORKER_SOURCE], outdir: dir, target: "bun", external: ["sharp"], naming: "worker.js" });
      if (!built.success) throw new Error(built.logs.map(String).join("; "));
      put(join(dir, "node_modules"));
      await symlink(SERVICE_NODE_MODULES, join(dir, "node_modules"));
      workerFile = join(dir, "worker.js");
    } catch (e) {
      return note(`applets: cannot fill the run folder ${dir}: ${why(e)}; ${lies}`);
    }
    if (d.watchBuiltin) return;
    const copy = join(dir, "applets");
    try {
      put(copy);
      await cp(d.builtin, copy, { recursive: true });
      builtinDir = copy;
    } catch (e) {
      // A built-ins folder that is not there is said when the folders are read.
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") note(`applets: cannot copy ${d.builtin} into the run folder: ${why(e)}; the built-ins load from where they lie`);
    }
    if (d.examples === undefined) return;
    const examples = join(dir, "examples");
    try {
      put(examples);
      await cp(d.examples, examples, { recursive: true });
      examplesDir = examples;
    } catch (e) {
      // An examples folder that is not there is no error: there are none.
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") note(`applets: cannot copy ${d.examples} into the run folder: ${why(e)}; the examples load from where they lie`);
    }
  }

  /** Makes Travis's folder when it is missing, and writes into it what an editor needs, where that is missing. */
  async function prepare(dir: string): Promise<void> {
    try { await mkdir(dir, { recursive: true }); } catch (e) { return note(`applets: cannot make ${dir}: ${why(e)}`); }
    for (const [name, text] of editorFiles()) {
      try { await writeFile(join(dir, name), text, { flag: "wx" }); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") note(`applets: cannot write ${join(dir, name)}: ${why(e)}`);
      }
    }
  }

  // --- The list of Applets ---

  /**
   * The Applet files in a folder, as [id, file, print], by name, and the print of its shared helpers (names beginning `_`,
   * never Applets). What it says of files left out goes to `said`; a folder that is not there is said only when `required`.
   */
  async function readFolder(dir: string, required: boolean, said: string[]): Promise<{ applets: [string, string, string][]; shared: string }> {
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch (e) {
      if (required || (e as NodeJS.ErrnoException).code !== "ENOENT") said.push(`applets: cannot read ${dir}: ${why(e)}`);
      return { applets: [], shared: "" };
    }
    const applets: [string, string, string][] = [], shared: string[] = [];
    for (const name of names) {
      const path = join(dir, name);
      if (name.startsWith("_")) { shared.push(`${name}${await print(path)}`); continue; }
      if (name.startsWith(".") || name.endsWith(".d.ts")) continue;
      const s = await stat(path).catch(() => undefined);
      let id: string, file: string;
      if (s?.isFile() && name.endsWith(".ts")) [id, file] = [name.slice(0, -3), path];
      else if (s?.isDirectory() && (await stat(join(path, "index.ts")).catch(() => undefined))?.isFile()) [id, file] = [name, join(path, "index.ts")];
      else continue;
      if (!APPLET_ID.test(id)) { said.push(`applets: ${file} left out: an Applet's name is lower-case letters, digits and -, starting with a letter or digit`); continue; }
      applets.push([id, file, await print(path)]);
    }
    return { applets, shared: shared.join("\n") };
  }

  /** What the Applet in `file` says of itself, read in a Worker of its own and checked; else why it cannot be listed. */
  function readDefinition(file: string): Promise<Definition | LeftOut> {
    const cancelled: LeftOut = { why: "the host stopped before it was read", again: false };
    if (stopped) return Promise.resolve(cancelled);
    return new Promise((resolve) => {
      const worker = new Worker(workerFile);
      let done = false;
      const end = (r: Definition | LeftOut) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reading.delete(cancel);
        worker.terminate();
        resolve(r);
      };
      const cancel = () => end(cancelled);
      const ms = d.timings.appletStuckMs;
      const timer = setTimeout(() => end({ why: `it did not answer within ${ms} ms`, again: true }), ms);
      reading.add(cancel);
      worker.onmessage = (ev: MessageEvent<FromWorker>) => {
        const m = ev.data;
        if (m?.type === "definition") { const def = checkDefinition(m.definition); end(typeof def === "string" ? { why: def, again: false } : def); }
        else if (m?.type === "error") end({ why: String(m.error), again: false });
      };
      worker.onerror = (ev) => end({ why: errorLine(ev.message), again: false });
      worker.addEventListener("close", (ev) => end({ why: `its Worker ended before it answered (exit code ${(ev as CloseEvent).code})`, again: true }));
      worker.postMessage({ type: "define", file } satisfies ToWorker);
    });
  }

  /**
   * The Applets among `ids` whose last read timed out or whose Worker ended are read again at once (or once the read of the
   * folders now running is done), though their files have not changed. One that then reads is listed, and its Placements run.
   */
  function readAgain(ids: string[]): void {
    if (stopped) return;
    const due = ids.filter((id) => { const e = entries.get(id); return e !== undefined && typeof e.read === "string" && e.again; });
    if (due.length === 0) return;
    for (const id of due) rereads.add(id);
    if (scanning) again = true; else void readFolders(false);
  }

  /**
   * Reads the folders (the built-ins, the examples, the person's own: an example never replaces a built-in, and one of the
   * person's own replaces either), and each definition that is new or whose files changed since the last read (every one in a folder whose
   * shared helpers changed), or that readAgain asked for. After the first read, only what differs changes: the list is told
   * when it is not as it was, and every Placement of an Applet that came, went, changed or was read again starts again. A
   * definition whose read timed out or whose Worker ended is read once more appletStuckMs later, unless that read was itself
   * one asked for again.
   */
  async function scan(first: boolean): Promise<void> {
    if (stopped) return;
    const asked = new Set(rereads); // what is asked for after this read began waits for the next
    rereads.clear();
    const said: string[] = [];
    const found = new Map<string, Omit<Entry, "read" | "again">>();
    const shared = new Map<string, string>();
    for (const [dir, origin] of [[builtinDir, "builtin"], [examplesDir, "example"], [d.own, "own"]] as const) {
      if (dir === undefined) continue;
      const f = await readFolder(dir, origin === "builtin", said);
      shared.set(dir, f.shared);
      for (const [id, file, printed] of f.applets) {
        const before = found.get(id);
        if (before && (before.origin === origin || origin === "example")) { said.push(`applets: ${file} left out: ${before.file} has the same name`); continue; }
        if (before) said.push(`applets: ${file} replaces the ${ORIGIN_WORD[before.origin]} ${id}`);
        found.set(id, { file, dir, origin, print: printed });
      }
    }
    const helped = (dir: string) => !first && helpers.get(dir) !== shared.get(dir);
    const edited = (id: string, f: Omit<Entry, "read" | "again">) => {
      const e = entries.get(id);
      return !e || e.file !== f.file || e.print !== f.print || e.origin !== f.origin || helped(f.dir);
    };
    const stale = [...found].filter(([id, f]) => asked.has(id) || edited(id, f));
    const reread = new Set(stale.flatMap(([id, f]) => (edited(id, f) ? [] : [id]))); // read again, its files as they were
    const read = await Promise.all(stale.map(async ([id, f]) => ({ id, f, def: await readDefinition(f.file) })));
    if (stopped) return;
    for (const line of said) if (!notes.has(line)) note(line);
    notes = new Set(said);
    helpers = shared;
    const before = JSON.stringify(list());
    const changed = new Set<string>();
    for (const id of entries.keys()) if (!found.has(id)) { entries.delete(id); changed.add(id); }
    for (const { id, f, def } of read) {
      if (isLeftOut(def)) {
        note(`applets: ${f.file} left out: ${def.why}`);
        if (def.again && !asked.has(id)) {
          const timer = setTimeout(() => { rereadTimers.delete(timer); readAgain([id]); }, d.timings.appletStuckMs);
          rereadTimers.add(timer);
        }
      }
      entries.set(id, isLeftOut(def) ? { ...f, read: def.why, again: def.again } : { ...f, read: { applet: id, ...def, builtin: f.origin === "builtin", example: f.origin === "example" }, again: false });
      changed.add(id);
    }
    scanned = true;
    if (first || JSON.stringify(list()) !== before) d.tell({ type: "applets", applets: list() });
    for (const slot of slots.values()) {
      if (!changed.has(slot.placement.applet)) continue;
      begin(slot);
      const why = reread.has(slot.placement.applet) ? "started: its Applet was read again" : "restarted: its files changed";
      say(slot, slot.state === "running" ? why : `${slot.state}: ${slot.error}`);
      d.tell({ type: "state", placement: slot.placement.id });
    }
  }

  /** One read of the folders at a time: a change noticed during one is read once it is done. */
  async function readFolders(first: boolean): Promise<void> {
    scanning = true;
    try { await scan(first); } catch (e) { note(`applets: cannot read the folders: ${why(e)}`); } finally {
      scanning = false;
      if (again) { again = false; changedOnDisk(); }
    }
  }

  /** Something changed in a watched folder: it is read again appletWatchMs after the last change. */
  function changedOnDisk(): void {
    if (stopped) return;
    clearTimeout(rescanTimer);
    rescanTimer = setTimeout(() => {
      rescanTimer = undefined;
      if (scanning) again = true; else void readFolders(false);
    }, d.timings.appletWatchMs);
  }

  /**
   * Watches the person's own folder, and the built-ins' and the examples' with watchBuiltin, sub-folders and all. Which file
   * changed is not trusted: the folder is read again. An examples folder that is not there is not watched, and not said.
   */
  function follow(): void {
    const dirs = [...(d.watchBuiltin ? [d.builtin, ...(d.examples !== undefined ? [d.examples] : [])] : []), ...(d.own !== undefined ? [d.own] : [])];
    for (const dir of dirs) {
      try {
        const w = watch(dir, { recursive: true }, () => changedOnDisk());
        w.on("error", (e) => note(`applets: no longer following edits in ${dir}: ${why(e)}`));
        watchers.push(w);
      } catch (e) {
        if (dir === d.examples && (e as NodeJS.ErrnoException).code === "ENOENT") continue;
        note(`applets: cannot follow edits in ${dir}: ${why(e)}`);
      }
    }
  }

  const firstScan = (async () => {
    try {
      if (d.stage !== undefined && !stopped) await stage(d.stage);
      if (d.own !== undefined && !stopped) await prepare(d.own);
      if (!stopped) follow();
      await readFolders(true);
    } catch (e) {
      note(`applets: cannot start: ${why(e)}`);
    } finally {
      scanned = true;
    }
  })();

  // --- Runs ---

  function newSlot(p: Placement): Slot {
    const parsed = p.places.flatMap((x) => parsePlace(x) ?? []);
    // Its Keys are on one Key module, or it does not fit its Applet and never runs (see fits): those on the first are taken.
    const keyModule = parsed.find((x) => x.kind === "key")?.module ?? null;
    const keys = parsed.filter((x) => x.module === keyModule).map((x) => x.index).sort((a, b) => a - b);
    return {
      placement: structuredClone(p), same: sameAs(p), held: new Set(parsed.map((x) => x.name)), modules: new Set(parsed.map((x) => x.module)),
      keyModule, keys, surface: keyModule !== null && keys.length > 0 ? surfaceRect(keys, d.hub.windows(keyModule)) : null, state: "running", error: null, crashes: [],
    };
  }

  /** The settings for the Worker: each that the Applet has and that fits it, a picture with its path. Anything else is left
   * out (a picture whose file is not kept, a setting the Applet no longer has), so the Applet gets its default there. */
  function settingsFor(info: AppletInfo, given: Record<string, SettingValue>): Record<string, AppletSettingValue> {
    const out: Record<string, AppletSettingValue> = {};
    for (const [key, v] of Object.entries(given)) {
      const spec = Object.hasOwn(info.settings, key) ? info.settings[key] : undefined;
      if (!spec || settingProblem(spec, v)) continue;
      if (spec.type !== "picture") { out[key] = v as AppletSettingValue; continue; }
      const file = (v as { file: string }).file, path = d.filePath(file);
      if (path !== undefined) out[key] = { file, path };
    }
    return out;
  }

  /** What a Worker is told of one LED, as things are now. `own`: no other Placement holds the LED's own Place. */
  function ledStart(slot: Slot, place: PlaceName): LedStart {
    const p = parsePlace(place) as LedPlace, seat = ledSeats(p.of)[p.index], holder = holders.get(place);
    return { place, module: p.module, light: p.light, index: p.led, x: seat.x, y: seat.y, present: d.hub.present(p.module), each: d.leds?.each(p.module) ?? false, own: !holder || holder === slot };
  }
  /** The LED Places of the Light at a Place the Placement holds (a Fader's, a Knob's, a Base's), by their number in the Light. */
  const ledsOfLight = (lightPlace: PlaceName): PlaceName[] => {
    const p = parsePlace(lightPlace);
    return p ? ledPlacesOf(p.module).filter((led) => (parsePlace(led) as LedPlace).lightPlace === lightPlace) : [];
  };
  /** The LEDs of the Lights a Placement holds that another Placement holds by their own Places. */
  function takenFrom(slot: Slot): Set<PlaceName> {
    const taken = new Set<PlaceName>();
    for (const place of slot.held) {
      const p = parsePlace(place);
      if (!p || (p.kind !== "fader" && p.kind !== "knob" && p.kind !== "base")) continue;
      for (const led of ledsOfLight(place)) { const holder = holders.get(led); if (holder && holder !== slot) taken.add(led); }
    }
    return taken;
  }
  /** Tells a running Placement of each LED of its Lights that was taken or given back since it was last told. */
  function tellOwn(slot: Slot): void {
    const run = slot.run;
    if (!run || run.stopping) return;
    const now = takenFrom(slot);
    for (const place of now) if (!run.taken.has(place)) run.worker.postMessage({ type: "led-own", place, own: false } satisfies ToWorker);
    for (const place of run.taken) if (!now.has(place)) run.worker.postMessage({ type: "led-own", place, own: true } satisfies ToWorker);
    run.taken = now;
  }

  /** What a new Worker is told: among it, the state of its Controls now, so a Key already down is never taken for a press. */
  function startMessage(slot: Slot, applet: { info: AppletInfo; file: string }): StartMessage {
    const hub = d.hub, p = slot.placement;
    const of = (kind: "fader" | "knob" | "roller" | "dial" | "base" | "led") => p.places.flatMap((x) => { const q = parsePlace(x); return q?.kind === kind ? [q] : []; });
    const s = slot.surface, [dial] = of("dial"), [base] = of("base");
    const lightLeds = (place: PlaceName) => ledsOfLight(place).map((led) => ledStart(slot, led));
    return {
      type: "start", file: applet.file, placement: p.id, settings: settingsFor(applet.info, p.settings),
      keys: slot.keys.map((index) => {
        const module = slot.keyModule!;
        const w = keyWindow(index, hub.windows(module)); // by its Module's table in force, as its Surface is
        return { module, index, column: index % KEY_COLUMNS, row: Math.floor(index / KEY_COLUMNS), window: w, inSurface: { ...w, x: w.x - s!.x, y: w.y - s!.y }, present: hub.present(module), down: hub.controls(module).keys[index] };
      }),
      surface: s,
      faders: of("fader").map(({ name, module, index }) => ({ module, index, present: hub.present(module), at: hub.controls(module).faders[index], leds: lightLeds(name) })),
      knobs: of("knob").map(({ name, module, index }) => ({ module, index, present: hub.present(module), down: hub.controls(module).knobs[index], leds: lightLeds(name) })),
      rollers: of("roller").map(({ module, index }) => ({ module, index, present: hub.present(module) })),
      dial: dial ? { module: dial.module, present: hub.present(dial.module), down: hub.controls(dial.module).dial } : null,
      base: base ? { module: base.module, present: hub.present(base.module), leds: lightLeds(base.name) } : null,
      leds: of("led").map(({ name }) => ledStart(slot, name)),
      startedAt: d.startedAt, configDir: d.configDir,
      neighbours: neighboursOf(slot), presets: d.presets(),
    };
  }

  /**
   * For each of its Keys, the other Placements holding the Keys beside it, as `holders` has them (the same answer as the
   * Arrangement's holder), on its own Key module only: left and right in its row, up and down in its column. Its own Keys are
   * not its neighbours.
   */
  function neighboursOf(slot: Slot): Record<number, Neighbours> {
    const out: Record<number, Neighbours> = {};
    for (const index of slot.keys) {
      const column = index % KEY_COLUMNS;
      const beside: [keyof Neighbours, number | undefined][] = [
        ["left", column > 0 ? index - 1 : undefined], ["right", column < KEY_COLUMNS - 1 ? index + 1 : undefined],
        ["up", index - KEY_COLUMNS], ["down", index + KEY_COLUMNS], // past the top or bottom row there is no such Place
      ];
      const n: Neighbours = {};
      for (const [side, key] of beside) {
        const holder = key === undefined ? undefined : holders.get(`${slot.keyModule}:${key}`);
        if (holder && holder !== slot) n[side] = { placement: holder.placement.id, applet: holder.placement.applet };
      }
      out[index] = n;
    }
    return out;
  }

  /** Tells a running Placement its neighbours, when they are not what it was last told. */
  function tellNeighbours(slot: Slot): void {
    const run = slot.run;
    if (!run || run.stopping || slot.keys.length === 0) return;
    const neighbours = neighboursOf(slot), json = JSON.stringify(neighbours);
    if (json === run.neighbours) return;
    run.neighbours = json;
    run.worker.postMessage({ type: "neighbours", neighbours } satisfies ToWorker);
  }

  /** Ends its run, or its wait to start again after a crash. */
  function halt(slot: Slot): void {
    clearTimeout(slot.waiting);
    slot.waiting = undefined;
    if (slot.run) void stopRun(slot.run);
  }

  /** Runs it afresh (a sync, a restart, a change to its Applet's files): whatever ran or waited is ended, and its crashes and error are forgotten. */
  function begin(slot: Slot): void {
    halt(slot);
    slot.crashes = [];
    slot.error = null;
    launch(slot);
  }

  /**
   * Runs the Placement in a new Worker; `missing` (and no Worker) when its Applet is not listed, its Places do not fit it, or
   * one of them is on a Module the Service does not know (a Preset from before that Module was forgotten, say).
   */
  function launch(slot: Slot): void {
    const p = slot.placement, entry = entries.get(p.applet), applet = listed(p.applet);
    const misfit = applet ? fits(applet.info.places, p.places) : undefined;
    slot.unknown = undefined;
    if (!applet || misfit !== undefined) {
      slot.state = "missing";
      slot.error = applet ? `its Places do not fit ${p.applet}: ${misfit}` : entry ? `${entry.file} is left out: ${entry.read as string}` : `there is no Applet ${p.applet}`;
      return;
    }
    slot.unknown = [...slot.modules].find((m) => !d.hub.modules.known(m));
    if (slot.unknown !== undefined) {
      slot.state = "missing";
      slot.error = `there is no Module ${slot.unknown}`;
      return;
    }
    slot.state = "running";
    const start = startMessage(slot, applet);
    const run: Run = {
      slot, worker: new Worker(workerFile), stopping: false, faults: new Set(), ticked: false, ready: false, heard: performance.now(),
      sent: 0, sentFrom: -Infinity, neighbours: JSON.stringify(start.neighbours), listening: new Set(), taken: takenFrom(slot),
    };
    slot.run = run;
    run.worker.onmessage = (ev: MessageEvent<unknown>) => receive(run, ev.data);
    run.worker.onerror = (ev) => crashed(run, errorLine(ev.message));
    run.worker.addEventListener("close", (ev) => crashed(run, `it ended by itself (exit code ${(ev as CloseEvent).code})`)); // not when terminated: by then it is no longer the slot's run
    run.worker.postMessage(start satisfies ToWorker);
    if (pingTimer === undefined) {
      lastPing = performance.now();
      pingTimer = setInterval(ping, d.timings.appletPingMs);
    }
  }

  /** A line from or about the Placement: to the journal and to every Client. */
  function say(slot: Slot, line: string): void {
    const p = slot.placement;
    d.log(`applet ${p.id} (${p.applet}): ${line}`);
    d.tell({ type: "applet-log", placement: p.id, line });
  }

  /**
   * A line the Applet logged, cut to APPLET_LOG_LINE_MAX characters. In the second from the first of them, APPLET_LOG_LINES are
   * passed on and the rest dropped; when that second ends, one line says how many were dropped, unless the Placement has been
   * removed by then (its window is forgotten when it is, but what it logs while it stops opens another).
   */
  function logged(slot: Slot, line: string): void {
    const id = slot.placement.id;
    let w = logWindows.get(id);
    if (!w) {
      const second: LogWindow = {
        sent: 0, dropped: 0,
        timer: setTimeout(() => {
          logWindows.delete(id);
          if (second.dropped > 0 && !stopped && slots.has(id)) say(slot, `${second.dropped} line${second.dropped === 1 ? "" : "s"} dropped`);
        }, 1000),
      };
      second.timer.unref(); // the lines of a stopping Applet never hold the Service up
      logWindows.set(id, (w = second));
    }
    if (w.sent >= APPLET_LOG_LINES) { w.dropped++; return; }
    w.sent++;
    say(slot, cut(line));
  }

  /** A removed Placement's count of log lines goes with it, so no line about it follows its removal. */
  function forgetLog(id: string): void {
    clearTimeout(logWindows.get(id)?.timer);
    logWindows.delete(id);
  }

  /** A message dropped: the first of each kind in a run is logged, the rest are not. */
  function fault(run: Run, kind: "place" | "size" | "light" | "led" | "message" | "channel", line: string): void {
    if (run.faults.has(kind)) return;
    run.faults.add(kind);
    say(run.slot, `${line} (further messages with this fault are dropped without a word)`);
  }

  function untick(run: Run): void {
    ticking.delete(run);
    if (ticking.size === 0 && tickTimer !== undefined) { clearInterval(tickTimer); tickTimer = undefined; }
  }

  /** One frame tick, with the shared clock, to every run that asked for ticks and has answered the last one. */
  function tick(): void {
    const now = sharedClock(d.startedAt);
    for (const run of ticking) {
      if (run.ticked) continue;
      run.ticked = true;
      run.worker.postMessage({ type: "frame", now } satisfies ToWorker);
    }
  }

  /**
   * Every appletPingMs: a ping to every run that has started. One not heard from for appletStuckMs (no pong, or no `ready`
   * since its Worker was made) is stuck. A tick more than appletPingMs late finds the Service's own thread was held up, and
   * answers sent meanwhile may still wait unread: no Worker is counted silent for that time.
   */
  function ping(): void {
    const now = performance.now(), late = now - lastPing - d.timings.appletPingMs, ms = d.timings.appletStuckMs;
    lastPing = now;
    for (const slot of slots.values()) {
      const run = slot.run;
      if (!run || run.stopping) continue;
      if (late > d.timings.appletPingMs) run.heard += late;
      if (now - run.heard > ms) {
        crashed(run, run.ready ? `stuck: no answer to a ping for ${ms} ms` : `stuck: not started within ${ms} ms`);
        continue;
      }
      if (run.ready) run.worker.postMessage({ type: "ping" } satisfies ToWorker);
    }
  }

  /**
   * Takes away everything a Placement showed, on Lights, Screens and LEDs, as one change: a Light it had set, and that was
   * steady for an LED it had played (a Module that lights whole Lights), is shown and told once, as it ends up.
   */
  const clearShown = (placement: string) => d.shown.together(() => { d.shown.clear(placement); d.leds?.clear(placement); });

  /** Ends a run: what it showed goes at once, its onStop functions get appletStopMs, then its Worker is terminated (never waited for). */
  function stopRun(run: Run): Promise<void> {
    run.stopping = true;
    untick(run);
    if (run.slot.run === run) run.slot.run = undefined;
    clearShown(run.slot.placement.id);
    const ended = new Promise<void>((resolve) => {
      const timer = setTimeout(() => run.stopped!(), d.timings.appletStopMs);
      run.stopped = () => { clearTimeout(timer); run.worker.terminate(); resolve(); };
      run.worker.postMessage({ type: "stop" } satisfies ToWorker);
    });
    ending.add(ended);
    void ended.then(() => ending.delete(ended));
    return ended;
  }

  /**
   * The run crashed: an uncaught error or unhandled rejection, a Worker that ended by itself, or a stuck one. It is logged, its
   * outputs cleared, and its Worker terminated and never heard again. The Placement stays `running`, with the error, and
   * starts again appletBackoffMs after its first crash within appletFailWindowMs, twice as long after each further one, at most
   * appletBackoffMaxMs; the APPLET_FAIL_COUNT-th crash within it leaves the Placement `failed`.
   */
  function crashed(run: Run, error: string): void {
    const slot = run.slot, p = slot.placement, t = d.timings;
    if (slot.run !== run || run.stopping) return;
    slot.run = undefined;
    untick(run);
    run.worker.terminate();
    clearShown(p.id);
    const now = performance.now();
    slot.crashes = [...slot.crashes.filter((at) => now - at < t.appletFailWindowMs), now];
    slot.error = cut(error);
    d.log(`applet ${p.id} (${p.applet}) crashed: ${slot.error}`);
    d.tell({ type: "applet-log", placement: p.id, line: `crashed: ${slot.error}` });
    const n = slot.crashes.length;
    if (n >= APPLET_FAIL_COUNT) {
      slot.state = "failed";
      say(slot, `failed: ${n} crashes within ${t.appletFailWindowMs / 1000} s; it stays stopped until its files change or it is restarted`);
    } else {
      const wait = Math.min(t.appletBackoffMs * 2 ** (n - 1), t.appletBackoffMaxMs);
      say(slot, `restarts in ${wait} ms`);
      slot.waiting = setTimeout(() => { slot.waiting = undefined; launch(slot); }, wait);
    }
    d.tell({ type: "state", placement: p.id });
  }

  /**
   * True once a running run has sent more than APPLET_MESSAGES_MAX messages within appletPingMs of the first of them (a
   * window opens with the first message after the last one closed). Counted as each message arrives, so a Worker that posts
   * in a loop is ended within a few ms, not at its next ping, and what it posts does not pile up in the Service.
   */
  function flooding(run: Run): boolean {
    const now = performance.now();
    if (now - run.sentFrom >= d.timings.appletPingMs) { run.sentFrom = now; run.sent = 0; }
    return ++run.sent > APPLET_MESSAGES_MAX;
  }

  /**
   * A message from a run's Worker, checked before anything of it is shown. A stopping run is still heard for log lines and its
   * stop; anything else it sends is dropped without a word. A run that floods is ended as a crash.
   */
  function receive(run: Run, m: unknown): void {
    if (run.slot.run !== run && !run.stopping) return; // a run that crashed
    if (!run.stopping && flooding(run)) return crashed(run, `flooding: more than ${APPLET_MESSAGES_MAX} messages within ${d.timings.appletPingMs} ms`);
    if (!isObj(m) || typeof m.type !== "string") {
      if (!run.stopping) fault(run, "message", "dropped a message that is not { type, ... }");
      return;
    }
    const msg = m as FromWorker & Record<string, unknown>;
    switch (msg.type) {
      case "log": logged(run.slot, String(msg.line)); return;
      case "stopped": run.stopped?.(); return;
      case "ready": run.ready = true; run.heard = performance.now(); return;
      case "pong": run.heard = performance.now(); return;
      case "error": if (!run.stopping) crashed(run, String(msg.error)); return;
    }
    if (run.stopping) return; // what it sends while stopping is not shown
    const id = run.slot.placement.id;
    switch (msg.type) {
      case "frames":
        if (msg.on === true) {
          ticking.add(run);
          tickTimer ??= setInterval(tick, d.timings.frameMs);
        } else untick(run);
        return;
      case "framed": run.ticked = false; return;
      case "light": {
        const p = typeof msg.place === "string" ? parsePlace(msg.place) : undefined;
        if (!p || !run.slot.held.has(p.name)) return fault(run, "place", `dropped a Light for ${String(msg.place)}, which this Placement does not hold`);
        if (p.kind !== "base" && p.kind !== "fader" && p.kind !== "knob") return fault(run, "place", `dropped a Light for ${p.name}, which has no Light`);
        if (msg.light === null) return d.shown.setLight(id, p.name, null);
        const light = isObj(msg.light) ? lightProps(msg.light) : "a Light is { colour, brightness, effect }";
        if (typeof light === "string") return fault(run, "light", `dropped a Light for ${p.name}: ${light}`);
        return d.shown.setLight(id, p.name, light);
      }
      case "led": {
        // An LED the Placement holds by its own Place plays in the top layer; one of a Light it holds, underneath whatever
        // the LED's own holder plays. Everything is checked again here: the Worker's own check is a courtesy to the Applet.
        const p = typeof msg.place === "string" ? parsePlace(msg.place) : undefined;
        const layer = p && isLed(p) ? (run.slot.held.has(p.name) ? "led" as const : run.slot.held.has(p.lightPlace) ? "light" as const : undefined) : undefined;
        if (!p || !layer) return fault(run, "place", `dropped a Timeline for ${String(msg.place)}, which this Placement does not hold`);
        if (!d.leds) return;
        if (msg.show === null) { d.leds.play(id, p.name, layer, null); return; }
        const show: Record<string, unknown> = isObj(msg.show) ? msg.show : {};
        const timeline = isObj(msg.show) ? timelineOf(show.timeline) : "what an LED plays is { timeline, phase, from }";
        if (typeof timeline === "string") return fault(run, "led", `dropped a Timeline for ${p.name}: ${timeline}`);
        const { phase, from } = show;
        if (typeof phase !== "number" || !Number.isInteger(phase) || phase < 0 || phase > PHASE_MAX) return fault(run, "led", `dropped a Timeline for ${p.name}: phase is a whole number of ms from 0 to ${PHASE_MAX}`);
        if (from !== "epoch" && from !== "now") return fault(run, "led", `dropped a Timeline for ${p.name}: from is "epoch" or "now"`);
        // "now" is the shared clock as the Service reads it when the message arrives; "epoch" is the clock's 0.
        const refused = d.leds.play(id, p.name, layer, { timeline, phase, start: from === "now" ? sharedClock(d.startedAt) : 0 });
        // No fault: the Placement goes on, and is told each time, in its own log, as any line it logs itself.
        if (refused !== undefined) logged(run.slot, refused);
        return;
      }
      case "key": {
        const module = run.slot.keyModule, place = `${module ?? "key"}:${String(msg.index)}`;
        if (module === null || typeof msg.index !== "number" || !run.slot.held.has(place)) return fault(run, "place", `dropped a picture for ${place}, which this Placement does not hold`);
        const px = picture(run, msg.pixels, SIZES.key[0], SIZES.key[1], place);
        if (px !== undefined) d.shown.setKey(id, module, msg.index, px);
        return;
      }
      case "surface": {
        const s = run.slot.surface;
        if (!s) return fault(run, "place", "dropped a picture for its Surface: this Placement holds no Key");
        const px = picture(run, msg.pixels, s.width, s.height, "its Surface");
        if (px !== undefined) d.shown.setSurface(id, run.slot.keyModule!, run.slot.keys, px);
        return;
      }
      case "dial": {
        const dial = [...run.slot.held].find((x) => parsePlace(x)?.kind === "dial");
        if (dial === undefined) return fault(run, "place", "dropped a picture for the Dial, which this Placement does not hold");
        const px = picture(run, msg.pixels, SIZES.dial[0], SIZES.dial[1], "the Dial");
        if (px !== undefined) d.shown.setDial(id, dial, px);
        return;
      }
      case "listen":
        if (!isChannelName(msg.channel)) return fault(run, "channel", `dropped a channel whose name is not 1 to ${CHANNEL_NAME_MAX} characters`);
        run.listening.add(msg.channel);
        return;
      case "channel": return relay(run, msg.channel, msg.data);
      case "load-preset": return loadPreset(run, msg.request, msg.slot);
      default: return fault(run, "message", `dropped a message of type ${JSON.stringify(msg.type)}, which the Service does not know`);
    }
  }

  /**
   * What a run sent on a channel, to the run of every other Placement listening on it. It is the sending Worker's JSON text,
   * passed on as it came and never read here: only that it is text, and its size, are checked.
   */
  function relay(run: Run, channel: unknown, data: unknown): void {
    if (!isChannelName(channel)) return fault(run, "channel", `dropped a message on a channel whose name is not 1 to ${CHANNEL_NAME_MAX} characters`);
    if (typeof data !== "string") return fault(run, "channel", `dropped a message on channel ${channel}: it is not JSON text`);
    const bytes = Buffer.byteLength(data);
    if (bytes > CHANNEL_MESSAGE_MAX) return fault(run, "channel", `dropped a message on channel ${channel}: ${bytes} bytes, over ${CHANNEL_MESSAGE_MAX}`);
    const from = { placement: run.slot.placement.id, applet: run.slot.placement.applet };
    for (const slot of slots.values()) {
      const to = slot.run;
      if (slot === run.slot || !to || to.stopping || !to.listening.has(channel)) continue;
      to.worker.postMessage({ type: "channel", channel, data, from } satisfies ToWorker);
    }
  }

  /**
   * A run's Preset load, passed to the Service; the answer goes back to that run while it runs. A run the load itself stops
   * (a Placement the Preset does not hold) gets none, and nothing is said of it.
   */
  function loadPreset(run: Run, request: unknown, slot: unknown): void {
    if (typeof request !== "number") return fault(run, "message", "dropped a Preset load with no request number");
    const answer = (error: string | undefined) => {
      if (run.slot.run === run && !run.stopping) run.worker.postMessage({ type: "preset-loaded", request, error: error ?? null } satisfies ToWorker);
    };
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0 || slot >= PRESET_SLOTS) return answer(`slot must be an integer 0 to ${PRESET_SLOTS - 1}`);
    void d.loadPreset(slot).then(answer, (e) => answer(why(e)));
  }

  /** The picture to show (null clears), or undefined when it is not the size the target takes (that fault is told). */
  function picture(run: Run, px: unknown, width: number, height: number, target: string): Pixels | null | undefined {
    if (px === null) return null;
    const bad = pixelsProblem(px, width, height);
    if (bad) { fault(run, "size", `dropped a picture for ${target}: ${bad}`); return undefined; }
    const { data, width: w, height: h } = px as Pixels;
    return { data, width: w, height: h };
  }

  return {
    applets: list,
    ready: () => firstScan,
    sync(running) {
      if (stopped) return;
      if (!scanned) throw new Error("the Applet host syncs only once ready() has resolved");
      const next = new Map(running.map((p) => [p.id, p]));
      for (const [id, slot] of slots) {
        const p = next.get(id);
        if (p && sameAs(p) === slot.same) continue;
        halt(slot);
        slots.delete(id);
        if (!p) forgetLog(id);
      }
      const fresh = new Set(running.filter((p) => !slots.has(p.id)).map(newSlot));
      for (const slot of fresh) slots.set(slot.placement.id, slot);
      holders.clear();
      for (const slot of slots.values()) for (const place of slot.held) holders.set(place as PlaceName, slot);
      // What starts now is told its neighbours as they are, and which LEDs of its Lights are taken; what runs on is told of a
      // change to either.
      for (const slot of slots.values()) if (fresh.has(slot)) launch(slot); else { tellNeighbours(slot); tellOwn(slot); }
    },
    state(id) {
      const slot = slots.get(id);
      return slot ? { state: slot.state, error: slot.error } : { state: "missing", error: `the Applet host is not running Placement ${id}` };
    },
    restart(id) {
      const slot = slots.get(id);
      if (!slot || stopped) return;
      begin(slot);
      readAgain([slot.placement.applet]); // an Applet whose read timed out or whose Worker ended may read now
    },
    control(e) {
      const run = holders.get(placeOf(e))?.run;
      if (run && !run.stopping) run.worker.postMessage({ type: "control", event: e } satisfies ToWorker);
    },
    present(module, present) {
      for (const slot of slots.values()) {
        if (slot.run && !slot.run.stopping && slot.modules.has(module)) slot.run.worker.postMessage({ type: "present", module, present, each: d.leds?.each(module) ?? false } satisfies ToWorker);
        // A Placement that waited for a Module the Service did not know runs once that Module has been seen.
        if (present && !stopped && slot.unknown !== undefined && d.hub.modules.known(slot.unknown)) {
          begin(slot);
          say(slot, slot.state === "running" ? `started: ${module} is known now` : `${slot.state}: ${slot.error}`);
          d.tell({ type: "state", placement: slot.placement.id });
        }
      }
    },
    windowsChanged(module) {
      if (stopped) return;
      for (const slot of slots.values()) {
        if (slot.keyModule !== module || slot.keys.length === 0) continue;
        slot.surface = surfaceRect(slot.keys, d.hub.windows(module));
        if (!slot.run || slot.run.stopping) continue;
        void stopRun(slot.run); // what it showed for the old sizes goes at once, and nothing it sends from now on is shown
        launch(slot);
        say(slot, slot.state === "running" ? `started anew: the Key windows of ${module} changed` : `${slot.state}: ${slot.error}`);
      }
    },
    presetsChanged() {
      if (stopped) return;
      const presets = d.presets(), json = JSON.stringify(presets);
      if (json === presetsTold) return; // every run has it already: it was told it, or started since with it
      presetsTold = json;
      for (const slot of slots.values()) {
        if (slot.run && !slot.run.stopping) slot.run.worker.postMessage({ type: "presets", presets } satisfies ToWorker);
      }
    },
    async stop() {
      stopped = true;
      clearTimeout(rescanTimer);
      for (const t of rereadTimers) clearTimeout(t);
      rereadTimers.clear();
      for (const w of watchers.splice(0)) w.close();
      clearInterval(pingTimer);
      pingTimer = undefined;
      for (const cancel of [...reading]) cancel();
      for (const slot of slots.values()) halt(slot);
      for (const w of logWindows.values()) clearTimeout(w.timer);
      logWindows.clear();
      await Promise.all(ending);
      await firstScan; // the run folder is filled before what the host made of it is removed
      for (const path of staged.splice(0)) await rm(path, { recursive: true, force: true }).catch((e) => d.log(`applets: cannot remove ${path}: ${why(e)}`));
    },
  };
}
