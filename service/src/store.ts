// The Store: the saved state, the six Presets, the Pinned Placements and the uploaded files, kept in the state directory, or
// in memory when there is none (uploaded files then go in a temporary folder until close(), as an Applet reads one by its path).
//   state.json            the current Snapshot, saved saveDelayMs after the last change and on stop, with `loaded`: the
//                         Preset slot last loaded or saved, and whether the state has changed since. A Snapshot holds each
//                         Key's nudge (`nudge`); a file from before the nudge holds none, and reads as 0, 0 for every Key.
//                         It holds each Key module's void (`void`: black or shown); a file from before it reads as black
//   presets/<slot>.json   { name, savedAt, snapshot }
//   state.json.v1, presets/<slot>.json.v1   a state or Preset file as a Service from before Module names wrote it (version
//                         1), copied here before this Service first wrote over it, and never touched again: going back to
//                         such a Service is copying these back. What they name is kept as what any stored Snapshot names is.
//   pinned.json           { version: 1, placements }: the Pinned Placements, outside every Snapshot, written at once on each change
//   A Placement that lists an LED Place (`knob:0.2`) is written under `ledPlacements`, beside `placements`, in state.json, in
//   each Preset's snapshot and in pinned.json, with `at`, its position in the one list the two make. A Service from before
//   LED Places does not read that key, so it reads the rest as it always did where it would set a file aside for a Place
//   name it does not know. A file with no `ledPlacements` reads as before, and none is written while no Placement lists an LED.
//   modules.json          { version: 1, modules }: which Module has which Module name (its serial, and the port it was last
//                         seen on), outside every Snapshot too, written at once on each change
//   windows.json          { version: 1, windows: { "<serial>": { columns, rows } } }: the table of Key windows of each Key
//                         module that has one of its own, by the Module's serial number, outside every Snapshot too,
//                         written at once on each change. A Key module with none there uses the default table
//   settings.json         { version: 1, dark: { when, minutes, firstTouch } }: what a person chose for the Service itself
//                         (when the MasterHubs go dark), outside every Snapshot too, written at once on each change. A
//                         setting the file leaves out is its default
//   images/<sha256 of the RGB>-<width>x<height>.png   each picture once, lossless; written before any file that names it
//   files/<sha256 of the bytes>   each uploaded file once, as uploaded; a Placement's `picture` setting names one
// Every file is written under a temporary name in its directory, then renamed over the old one.
// Opening and loading only read: nothing on disk changes until tidy(), which the Service calls once it holds the port, so a
// second Service that fails at the port has touched none of the running one's files.
// Nothing a person put in images/ or files/ is removed: the clean-up removes only names the Store makes.
// Also here, so the entry point's choices can be tested without starting it: where the Service's folders are (serviceFolders),
// whether a folder is safe to load code from (unsafeFolder, which the Applet host shares), and the folder of run folders made
// ready, with those a Service that did not stop left behind removed (prepareRunFolders).
import { lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm, unlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import sharp from "sharp";
import { Arrangement, type Placement, type SettingValue } from "./arrangement";
import { LIGHT_COUNT, MAX_PRESET_NAME, NUDGE_MAX, PRESET_SLOTS, presetName, SIZES } from "./constants";
import { isNudge, type Snapshot } from "./masterhub";
import { EFFECTS, VOID_LOOKS, type Effect, type Light, type LightKind, type PresetInfo, type VoidLook } from "./messages";
import { kindOf, kindOfName, type Binding, type ModuleName } from "./modules";
import { fromRgb, type Fitted } from "./pictures";
import { DEFAULT_WINDOWS, lightPlaceOf, sameWindows, windowTable, type PlaceName, type WindowTable } from "./places";
import { darkPatch, DEFAULT_SETTINGS, type Settings } from "./settings";

export interface Store {
  /** The saved state, or null when there is none or it is unusable (then logged; tidy sets the file aside). Changes nothing on disk. */
  load(): Promise<Snapshot | null>;
  /**
   * Sets an unusable state file aside (state.json.bad, or the next free state.json.bad.<n>), and an unusable pinned.json
   * likewise; copies a state.json that names a picture that is there but cannot be used to the next free such name; and
   * removes the picture files no stored Snapshot names, and the uploaded files neither a stored Snapshot nor pinned.json
   * names. While any stored file was unusable at this start, any file set aside or copied aside is there, or a copy could not
   * be made, no picture file is removed here or by a Preset save or clear, no uploaded file is removed here, and tidy logs why
   * once. Nothing else ever removes an uploaded file.
   */
  tidy(): Promise<void>;
  /** Saves the state saveDelayMs after the last call. Never throws; a failure is logged as "could not save state: <why>". */
  save(s: Snapshot): void;
  /** Writes a pending save now and waits for it. Never throws: resolves to why the save failed, or undefined when it did not (or nothing was pending). */
  flush(): Promise<string | undefined>;
  /**
   * The Preset slot last loaded or saved, and whether the state has changed since: as state.json held it at open (none there,
   * or a file from before it was kept: no slot, nothing changed), then as last set.
   */
  loaded(): Loaded;
  /** Keeps it with the state: the next save writes it into state.json. Changes nothing on disk by itself. */
  setLoaded(v: Loaded): void;
  presets(): (PresetInfo | null)[]; // always PRESET_SLOTS long
  /** Keeps the name trimmed; rejects with a RangeError a slot outside 0 to 5 or a name presetName refuses, and writes nothing then. */
  savePreset(slot: number, name: string, s: Snapshot): Promise<PresetInfo>;
  /** null: empty or unusable. A Preset file that names a picture that is there but cannot be used is copied aside, as tidy does for state.json. */
  loadPreset(slot: number): Promise<Snapshot | null>;
  clearPreset(slot: number): Promise<void>;
  /**
   * The Pinned Placements: as read from pinned.json at open, then as last saved. None when there is no file, or when it is
   * unusable (not JSON, the wrong shape, a list the Arrangement would refuse, or an id state.json holds): that is logged at
   * open, and tidy sets the file aside. Changes nothing on disk.
   */
  pinned(): Placement[];
  /** Writes the Pinned Placements to pinned.json at once. Rejects when the disk refuses, and pinned() is then as it was. */
  savePinned(list: Placement[]): Promise<void>;
  /**
   * Which Module has which Module name: as read from modules.json at open, then as last saved. None when there is no file, or
   * when it is unusable (logged at open; tidy sets the file aside). Changes nothing on disk.
   */
  modules(): Record<ModuleName, Binding>;
  /**
   * Writes the names to modules.json at once. Never rejects: a write the disk refuses is logged, as "could not save the Module
   * names: <why>", and the next change writes them all again.
   */
  saveModules(names: Record<ModuleName, Binding>): Promise<void>;
  /**
   * The table of Key windows of each Key module that has one of its own, by the Module's serial number: as read from
   * windows.json at open, then as last saved. None when there is no file, or when it is unusable (logged at open; tidy sets
   * the file aside). A table equal to the default is none. Changes nothing on disk.
   */
  windows(): Record<string, WindowTable>;
  /**
   * Writes the tables to windows.json at once, leaving out any equal to the default. Never rejects: a write the disk refuses
   * is logged, as "could not save the Key windows: <why>", and it resolves to that why, with windows() as it was; undefined
   * when they are written.
   */
  saveWindows(tables: Record<string, WindowTable>): Promise<string | undefined>;
  /**
   * The settings: as read from settings.json at open, then as last saved. The defaults when there is no file, or when it is
   * unusable (logged at open; tidy sets the file aside). Changes nothing on disk.
   */
  settings(): Settings;
  /**
   * Writes the settings to settings.json at once. Never rejects: a write the disk refuses is logged, as "could not save the
   * settings: <why>", and it resolves to that why, with settings() as it was; undefined when they are written.
   */
  saveSettings(settings: Settings): Promise<string | undefined>;
  /** The id of every Placement the stored files hold (the state, each Preset, the Pinned), so the Service gives none of them again. */
  placementIds(): string[];
  /**
   * True when, at open, there was neither a state.json nor a pinned.json (usable or not): a first start. A store in memory
   * always is.
   */
  fresh(): boolean;
  /** Keeps an uploaded file once, named by the SHA-256 of its bytes in hex: the same bytes again are the same file. Resolves to that name. */
  putFile(bytes: Uint8Array): Promise<string>;
  /** Where a kept uploaded file lies, for an Applet to read; undefined when none of that name is kept. */
  filePath(sha: string): string | undefined;
  /** A kept uploaded file's bytes; null when none of that name is kept. */
  file(sha: string): Promise<Uint8Array | null>;
  /**
   * Called last at the Service's stop, and at a failed start. A memory store removes its temporary folder; a disk store keeps
   * every file, and drops a save still pending (a stop flushes before it). Never throws.
   */
  close(): Promise<void>;
}

/** The Preset slot (0 to 5) last loaded or saved, or null for none since (or it was cleared); and whether the state has changed since. */
export interface Loaded { slot: number | null; changed: boolean }

/** What `loaded` is when nothing has been loaded or saved. */
const NOTHING_LOADED: Loaded = { slot: null, changed: false };

// --- The Service's folders: the state directory, the configuration folder, the run folders ---

/** An XDG base directory variable's folder; undefined when it is unset, empty or relative, which the XDG spec says to ignore. */
const xdg = (v: string | undefined) => (v && isAbsolute(v) ? v : undefined);

/** `$XDG_STATE_HOME/masterhub`, else `~/.local/state/masterhub`. An empty or relative XDG_STATE_HOME counts as unset, as the XDG spec says. */
export function defaultStateDir(env: Record<string, string | undefined> = process.env): string {
  return join(xdg(env.XDG_STATE_HOME) ?? join(env.HOME || homedir(), ".local", "state"), "masterhub");
}

/**
 * Where the Service keeps and finds things, from its environment and its pid: the state directory; the configuration folder
 * (`$XDG_CONFIG_HOME/masterhub`, else `~/.config/masterhub`), handed to Applets, with Travis's own Applets in `applets/`; and
 * `runs` (`$XDG_RUNTIME_DIR/masterhub`, else `run/` in the state directory, never a folder others share such as /tmp), which
 * holds a run folder for each running Service, `run-<pid>`, this one's being `stage`. An empty or relative XDG variable counts
 * as unset.
 */
export function serviceFolders(env: Record<string, string | undefined>, pid: number): { stateDir: string; configDir: string; applets: string; runs: string; stage: string } {
  const stateDir = defaultStateDir(env);
  const configDir = join(xdg(env.XDG_CONFIG_HOME) ?? join(env.HOME || homedir(), ".config"), "masterhub");
  const runtime = xdg(env.XDG_RUNTIME_DIR);
  const runs = runtime === undefined ? join(stateDir, "run") : join(runtime, "masterhub");
  return { stateDir, configDir, applets: join(configDir, "applets"), runs, stage: join(runs, `run-${pid}`) };
}

/**
 * Why a folder the Service would load code from is not safe for it, as words to follow its path; undefined when it is. It must
 * be a folder itself, not a link to one, belong to `uid`, and be writable by nobody else: another user who could write in it
 * could put code there for the Service to run. `s` is the folder's lstat.
 */
export function unsafeFolder(s: { isDirectory(): boolean; isSymbolicLink(): boolean; uid: number; mode: number }, uid: number | undefined): string | undefined {
  if (s.isSymbolicLink()) return "is a link";
  if (!s.isDirectory()) return "is not a folder";
  if (s.uid !== uid) return `belongs to uid ${s.uid}, not to this user (uid ${uid})`;
  if ((s.mode & 0o022) !== 0) return `can be written by others than its owner (mode ${(s.mode & 0o777).toString(8)})`;
  return undefined;
}

/**
 * Makes ready the folder that holds the run folders, `runs`, before this run's own is made in it: made (0700) when it is
 * missing; one already there must be safe (see unsafeFolder). When it is not, or cannot be made, one line says why and the
 * answer is false: this run has no run folder, and every Applet loads from where it lies. When it is, the run folders left over
 * there are removed (see removeLeftoverRuns) and the answer is true. Never throws.
 */
export async function prepareRunFolders(runs: string, pid: number, log: (line: string) => void): Promise<boolean> {
  const why = (e: unknown) => (e as Error).message;
  const refuse = (problem: string) => { log(`applets: ${runs} ${problem}: no run folder is made, and every Applet loads from where it lies`); return false; };
  try {
    await mkdir(dirname(runs), { recursive: true });
    await mkdir(runs, { mode: 0o700 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") return refuse(`cannot be made (${why(e)})`);
  }
  let s;
  try { s = await lstat(runs); } catch (e) { return refuse(`cannot be read (${why(e)})`); }
  const problem = unsafeFolder(s, process.getuid?.());
  if (problem) return refuse(problem);
  await removeLeftoverRuns(runs, pid, log);
  return true;
}

/** A run folder's name: `run-<pid>` of the Service that made it. */
const RUN_FOLDER = /^run-([0-9]+)$/;

/** Whether a process of that pid is running, ours to signal or not. */
function pidRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Of the names in the run folders' folder, the run folders left over: each `run-<pid>` whose pid is not running, and the one
 * of this process's own pid, which an earlier process with the same pid left. Nothing else.
 */
export function leftoverRuns(names: string[], pid: number, running: (pid: number) => boolean): string[] {
  return names.filter((name) => {
    const m = RUN_FOLDER.exec(name);
    if (!m) return false;
    const of = Number(m[1]);
    return of === pid || !running(of);
  });
}

/**
 * Removes the leftover run folders (see leftoverRuns) from `runs`, a folder prepareRunFolders has found safe: a run folder is
 * made at start and removed at stop, so one is left over only by a Service that did not stop. A running Service's is never
 * taken, so a second Service, which fails at the port, leaves the first one's alone. Only entries of `runs` itself are removed;
 * a link is unlinked, never followed. Each removal is logged. Never throws.
 */
async function removeLeftoverRuns(runs: string, pid: number, log: (line: string) => void): Promise<void> {
  const why = (e: unknown) => (e as Error).message;
  let names: string[];
  try { names = await readdir(runs); } catch (e) { return log(`applets: cannot read ${runs}: ${why(e)}`); }
  for (const name of leftoverRuns(names, pid, pidRunning)) {
    const path = join(runs, name);
    try {
      if ((await lstat(path)).isDirectory()) await rm(path, { recursive: true }); // what lies in it is removed, and a link in it unlinked
      else await unlink(path);
      log(`applets: removed the leftover run folder ${path}`);
    } catch (e) {
      log(`applets: cannot remove the leftover run folder ${path}: ${why(e)}`);
    }
  }
}

/** `dir` undefined: everything is kept in memory and nothing touches the disk but uploaded files (see memoryStore). */
export function openStore(dir: string | undefined, o: { saveDelayMs: number; log: (line: string) => void }): Promise<Store> {
  return dir === undefined ? Promise.resolve(memoryStore()) : diskStore(dir, o);
}

/**
 * A Snapshot as it is kept on disk, version 2: everything under the name of its Module, each picture the name of its file in
 * images/, or null for black. `lights` holds each Base (one Light), Fader module (five) and Knob module (three);
 * `brightness` each Key module and Dial module; `keys` each Key module's 15 Key images and `panel` its Whole-panel image;
 * `dial` each Dial module's image; `nudge` each Key module's 15 nudges, one for each Key's hand-set image, as pairs `[x, y]`.
 * `nudge` is always written, for every Key module of the Snapshot; it is absent from a file written before the nudge, and
 * then, or where it holds no list for a Key module `keys` holds, every nudge of that Module reads as 0, 0. The version is 2
 * with it and without. `void` each Key module's void, `black` or `shown`: always written, for every Key module of the
 * Snapshot; absent from a file written before it, and then, or where it names no Key module `keys` holds, that Module's void
 * reads as black. `placements` is absent from a file written before Applets, and reads as none. Here it is every Placement
 * of the Snapshot; in the file those that list an LED Place are under `ledPlacements` (see onDisk and placementsOf).
 * `loaded` is the state's alone (a Preset's Snapshot has none), and is absent from a file written before it was kept.
 *
 * Version 1, from before a Module had a name, held one Module of each kind: `lights` and `brightness` by kind, as now, and
 * `keys`, `panel` and `dial` bare, with no name over them, and no nudge. It is read as the five Modules named by their kind.
 */
interface Stored {
  version: 2;
  lights: Record<ModuleName, Light[]>;
  brightness: Record<ModuleName, number>;
  keys: Record<ModuleName, (string | null)[]>;
  panel: Record<ModuleName, string | null>;
  dial: Record<ModuleName, string | null>;
  nudge?: Record<ModuleName, [number, number][]>;
  void?: Record<ModuleName, VoidLook>;
  placements?: Placement[];
  loaded?: Loaded;
}

/** The stored Snapshots that were read from a version 1 file: the file they came from is copied aside before it is written over. */
const readAsV1 = new WeakSet<Stored>();

interface Slot<S> { info: PresetInfo; snapshot: S }

function checkSlot(slot: number): void {
  if (!Number.isInteger(slot) || slot < 0 || slot >= PRESET_SLOTS) throw new RangeError(`slot must be an integer 0 to ${PRESET_SLOTS - 1}`);
}

function checkName(name: string): string {
  const kept = presetName(name);
  if (kept === undefined) throw new RangeError(`name must be 1 to ${MAX_PRESET_NAME} characters`);
  return kept;
}

/** Now, in ISO 8601 UTC to the second. */
const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

/** An uploaded file's name: the SHA-256 of its bytes, in lower-case hex. */
const FILE_NAME = /^[0-9a-f]{64}$/;
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

/** A queue of steps: each step a returned function is given runs once the one before it has ended, whether or not it failed. */
function oneAtATime(): <T>(step: () => Promise<T>) => Promise<T> {
  let turn: Promise<unknown> = Promise.resolve();
  return (step) => {
    const p = turn.then(step);
    turn = p.catch(() => {});
    return p;
  };
}

/**
 * Everything in memory, but uploaded files: an Applet reads its picture by path, so they go in a temporary folder of this
 * store's own, made at the first upload and removed by close().
 */
function memoryStore(): Store {
  let state: Snapshot | null = null;
  let loaded = NOTHING_LOADED;
  const slots: (Slot<Snapshot> | null)[] = Array(PRESET_SLOTS).fill(null);
  let pins: Placement[] = [];
  let names: Record<ModuleName, Binding> = {};
  let tables: Record<string, WindowTable> = {};
  let chosen: Settings = structuredClone(DEFAULT_SETTINGS);
  let folder: string | undefined, closed = false;
  const files = new Map<string, string>(); // name -> path, once the whole file is written
  const inTurn = oneAtATime(); // uploads and close, so close never removes the folder under a write
  return {
    load: async () => state,
    tidy: async () => {},
    save: (s) => { state = s; },
    flush: async () => undefined,
    loaded: () => ({ ...loaded }),
    setLoaded: (v) => { loaded = { ...v }; },
    presets: () => slots.map((p) => p && { ...p.info }),
    async savePreset(slot, name, s) {
      checkSlot(slot);
      const info = { name: checkName(name), savedAt: now() };
      slots[slot] = { info, snapshot: s };
      return { ...info };
    },
    async loadPreset(slot) { checkSlot(slot); return slots[slot]?.snapshot ?? null; },
    async clearPreset(slot) { checkSlot(slot); slots[slot] = null; },
    pinned: () => structuredClone(pins),
    async savePinned(list) { pins = structuredClone(list); },
    modules: () => structuredClone(names),
    async saveModules(b) { names = structuredClone(b); },
    windows: () => structuredClone(tables),
    async saveWindows(t) { tables = ownTables(t); return undefined; },
    settings: () => structuredClone(chosen),
    async saveSettings(v) { chosen = structuredClone(v); return undefined; },
    placementIds: () => [state?.placements ?? [], ...slots.map((p) => p?.snapshot.placements ?? []), pins].flat().map((p) => p.id),
    fresh: () => true,
    putFile(bytes) {
      const sha = sha256(bytes);
      return inTurn(async () => {
        if (closed) throw new Error("the store is closed");
        if (!files.has(sha)) {
          folder ??= await mkdtemp(join(tmpdir(), "masterhub-files-"));
          await Bun.write(join(folder, sha), bytes);
          files.set(sha, join(folder, sha));
        }
        return sha;
      });
    },
    filePath: (sha) => files.get(sha),
    async file(sha) {
      const path = files.get(sha);
      return path === undefined ? null : new Uint8Array(await readFile(path));
    },
    close: () => inTurn(async () => {
      closed = true;
      files.clear();
      if (folder !== undefined) await rm(folder, { recursive: true, force: true }).catch(() => {});
    }),
  };
}

/** The tables that are someone's own, as copies: one equal to the default is none. */
function ownTables(tables: Record<string, WindowTable>): Record<string, WindowTable> {
  return Object.fromEntries(Object.entries(tables).filter(([, t]) => !sameWindows(t, DEFAULT_WINDOWS)).map(([serial, t]) => [serial, structuredClone(t)]));
}

async function diskStore(dir: string, o: { saveDelayMs: number; log: (line: string) => void }): Promise<Store> {
  const { log } = o;
  const windowsPath = join(dir, "windows.json"), settingsPath = join(dir, "settings.json");
  const statePath = join(dir, "state.json"), pinnedPath = join(dir, "pinned.json"), modulesPath = join(dir, "modules.json"), imagesDir = join(dir, "images"), filesDir = join(dir, "files");
  const presetFile = (slot: number) => `presets/${slot}.json`;
  const pictures = pictureFiles(imagesDir);
  // The uploaded files in files/: those there at open, and each kept since. A sweep forgets those it removes.
  const kept = new Set((await readdir(filesDir).catch(() => [] as string[])).filter((f) => FILE_NAME.test(f)));
  // The stored files found unusable at this start, and the files set aside at an earlier start that are still there. While there
  // is any, no picture file is removed: those files may name some of them (see sweep).
  const unusable = new Set<string>();
  const setAsideBefore = await setAsideFiles(dir);
  const badSlots = new Set<number>(); // Preset slots whose file was unusable at start and is still in its place
  // Stored files found naming a picture that is there but cannot be used (anything but a missing file), not yet copied aside;
  // and the copies made in this run, or the files whose copy failed. While there is any copy, no picture file is removed: a
  // read that failed for a passing reason must not end in the picture's file being swept once nothing names it.
  const namesUnusable = new Set<string>();
  const copiedAside = new Set<string>(); // the stored files copied aside in this run, or whose copy failed

  // Every read and write of the directory takes its turn here, so a sweep never runs between a picture and the file that names it.
  const inTurn = oneAtATime();

  /** The stored state: null when there is none, Unusable when it cannot be used. */
  async function readState(): Promise<Stored | null | Unusable> {
    try {
      const v = await readJson(statePath);
      return v === undefined ? null : parseStored(v);
    } catch (e) {
      if (e instanceof Unusable) return e;
      throw e;
    }
  }

  async function readPreset(slot: number): Promise<Slot<Stored> | null> {
    try {
      const v = await readJson(join(dir, presetFile(slot)));
      return v === undefined ? null : parsePreset(v);
    } catch (e) {
      if (!(e instanceof Unusable)) throw e;
      log(`${presetFile(slot)} is unusable (${e.message}): that Preset slot reads as empty`);
      unusable.add(presetFile(slot));
      badSlots.add(slot);
      return null;
    }
  }

  let pinnedThere = false; // a pinned.json was there at open, usable or not
  /**
   * The Pinned Placements in pinned.json, checked beside the state's Placements as read at open: none when there is no file, or
   * when it is unusable (then logged, and set aside by tidy).
   */
  async function readPinned(): Promise<Placement[]> {
    try {
      const v = await readJson(pinnedPath);
      if (v === undefined) return [];
      pinnedThere = true;
      return parsePinned(v, stateOnDisk?.placements ?? []);
    } catch (e) {
      if (!(e instanceof Unusable)) throw e;
      pinnedThere = true;
      log(`pinned.json is unusable (${e.message}): starting with no Pinned Placements`);
      unusable.add("pinned.json");
      return [];
    }
  }

  /**
   * The Snapshot a stored one names. A picture that is missing, or does not decode to its Screen's size, is black and logged; one
   * that is there but cannot be used also marks `file` for a copy aside (see keepCopy).
   */
  async function toSnapshot(st: Stored, file: string): Promise<Snapshot> {
    const picture = async (name: string | null, size: readonly [number, number], what: string): Promise<Fitted | null> => {
      if (name === null) return null;
      try { return await pictures.read(name, size); } catch (e) {
        const err = e as NodeJS.ErrnoException;
        const missing = err.code === "ENOENT";
        log(`${file}: ${what} is black: images/${name} ${missing ? "is missing" : `cannot be used (${err.message})`}`);
        if (!missing) namesUnusable.add(file);
        return null;
      }
    };
    // A picture of a Module that is not the first of its kind is said with its Module's name.
    const of = (module: ModuleName) => (kindOf(module) === module ? "" : ` of ${module}`);
    const s: Snapshot = { lights: {}, brightness: { ...st.brightness }, keys: {}, panel: {}, dial: {}, nudge: {}, void: {}, placements: structuredClone(st.placements ?? []) };
    for (const [module, lights] of Object.entries(st.lights)) s.lights[module] = lights.map((l) => ({ ...l }));
    for (const [module, names] of Object.entries(st.keys)) {
      const keys: (Fitted | null)[] = [];
      for (const [i, name] of names.entries()) keys.push(await picture(name, SIZES.key, `the Key ${i} image${of(module)}`)); // one at a time: a file named twice is read once
      s.keys[module] = keys;
      s.nudge[module] = Array.from({ length: 15 }, () => ({ x: 0, y: 0 })); // unless the file says them, below
      s.void![module] = "black"; // likewise
    }
    Object.assign(s.void!, st.void);
    for (const [module, pairs] of Object.entries(st.nudge ?? {})) s.nudge[module] = pairs.map(([x, y]) => ({ x, y }));
    for (const [module, name] of Object.entries(st.panel)) s.panel[module] = await picture(name, SIZES.panel, `the Whole-panel image${of(module)}`);
    for (const [module, name] of Object.entries(st.dial)) s.dial[module] = await picture(name, SIZES.dial, `the Dial image${of(module)}`);
    return s;
  }

  /** The stored form of a Snapshot, its picture files written first. */
  async function toStored(s: Snapshot): Promise<Stored> {
    const name = (f: Fitted | null) => (f === null ? null : pictures.write(f));
    const st: Stored = { version: 2, lights: s.lights, brightness: s.brightness, keys: {}, panel: {}, dial: {}, nudge: {}, void: {}, placements: s.placements };
    for (const module of Object.keys(s.keys)) st.void![module] = s.void?.[module] ?? "black";
    for (const [module, nudges] of Object.entries(s.nudge)) st.nudge![module] = nudges.map(({ x, y }) => [x, y]);
    for (const [module, pictures] of Object.entries(s.keys)) {
      const keys: (string | null)[] = [];
      for (const k of pictures) keys.push(await name(k)); // one at a time: a picture in two places is written once
      st.keys[module] = keys;
    }
    for (const [module, f] of Object.entries(s.panel)) st.panel[module] = await name(f);
    for (const [module, f] of Object.entries(s.dial)) st.dial[module] = await name(f);
    return st;
  }

  // The version 1 copies there at open (state.json.v1, presets/<n>.json.v1), for what they name: their pictures and uploaded
  // files are kept as any stored Snapshot's are, so copying one back finds everything it names. One that cannot be read holds
  // every clean-up back, as a file set aside does.
  const v1Kept: Stored[] = [], v1Unreadable: string[] = [];
  for (const f of ["state.json.v1", ...Array.from({ length: PRESET_SLOTS }, (_, slot) => `${presetFile(slot)}.v1`)]) {
    try {
      const v = await readJson(join(dir, f));
      if (v !== undefined) v1Kept.push(f === "state.json.v1" ? parseStored(v) : parsePreset(v).snapshot);
    } catch (e) {
      if (!(e instanceof Unusable)) throw e;
      v1Unreadable.push(f);
    }
  }

  /**
   * Before this Service first writes over a state or Preset file that a Service from before Module names wrote (`was`, as it
   * was read): the file is copied beside itself as `<file>.v1`, flushed to the disk, and never touched again. A copy already
   * there is left as it is: it is the older one. Throws when the copy cannot be made, so the file is not written over.
   */
  async function keepV1(file: string, was: Stored | null | undefined): Promise<void> {
    if (!was || !readAsV1.has(was)) return;
    const to = `${file}.v1`;
    if (!(await Bun.file(join(dir, to)).exists())) {
      await writeAtomic(join(dir, to), await readFile(join(dir, file)));
      log(`${file} is from before Module names: kept as it was in ${to}`);
    }
    v1Kept.push(was);
    readAsV1.delete(was);
  }

  /** The first free name of `<file>.bad`, `<file>.bad.1`, `<file>.bad.2`, ..., so a file set aside earlier is never replaced. */
  async function freeBadName(file: string): Promise<string> {
    let to = `${file}.bad`;
    for (let n = 1; await Bun.file(join(dir, to)).exists(); n++) to = `${file}.bad.${n}`;
    return to;
  }

  /** Moves an unusable stored file aside to a free `.bad` name and logs where it went. A file that is already gone is no error. */
  async function setAside(file: string): Promise<void> {
    const to = await freeBadName(file);
    try { await rename(join(dir, file), join(dir, to)); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    log(`${file} set aside as ${to}`);
  }

  /** The set-aside file of `file` (`<file>.bad` or `<file>.bad.<n>`) whose bytes are `bytes`, if there is one. */
  async function sameSetAside(file: string, bytes: Uint8Array): Promise<string | undefined> {
    const sub = dirname(file) === "." ? "" : `${dirname(file)}/`;
    const pattern = new RegExp(`^${basename(file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.bad(\\.\\d+)?$`);
    const names = (await readdir(join(dir, sub)).catch(() => [] as string[])).filter((f) => pattern.test(f));
    for (const f of names.sort((a, b) => a.localeCompare(b, "en", { numeric: true }))) {
      const there = await readFile(join(dir, sub, f)).catch(() => undefined);
      if (there && Buffer.from(bytes).equals(there)) return `${sub}${f}`;
    }
    return undefined;
  }

  /**
   * A stored file that names a picture that is there but cannot be used is copied, once a run, to a free `.bad` name: the
   * guard then keeps every picture file until a person removes the copy, so the names are not lost when the file itself is
   * rewritten. The file stays in place and in use. A set-aside file with the same bytes already there is that copy, so none
   * is made again (a start with nothing saved since, a Preset loaded in a later run). A copy that fails is logged, and no
   * picture file is removed in this run.
   */
  async function keepCopy(file: string): Promise<void> {
    if (!namesUnusable.delete(file) || copiedAside.has(file)) return;
    copiedAside.add(file);
    const kept = "every picture file is kept while that copy is there";
    const to = await freeBadName(file);
    try {
      const bytes = await readFile(join(dir, file));
      const already = await sameSetAside(file, bytes);
      if (already !== undefined) {
        log(`${file} names a picture that cannot be used: already kept as ${already}; ${kept}`);
        return;
      }
      await writeAtomic(join(dir, to), bytes);
      log(`${file} names a picture that cannot be used: copied it to ${to}; ${kept}`);
    } catch (e) {
      log(`${file} names a picture that cannot be used, and could not be copied to ${to}: ${(e as Error).message}; every picture file is kept until the Service stops`);
    }
  }

  /** Before a Preset save or clear touches a slot whose file was unusable at start, that file is set aside; then the slot behaves normally. */
  async function setAsideBadSlot(slot: number): Promise<void> {
    if (!badSlots.has(slot)) return;
    await setAside(presetFile(slot));
    badSlots.delete(slot);
  }

  /**
   * Deletes every picture file in images/ that neither state.json nor a Preset names, and every temporary picture file left by
   * an interrupted write; with `files` (tidy only), every uploaded file in files/ that none of them nor pinned.json names, and
   * every temporary one. Only names the Store makes are touched: any other file or directory there is left alone. Never
   * throws: a failure is logged.
   */
  async function sweep({ files = false } = {}): Promise<void> {
    // Nothing is removed while a stored file was unusable at this start, while any file set aside or copied aside
    // (state.json.bad, presets/<n>.json.bad, pinned.json.bad, or a numbered one) is there, or while a copy aside failed in this
    // run: the pictures and files they name are kept. A person who has finished with the .bad file deletes it, and clean-up
    // resumes at the next start.
    if (unusable.size > 0 || setAsideBefore.length > 0 || copiedAside.size > 0 || v1Unreadable.length > 0) return;
    const stored = [stateOnDisk, ...slots.map((p) => p?.snapshot ?? null), ...v1Kept].filter((st): st is Stored => st !== null);
    await removeUnnamed(imagesDir, storeMade, new Set(stored.flatMap(namesIn)), (f) => pictures.forget(f), "pictures");
    if (files) await removeUnnamed(filesDir, uploadMade, new Set([...stored.flatMap(filesIn), ...filesOf(pinnedOnDisk)]), (f) => kept.delete(f), "uploaded files");
  }

  /** Deletes each file in `from` with a name the Store makes (`made`) that is not `named`, and `forget`s it. Never throws: a failure is logged. */
  async function removeUnnamed(from: string, made: (f: string) => boolean, named: Set<string>, forget: (f: string) => void, what: string): Promise<void> {
    try {
      const entries = await readdir(from, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return []; throw e; });
      for (const e of entries) {
        const f = e.name;
        if (!e.isFile() || !made(f) || named.has(f)) continue;
        await rm(join(from, f), { force: true });
        forget(f);
      }
    } catch (e) {
      log(`could not remove unused ${what}: ${(e as Error).message}`);
    }
  }

  let modulesUnusable = false; // modules.json was there and could not be used: tidy sets it aside
  /** The names in modules.json: none when there is no file, or when it is unusable (then logged, and set aside by tidy). */
  async function readModules(): Promise<Record<ModuleName, Binding>> {
    try {
      const v = await readJson(modulesPath);
      return v === undefined ? {} : parseModules(v);
    } catch (e) {
      if (!(e instanceof Unusable)) throw e;
      log(`modules.json is unusable (${e.message}): every Module is named afresh, in the order it is seen`);
      modulesUnusable = true;
      return {};
    }
  }
  let modulesOnDisk = await readModules();

  let windowsUnusable = false; // windows.json was there and could not be used: tidy sets it aside
  /** The tables in windows.json: none when there is no file, or when it is unusable (then logged, and set aside by tidy). */
  async function readWindows(): Promise<Record<string, WindowTable>> {
    try {
      const v = await readJson(windowsPath);
      return v === undefined ? {} : parseWindows(v);
    } catch (e) {
      if (!(e instanceof Unusable)) throw e;
      log(`windows.json is unusable (${e.message}): every Key module uses the default windows`);
      windowsUnusable = true;
      return {};
    }
  }
  let windowsOnDisk = await readWindows();

  let settingsUnusable = false; // settings.json was there and could not be used: tidy sets it aside
  /** The settings in settings.json: the defaults when there is no file, or when it is unusable (then logged, and set aside by tidy). */
  async function readSettings(): Promise<Settings> {
    try {
      const v = await readJson(settingsPath);
      return v === undefined ? structuredClone(DEFAULT_SETTINGS) : parseSettings(v);
    } catch (e) {
      if (!(e instanceof Unusable)) throw e;
      log(`settings.json is unusable (${e.message}): the default settings are used`);
      settingsUnusable = true;
      return structuredClone(DEFAULT_SETTINGS);
    }
  }
  let settingsOnDisk = await readSettings();

  const opened = await readState();
  if (opened instanceof Unusable) unusable.add("state.json");
  let stateOnDisk = opened instanceof Unusable ? null : opened; // the state.json on disk, for what it names
  let loaded = stateOnDisk?.loaded ?? NOTHING_LOADED; // written with the next save
  const slots: (Slot<Stored> | null)[] = [];
  for (let slot = 0; slot < PRESET_SLOTS; slot++) slots.push(await readPreset(slot));
  let pinnedOnDisk = await readPinned(); // the pinned.json on disk, for what it names
  const fresh = opened === null && !pinnedThere; // readState gives null only when there is no state.json

  let pending: Snapshot | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failing: string | undefined; // why the last save failed: not logged again until a save succeeds

  /** Writes the pending save, if any. Resolves to why it failed, or undefined. */
  const writePending = () => inTurn(async (): Promise<string | undefined> => {
    const s = pending;
    if (!s) return undefined;
    pending = undefined;
    try {
      const stored: Stored = { ...(await toStored(s)), loaded: { ...loaded } };
      await keepV1("state.json", stateOnDisk);
      await writeAtomic(statePath, json(onDisk(stored)));
      stateOnDisk = stored;
      failing = undefined;
      return undefined;
    } catch (e) {
      pending ??= s; // tried again by the next save or flush
      const err = e as NodeJS.ErrnoException, why = err.code ?? err.message;
      if (why !== failing) log(`could not save state: ${err.message}`);
      failing = why;
      return err.message;
    }
  });

  return {
    load: () => inTurn(async () => {
      const st = await readState();
      if (st === null) return null;
      if (st instanceof Unusable) {
        log(`state.json is unusable (${st.message}): starting from defaults`);
        unusable.add("state.json");
        stateOnDisk = null;
        return null;
      }
      stateOnDisk = st;
      return toSnapshot(st, "state.json");
    }),
    tidy: () => inTurn(async () => {
      const reasons: string[] = [];
      if (unusable.size > 0) reasons.push(`${[...unusable].join(", ")} ${unusable.size === 1 ? "was" : "were"} unusable`);
      if (setAsideBefore.length > 0) reasons.push(`${setAsideBefore.join(", ")} ${setAsideBefore.length === 1 ? "is" : "are"} there`);
      if (v1Unreadable.length > 0) reasons.push(`${v1Unreadable.join(", ")} cannot be read`);
      for (const file of ["state.json", "pinned.json"]) {
        if (!unusable.has(file)) continue;
        try { await setAside(file); } catch (e) { log(`could not set ${file} aside: ${(e as Error).message}`); }
      }
      // modules.json names no picture and no file, so one set aside holds no clean-up back.
      if (modulesUnusable) { try { await setAside("modules.json"); modulesUnusable = false; } catch (e) { log(`could not set modules.json aside: ${(e as Error).message}`); } }
      // Nor does windows.json.
      if (windowsUnusable) { try { await setAside("windows.json"); windowsUnusable = false; } catch (e) { log(`could not set windows.json aside: ${(e as Error).message}`); } }
      // Nor does settings.json.
      if (settingsUnusable) { try { await setAside("settings.json"); settingsUnusable = false; } catch (e) { log(`could not set settings.json aside: ${(e as Error).message}`); } }
      await keepCopy("state.json"); // only when load() found it naming a picture that is there but cannot be used
      if (reasons.length > 0) log(`kept every picture and uploaded file: ${reasons.join("; ")}`);
      await sweep({ files: true });
    }),
    save(s) {
      pending = s;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = undefined; void writePending(); }, o.saveDelayMs);
    },
    flush() {
      clearTimeout(timer);
      timer = undefined;
      return writePending();
    },
    loaded: () => ({ ...loaded }),
    setLoaded(v) { loaded = { ...v }; },
    presets: () => slots.map((p) => p && { ...p.info }),
    async savePreset(slot, name, s) {
      checkSlot(slot);
      const kept = checkName(name);
      return inTurn(async () => {
        await setAsideBadSlot(slot);
        const snapshot = await toStored(s);
        const info: PresetInfo = { name: kept, savedAt: now() };
        await keepV1(presetFile(slot), slots[slot]?.snapshot);
        await writeAtomic(join(dir, presetFile(slot)), json({ ...info, snapshot: onDisk(snapshot) }));
        slots[slot] = { info, snapshot };
        await sweep();
        return { ...info };
      });
    },
    async loadPreset(slot) {
      checkSlot(slot);
      return inTurn(async () => {
        const p = slots[slot];
        if (!p) return null;
        const s = await toSnapshot(p.snapshot, presetFile(slot));
        await keepCopy(presetFile(slot)); // in the same turn, so no sweep runs before the copy is there
        return s;
      });
    },
    async clearPreset(slot) {
      checkSlot(slot);
      return inTurn(async () => {
        await setAsideBadSlot(slot);
        await rm(join(dir, presetFile(slot)), { force: true });
        slots[slot] = null;
        await sweep();
      });
    },
    pinned: () => structuredClone(pinnedOnDisk),
    savePinned(list) {
      const placements = structuredClone(list);
      return inTurn(async () => {
        await writeAtomic(pinnedPath, json(onDisk({ version: 1, placements })));
        pinnedOnDisk = placements;
      });
    },
    modules: () => structuredClone(modulesOnDisk),
    saveModules(b) {
      const modules = structuredClone(b);
      return inTurn(async () => {
        try {
          await writeAtomic(modulesPath, json({ version: 1, modules }));
          modulesOnDisk = modules;
        } catch (e) {
          log(`could not save the Module names: ${(e as Error).message}`);
        }
      });
    },
    windows: () => structuredClone(windowsOnDisk),
    saveWindows(t) {
      const windows = ownTables(t);
      return inTurn(async () => {
        try {
          await writeAtomic(windowsPath, json({ version: 1, windows }));
          windowsOnDisk = windows;
          return undefined;
        } catch (e) {
          const why = (e as Error).message;
          log(`could not save the Key windows: ${why}`);
          return why;
        }
      });
    },
    settings: () => structuredClone(settingsOnDisk),
    saveSettings(v) {
      const settings = structuredClone(v);
      return inTurn(async () => {
        try {
          await writeAtomic(settingsPath, json({ version: 1, ...settings }));
          settingsOnDisk = settings;
          return undefined;
        } catch (e) {
          const why = (e as Error).message;
          log(`could not save the settings: ${why}`);
          return why;
        }
      });
    },
    placementIds: () => [stateOnDisk?.placements ?? [], ...slots.map((p) => p?.snapshot.placements ?? []), pinnedOnDisk].flat().map((p) => p.id),
    fresh: () => fresh,
    putFile(bytes) {
      const sha = sha256(bytes);
      return inTurn(async () => {
        const path = join(filesDir, sha);
        if (!(await Bun.file(path).exists())) await writeAtomic(path, bytes);
        kept.add(sha);
        return sha;
      });
    },
    filePath: (sha) => (FILE_NAME.test(sha) && kept.has(sha) ? join(filesDir, sha) : undefined),
    async file(sha) {
      if (!FILE_NAME.test(sha) || !kept.has(sha)) return null;
      try { return new Uint8Array(await readFile(join(filesDir, sha))); } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    close: async () => {
      // A stop has flushed first, so this drops nothing there; a failed start's pending save is dropped, as its exit would drop it.
      clearTimeout(timer);
      timer = undefined;
      pending = undefined;
    },
  };
}

// --- Picture files ---

const PICTURE_NAME = /^[0-9a-f]{64}-[1-9]\d{0,3}x[1-9]\d{0,3}\.png$/;

/** A name the Store makes in images/: a picture file, or the temporary file it is written under (see writeAtomic). */
const storeMade = (f: string) => PICTURE_NAME.test(f) || (f.endsWith(".tmp") && PICTURE_NAME.test(f.slice(0, -".tmp".length)));
/** A name the Store makes in files/: an uploaded file, or the temporary file it is written under. */
const uploadMade = (f: string) => FILE_NAME.test(f) || (f.endsWith(".tmp") && FILE_NAME.test(f.slice(0, -".tmp".length)));

/** The picture files a stored Snapshot names. */
const namesIn = (st: Stored): string[] => [...Object.values(st.keys).flat(), ...Object.values(st.panel), ...Object.values(st.dial)].filter((n): n is string => n !== null);
/** The uploaded files these Placements name: every `{ file }` among their settings. */
const filesOf = (placements: Placement[]): string[] =>
  placements.flatMap((p) => Object.values(p.settings).flatMap((v) => (typeof v === "object" ? [v.file] : [])));
/** The uploaded files a stored Snapshot names. */
const filesIn = (st: Stored): string[] => filesOf(st.placements ?? []);

/**
 * The picture files in `dir`, each named by the SHA-256 of its RGB and its size. A picture once read or written is known by its
 * name while it is held anywhere, so the same file comes back as the same Fitted and a restore sees no change in it.
 */
function pictureFiles(dir: string) {
  const names = new WeakMap<Fitted, string>();
  const known = new Map<string, WeakRef<Fitted>>();
  const remember = (f: Fitted, name: string): Fitted => { names.set(f, name); known.set(name, new WeakRef(f)); return f; };
  return {
    /**
     * Writes the picture's file unless it is there already; returns its name. The picture is known by that name from now on,
     * even after a sweep forgot it, so the next read of the file is this same picture and a restore sees no change in it.
     */
    async write(f: Fitted): Promise<string> {
      const name = names.get(f) ?? `${new Bun.CryptoHasher("sha256").update(f.rgb).digest("hex")}-${f.width}x${f.height}.png`;
      remember(f, name);
      const path = join(dir, name);
      if (!(await Bun.file(path).exists())) await writeAtomic(path, await sharp(f.rgb, { raw: { width: f.width, height: f.height, channels: 3 } }).png().toBuffer());
      return name;
    },
    /** The picture in that file, which must be width x height; throws when it is missing or is not. */
    async read(name: string, [width, height]: readonly [number, number]): Promise<Fitted> {
      const held = known.get(name)?.deref();
      if (held) {
        if (held.width !== width || held.height !== height) throw new Error(`it is ${held.width}x${held.height}, not ${width}x${height}`);
        return held;
      }
      const bytes = await readFile(join(dir, name));
      const { data, info } = await sharp(bytes, { limitInputPixels: width * height }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      if (info.width !== width || info.height !== height || info.channels !== 3) throw new Error(`it is ${info.width}x${info.height}, not ${width}x${height}`);
      return remember(await fromRgb(new Uint8Array(data.buffer, data.byteOffset, data.length), width, height), name);
    },
    /** Its file is gone. */
    forget(name: string): void { known.delete(name); },
  };
}

// --- Files ---

const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

/** The files set aside in `dir` (state.json.bad, pinned.json.bad, presets/<n>.json.bad, and their numbered successors), as paths under it, in order. */
async function setAsideFiles(dir: string): Promise<string[]> {
  const found = async (sub: string, pattern: RegExp) => (await readdir(join(dir, sub)).catch(() => [] as string[]))
    .filter((f) => pattern.test(f))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((f) => (sub ? `${sub}/${f}` : f));
  return [...(await found("", /^(state|pinned)\.json\.bad(\.\d+)?$/)), ...(await found("presets", /^\d+\.json\.bad(\.\d+)?$/))];
}

/** Writes under a temporary name beside the file, flushed to the disk, then renames it over the file: a reader sees the old file or the new one, never part of one. */
async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  try {
    const fh = await open(tmp, "w");
    try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

// --- Reading and checking ---

/** A file that cannot be used: unreadable, not JSON, or the wrong shape. The message says why. */
class Unusable extends Error {}

function fail(why: string): never { throw new Unusable(why); }

/** The parsed file, or undefined when there is none. */
async function readJson(path: string): Promise<unknown> {
  let text: string;
  try { text = await readFile(path, "utf8"); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    fail((e as Error).message);
  }
  try { return JSON.parse(text); } catch { fail("not JSON"); }
}

function record(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(`${what} is not an object`);
  return v as Record<string, unknown>;
}

function level(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 100) fail(`${what} is not an integer 1 to 100`);
  return v;
}

function pictureName(v: unknown, what: string): string | null {
  if (v !== null && (typeof v !== "string" || !PICTURE_NAME.test(v))) fail(`${what} is not a picture file name or null`);
  return v;
}

/** The Lights kept under a Module's name: as many as a Module of its kind has. */
function lightList(lights: Record<string, unknown>, module: ModuleName): Light[] {
  const list = lights[module], n = LIGHT_COUNT[kindOfName(module) as LightKind];
  if (!Array.isArray(list) || list.length !== n) fail(`lights.${module} is not ${n} Light${n === 1 ? "" : "s"}`);
  return list.map((l, i) => {
    const what = `lights.${module}[${i}]`, x = record(l, what);
    if (typeof x.colour !== "string" || !/^#[0-9a-fA-F]{6}$/.test(x.colour)) fail(`${what}.colour is not #rrggbb`);
    if (typeof x.effect !== "string" || !(EFFECTS as readonly string[]).includes(x.effect)) fail(`${what}.effect is not an Effect`);
    return { colour: x.colour.toLowerCase(), brightness: level(x.brightness, `${what}.brightness`), effect: x.effect as Effect };
  });
}

/** A setting's value as kept: text, a number, true or false, or `{ file }` naming an uploaded file. */
function settingValue(v: unknown, what: string): SettingValue {
  if (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return v;
  const one = typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === 1;
  const file = one ? (v as { file?: unknown }).file : undefined;
  if (typeof file !== "string" || !FILE_NAME.test(file)) fail(`${what} is not text, a number, true or false, or { file } naming an uploaded file`);
  return { file };
}

function placement(v: unknown, what: string): Placement {
  const x = record(v, what);
  if (typeof x.id !== "string" || x.id === "") fail(`${what}.id is not a Placement's id`);
  if (typeof x.applet !== "string" || x.applet === "") fail(`${what}.applet is not an Applet's id`);
  if (!Array.isArray(x.places) || !x.places.every((p) => typeof p === "string")) fail(`${what}.places is not a list of Places`);
  const given = record(x.settings, `${what}.settings`), settings: Record<string, SettingValue> = {};
  for (const [key, s] of Object.entries(given)) settings[key] = settingValue(s, `${what}.settings.${key}`);
  if (typeof x.pinned !== "boolean") fail(`${what}.pinned is not true or false`);
  return { id: x.id, applet: x.applet, places: [...x.places] as PlaceName[], settings, pinned: x.pinned }; // each a Place: see placementList, parsePinned
}

const listsLed = (p: Placement) => p.places.some((x) => lightPlaceOf(x) !== undefined);

/**
 * What is written for something that holds `placements`: those that list no LED Place stay under `placements`, in order, and
 * the others go under `ledPlacements`, each with `at`, its position in the one list. With none of those the key is left
 * out, and the file is what it always was.
 */
function onDisk<T extends { placements?: Placement[] }>(o: T): T & { ledPlacements?: (Placement & { at: number })[] } {
  const all = o.placements ?? [];
  if (!all.some(listsLed)) return o;
  return { ...o, placements: all.filter((p) => !listsLed(p)), ledPlacements: all.flatMap((p, at) => (listsLed(p) ? [{ ...p, at }] : [])) };
}

/**
 * The one list `placements` and `ledPlacements` make, each checked for shape. An entry of `ledPlacements` must list an LED
 * Place, and goes where its `at` says: a whole number, 0 or more; with none, or one past the end (an older Service has
 * written `placements` over since), it goes last. Either key may be absent.
 */
function placementsOf(o: Record<string, unknown>): Placement[] {
  if (o.placements !== undefined && !Array.isArray(o.placements)) fail("placements is not a list");
  const list = ((o.placements as unknown[] | undefined) ?? []).map((p, i) => placement(p, `placements[${i}]`));
  if (o.ledPlacements === undefined) return list;
  if (!Array.isArray(o.ledPlacements)) fail("ledPlacements is not a list");
  const leds = o.ledPlacements.map((v, i) => {
    const what = `ledPlacements[${i}]`, p = placement(v, what), at = (v as { at?: unknown }).at;
    if (at !== undefined && (typeof at !== "number" || !Number.isInteger(at) || at < 0)) fail(`${what}.at is not a whole number, 0 or more`);
    if (!listsLed(p)) fail(`${what} lists no LED Place`);
    return { p, at: at ?? Infinity };
  });
  for (const { p, at } of leds.sort((a, b) => a.at - b.at)) list.splice(Math.min(at, list.length), 0, p); // a stable sort: those with no place keep their order
  return list;
}

/**
 * The Placements of a stored Snapshot. Each is checked for shape, and the list as the Arrangement checks a list it restores
 * (each Place a Place, none twice, no two Placements on one Place, no id twice, none Pinned): a list it would refuse makes
 * the file unusable, so a usable one always restores.
 */
function placementList(o: Record<string, unknown>): Placement[] {
  const list = placementsOf(o);
  try { new Arrangement().restoreUnpinned(list); } catch (e) { fail(`placements: ${(e as Error).message}`); }
  return list;
}

/**
 * The Placements of pinned.json. Each is checked for shape, and the list as the Arrangement checks a Pinned set it restores
 * beside `unpinned` (the state's Placements): each Place a Place, none twice, no two Placements on one Place, no id twice or
 * shared with `unpinned`, each Pinned. A list it would refuse makes the file unusable, so a usable one always restores.
 */
function parsePinned(v: unknown, unpinned: Placement[]): Placement[] {
  const o = record(v, "the file");
  if (o.version !== 1) fail("version is not 1");
  if (!Array.isArray(o.placements)) fail("placements is not a list");
  const list = placementsOf(o);
  const check = new Arrangement();
  check.restoreUnpinned(unpinned); // a list placementList took, so it is restored
  try { check.restorePinned(list); } catch (e) { fail(`placements: ${(e as Error).message}`); }
  return list;
}

/** The names of modules.json: each a Module name, bound to a serial (or null) and the port it was last seen on (or null). */
function parseModules(v: unknown): Record<ModuleName, Binding> {
  const o = record(v, "the file");
  if (o.version !== 1) fail("version is not 1");
  const out: Record<ModuleName, Binding> = {};
  for (const [name, b] of Object.entries(record(o.modules, "modules"))) {
    if (!kindOf(name)) fail(`${name} is not a Module name`);
    const x = record(b, `modules.${name}`);
    for (const key of ["serial", "port"] as const) if (x[key] !== null && (typeof x[key] !== "string" || x[key] === "")) fail(`modules.${name}.${key} is not text or null`);
    out[name] = { serial: x.serial as string | null, port: x.port as string | null };
  }
  return out;
}

/** The settings of settings.json: each by the rule a `settings` write keeps; one the file leaves out is its default. */
function parseSettings(v: unknown): Settings {
  const o = record(v, "the file");
  if (o.version !== 1) fail("version is not 1");
  const dark = darkPatch(o.dark === undefined ? {} : record(o.dark, "dark"));
  if (typeof dark === "string") fail(dark);
  return { dark: { ...DEFAULT_SETTINGS.dark, ...dark } };
}

/** The tables of windows.json: each under a serial, and a table by the rules a `windows` write keeps; one equal to the default is left out. */
function parseWindows(v: unknown): Record<string, WindowTable> {
  const o = record(v, "the file");
  if (o.version !== 1) fail("version is not 1");
  const out: Record<string, WindowTable> = Object.create(null); // a serial may be any text, a name every object has (`__proto__`) too
  for (const [serial, t] of Object.entries(record(o.windows, "windows"))) {
    if (serial === "") fail("a table is kept under no serial");
    const x = record(t, `windows.${serial}`);
    const table = windowTable(x.columns, x.rows);
    if (typeof table === "string") fail(`windows.${serial}: ${table}`);
    out[serial] = table;
  }
  return ownTables(out);
}

/** A Key module's 15 Key images, as picture file names. */
function keyList(v: unknown, what: string): (string | null)[] {
  if (!Array.isArray(v) || v.length !== 15) fail(`${what} is not 15 Keys`);
  return v.map((k, i) => pictureName(k, `${what}[${i}]`));
}

/** A Key module's 15 nudges, as pairs `[x, y]` of whole numbers from -NUDGE_MAX to NUDGE_MAX. */
function nudgeList(v: unknown, what: string): [number, number][] {
  if (!Array.isArray(v) || v.length !== 15) fail(`${what} is not 15 pairs`);
  return v.map((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || !isNudge(p[0]) || !isNudge(p[1])) fail(`${what}[${i}] is not two whole numbers from -${NUDGE_MAX} to ${NUDGE_MAX}`);
    return [p[0], p[1]];
  });
}

/**
 * Checks the whole shape of a stored Snapshot; any failure makes it unusable. A version 1 Snapshot is checked as it always
 * was, and comes back in the version 2 shape, as the five Modules named by their kind; it is marked as read from version 1.
 */
function parseStored(v: unknown): Stored {
  const o = record(v, "the snapshot");
  if (o.version !== 1 && o.version !== 2) fail("version is not 1 or 2");
  const lights = record(o.lights, "lights"), brightness = record(o.brightness, "brightness");
  const rest = {
    placements: placementList(o),
    ...(o.loaded === undefined ? {} : { loaded: loadedValue(o.loaded) }),
  };
  if (o.version === 1) {
    const st: Stored = {
      version: 2,
      lights: { base: lightList(lights, "base"), fader: lightList(lights, "fader"), knob: lightList(lights, "knob") },
      brightness: { key: level(brightness.key, "brightness.key"), dial: level(brightness.dial, "brightness.dial") },
      keys: { key: keyList(o.keys, "keys") },
      panel: { key: pictureName(o.panel, "panel") },
      dial: { dial: pictureName(o.dial, "dial") },
      ...rest,
    };
    readAsV1.add(st);
    return st;
  }
  // Version 2: each part holds the Modules of the kinds that have it, by name; a name of another kind makes the file unusable.
  const st: Stored = { version: 2, lights: {}, brightness: {}, keys: {}, panel: {}, dial: {}, ...rest };
  const named = (part: Record<string, unknown>, what: string, kinds: string[]) => Object.keys(part).map((module) => {
    if (!kinds.includes(kindOf(module) ?? "")) fail(`${what}.${module} is not under the name of a ${kinds.map((k) => (k === "base" ? "Base" : `${k[0].toUpperCase()}${k.slice(1)} module`)).join(" or ")}`);
    return module;
  });
  for (const module of named(lights, "lights", ["base", "fader", "knob"])) st.lights[module] = lightList(lights, module);
  for (const module of named(brightness, "brightness", ["key", "dial"])) st.brightness[module] = level(brightness[module], `brightness.${module}`);
  const keys = record(o.keys, "keys"), panel = record(o.panel, "panel"), dial = record(o.dial, "dial");
  for (const module of named(keys, "keys", ["key"])) st.keys[module] = keyList(keys[module], `keys.${module}`);
  for (const module of named(panel, "panel", ["key"])) st.panel[module] = pictureName(panel[module], `panel.${module}`);
  for (const module of named(dial, "dial", ["dial"])) st.dial[module] = pictureName(dial[module], `dial.${module}`);
  // Absent in a file from before the nudge: every nudge is 0, 0 (see toSnapshot). Anything else there must be right.
  if (o.nudge !== undefined) {
    const nudge = record(o.nudge, "nudge");
    st.nudge = {};
    for (const module of named(nudge, "nudge", ["key"])) st.nudge[module] = nudgeList(nudge[module], `nudge.${module}`);
  }
  // Absent in a file from before the void: every Key module's is black (see toSnapshot). Anything else there must be right.
  if (o.void !== undefined) {
    const voids = record(o.void, "void");
    st.void = {};
    for (const module of named(voids, "void", ["key"])) {
      if (!(VOID_LOOKS as readonly unknown[]).includes(voids[module])) fail(`void.${module} is not black or shown`);
      st.void[module] = voids[module] as VoidLook;
    }
  }
  return st;
}

/** `loaded` as state.json keeps it: `slot` null or 0 to 5, `changed` true or false. */
function loadedValue(v: unknown): Loaded {
  const x = record(v, "loaded");
  if (x.slot !== null && (typeof x.slot !== "number" || !Number.isInteger(x.slot) || x.slot < 0 || x.slot >= PRESET_SLOTS)) fail(`loaded.slot is not null or an integer 0 to ${PRESET_SLOTS - 1}`);
  if (typeof x.changed !== "boolean") fail("loaded.changed is not true or false");
  return { slot: x.slot as number | null, changed: x.changed };
}

function parsePreset(v: unknown): Slot<Stored> {
  const o = record(v, "the file");
  if (typeof o.name !== "string" || o.name.length === 0) fail("name is not a non-empty string");
  if (typeof o.savedAt !== "string" || Number.isNaN(Date.parse(o.savedAt))) fail("savedAt is not a date");
  return { info: { name: o.name, savedAt: o.savedAt }, snapshot: parseStored(o.snapshot) };
}
