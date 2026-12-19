// The Service: binds the port, starts the Transport, joins every Module, runs the Arrangement's Applets, and hands back on stop.
import { fileURLToPath } from "node:url";
import { checkSettings, type AppletInfo } from "./applets/definitions";
import { createAppletHost } from "./applets/host";
import { Arrangement, type Placement } from "./arrangement";
import { SIZES, TIMINGS, wakeAtStopMs, type Timings } from "./constants";
import { createDark } from "./dark";
import { readDisplays } from "./displays";
import { History, type StepWords } from "./history";
import { monotonicMs, sharedClock } from "./clock";
import { createLink } from "./leds/link";
import { createLeds, type Leds } from "./leds/show";
import { createLifecycle, type Lifecycle } from "./lifecycle";
import type { DarkMessage, DarkWrite, FileHeader, Hello, HistoryMessage, ImageEcho, ImageHeader, LightEcho, LightWrite, ModuleWrite, NudgeEcho, NudgeWrite, PlacementEcho, PlacementInfo, PlacementWrite, PlaceWrite, PresetEcho, PresetWrite, ProbeEcho, ProbeWrite, ScreenEcho, ScreenWrite, SettingsEcho, SettingsWrite, SimulateWrite, UndoWrite, WindowsEcho, WindowsWrite } from "./messages";
import { MasterHub, parseBinary, parseWrite, type HandSet, type Snapshot } from "./masterhub";
import { hasLights, kindOf, Modules, spoken, type ModuleName } from "./modules";
import { createOutput } from "./output";
import { BadImage, TooManyPixels, fit, type Fitted } from "./pictures";
import { DEFAULT_WINDOWS, fits, lightPlaceOf, parsePlace, PLACES, type PlaceName, type Range, type WindowTable } from "./places";
import type { ResumeWatch } from "./resume";
import { serve, type Client } from "./server";
import { withPatch, type Settings } from "./settings";
import { imageWords, lightWords, nudgeWords, placementWords, presetWords, screenWords, type ScreenLook } from "./steps";
import type { Hand } from "./simulated/hand";
import { createShown, type Shown } from "./shown";
import { usableSleepClock } from "./sleep-clock";
import { openStore, type Loaded } from "./store";
import type { Transport } from "./transport/types";

export interface ServiceOptions {
  transport: Transport;
  port: number;
  timings?: Partial<Timings>;
  log?: (line: string) => void;
  stateDir?: string; // where the state is saved and read at start; absent: nothing is read or written
  resume?: ResumeWatch; // how the Service hears that the computer woke from sleep; absent: it never does
  sleptMs?: () => number; // the kernel's time slept, read by the joins and the resume watch (default: sleep-clock.ts); tests move it on
  /**
   * The Applet folders: the built-ins (default: service/applets); the worked examples, read after the built-ins (default:
   * service/examples/applets; `false`: none), one with a built-in's id left out; and the person's own, whose Applets replace
   * built-ins and examples of the same id (default: none), which is watched. `stage`: a run folder the Applets load from, made
   * (0700) and filled at start and removed at stop, so the running Service never follows the checkout; one already there that
   * holds anything, or that is a link, another user's or writable by others, is left as it is, and everything loads from where
   * it lies (default: none, everything loads from where it lies). `watchBuiltin`: the built-ins and the examples load from
   * their own folders and are watched too, for building and testing them (default: false).
   */
  applets?: { builtin?: string; examples?: string | false; own?: string; stage?: string; watchBuiltin?: boolean };
  /**
   * The folder where the kernel says each display connector's power state (/sys/class/drm on Linux; see displays.ts), which
   * `dark.when: "display"` follows. Only ever read. Absent: the displays' state is unknown, and `display` behaves as `idle`.
   */
  displays?: string;
  /** Handed to every Applet as ctx.configDir. */
  configDir?: string;
  /**
   * The hand on a simulated MasterHub, whose Transport (`transport`) is then that simulation (src/simulated/): the `hello`
   * says `simulated: true`, and `simulate` messages operate its Controls and plug its Modules in and out through this hand.
   * Absent (the real Service): `simulate` is refused, `not-simulated`.
   */
  simulated?: Hand;
}

/** The built-in Applets, beside the Service's source, and the worked examples. */
const BUILTIN_APPLETS = fileURLToPath(new URL("../applets", import.meta.url));
const EXAMPLE_APPLETS = fileURLToPath(new URL("../examples/applets", import.meta.url));

export interface RunningService {
  hostname: string;
  port: number;
  stop(): Promise<void>; // idempotent
  /** What each LED shows (leds/show.ts): the layer itself, for a test or a tool in this process. Applets reach it through the host. */
  leds: Leds;
}

/**
 * The `placement` messages that bring Clients from what they were last told (`told`: Placement id to its PlacementInfo as
 * JSON, brought up to date here) to the Placements in force now: `removed` for each that is gone, a full `placement` for each
 * whose info differs. With `answer.named`, the Placements a write named are echoed even when nothing changed, so every
 * accepted write is answered; a pin or unpin names two, the id it was sent and the new id it answers with. `all` goes to every
 * Client; `writer` is the writer's copy, in which only the named Placements' echoes carry the write's id, so `id` keeps its
 * one meaning however many Placements one write changes. A restore (an undo, a redo, a Preset load) names no Placement: every
 * echo on its writer's copy carries its id, as its other echoes do.
 */
export function placementEchoes(
  told: Map<string, string>, now: PlacementInfo[], answer?: { id?: string; named?: string[] },
): { all: PlacementEcho[]; writer: PlacementEcho[] } {
  const named = answer?.named;
  const all: PlacementEcho[] = [];
  for (const id of told.keys()) {
    if (now.some((p) => p.placement === id)) continue;
    told.delete(id);
    all.push({ type: "placement", placement: id, removed: true });
  }
  for (const info of now) {
    const json = JSON.stringify(info);
    if (told.get(info.placement) === json && !named?.includes(info.placement)) continue;
    told.set(info.placement, json);
    all.push({ type: "placement", ...info });
  }
  const id = answer?.id;
  const writer = id === undefined ? all : all.map((e) => (named === undefined || named.includes(e.placement) ? { ...e, id } : e));
  return { all, writer };
}

/** The ranges of a table of Key windows as a log line says them: `1-80, 101-180`. */
const said = (ranges: readonly Range[]) => ranges.map(([first, last]) => `${first}-${last}`).join(", ");

/** Waits for `p`, but no longer than `ms`; never rejects. */
async function atMost(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([p, new Promise<void>((r) => { timer = setTimeout(r, ms); })]).catch(() => {});
  clearTimeout(timer);
}

/** True when two lists hold the same Placements, in any order: the same ids, each with the same Applet, Places, settings (in any key order) and pin. */
function samePlacements(a: Placement[], b: Placement[]): boolean {
  const one = (p: Placement) => JSON.stringify([p.id, p.applet, p.places, Object.keys(p.settings).sort().map((k) => [k, p.settings[k]]), p.pinned]);
  const key = (list: Placement[]) => JSON.stringify(list.map(one).sort());
  return key(a) === key(b);
}

/** A Screen's hand-set values in a look: its brightness, and for a Key module its void (black where the look holds none). */
function screenLook(s: HandSet, module: ModuleName): ScreenLook {
  return { brightness: s.brightness[module], ...(kindOf(module) === "key" ? { void: s.void?.[module] ?? "black" } : {}) };
}

/** A Snapshot without anything kept under that Module name. */
function without(s: Snapshot, module: ModuleName): Snapshot {
  const drop = <V>(r: Record<ModuleName, V>) => Object.fromEntries(Object.entries(r).filter(([name]) => name !== module)) as Record<ModuleName, V>;
  return { lights: drop(s.lights), brightness: drop(s.brightness), keys: drop(s.keys), panel: drop(s.panel), dial: drop(s.dial), nudge: drop(s.nudge), ...(s.void ? { void: drop(s.void) } : {}), placements: s.placements };
}

/** True when two Snapshots are the same state: the same look under every name (a picture is the same when it is the same Fitted) and the same Placements. */
function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  const same = <V>(x: Record<ModuleName, V>, y: Record<ModuleName, V>, eq: (p: V, q: V) => boolean) =>
    Object.keys(x).length === Object.keys(y).length && Object.entries(x).every(([name, v]) => name in y && eq(v, y[name as ModuleName]));
  const json = (p: unknown, q: unknown) => JSON.stringify(p) === JSON.stringify(q);
  const is = (p: unknown, q: unknown) => p === q;
  return same(a.lights, b.lights, json) && same(a.brightness, b.brightness, is) && same(a.nudge, b.nudge, json)
    && same(a.keys, b.keys, (p, q) => p.length === q.length && p.every((pic, i) => pic === q[i])) && same(a.panel, b.panel, is) && same(a.dial, b.dial, is)
    && Object.keys(a.brightness).every((name) => (a.void?.[name as ModuleName] ?? "black") === (b.void?.[name as ModuleName] ?? "black")) // a look that holds no void for a Key module holds black
    && samePlacements(a.placements, b.placements);
}

export async function startService(o: ServiceOptions): Promise<RunningService> {
  const timings: Timings = { ...TIMINGS, ...o.timings };
  const log = o.log ?? ((line: string) => console.log(line));
  const startedAt = monotonicMs(); // the shared clock (clock.ts) is the time since this, for the Service, every Applet and every Client
  // Opening the Store only reads; its tidy, which changes files, waits until the port is ours (below).
  const store = await openStore(o.stateDir, { saveDelayMs: timings.saveDelayMs, log });
  // Which Module has which Module name, as kept from earlier runs: a Module seen before has its name before it joins.
  // Each Key module's own table of Key windows, by its serial, likewise: its Screen is composed by it from the first.
  const hub = new MasterHub(new Modules(store.modules()), store.windows());
  // Lighting the Output lost is no longer counted on by the Shown layer. Nothing is lost before the layer is made below (no
  // Module is attached before then), and from then on this forwards to it.
  let lost = (_module: ModuleName): void => {};
  const output = createOutput(o.transport, timings, log, (module) => lost(module));
  const clients = new Set<Client>(); // every connected Client: each has its hello, and from then on gets every echo and event
  // Every image write, undo, redo, Preset action, `place` and `placement` takes its turn here, so they are applied and echoed
  // in arrival order. While any step waits, light, screen and nudge writes take their turn here too (see onText).
  let fitting: Promise<void> = Promise.resolve();
  let waiting = 0; // steps queued on `fitting` that have not finished
  // The disk writes of the last change to the Pinned Placements (see keepPinned); never rejects. Stop waits for them before
  // its own save, so that save carries the change.
  let keeping: Promise<void> = Promise.resolve();
  // The disk write of the last change to the Module names (modules.json); never rejects. Stop waits for it.
  let naming: Promise<void> = Promise.resolve();
  let namesToKeep = false; // a write of the names is due, and will carry them as they are when it begins
  // The disk write of the last change to the tables of Key windows (windows.json), made before the change is applied; never
  // rejects. Stop waits for it.
  let windowing: Promise<void> = Promise.resolve();
  // The disk write of the last change to the settings (settings.json), made before the change is applied, and the turn every
  // `settings` write takes; never rejects. Stop waits for it.
  let settling: Promise<void> = Promise.resolve();
  let settings: Settings = store.settings();
  let stopped = false;
  const history = new History<Snapshot>();
  // The Client and gesture whose writes made the undo step on top, while nothing else has changed the held state since.
  let lastGesture: { client: Client; gesture: string; what: string } | undefined;
  let sentHistory = JSON.stringify(history.told()); // what `history` every Client was last told, as JSON
  // Every Placement in force; the host runs those not blocked. What Clients were last told of each, so only changes are echoed.
  const arrangement = new Arrangement();
  const toldPlacements = new Map<string, string>(); // Placement id -> its PlacementInfo as JSON
  /** What saved state, a Preset and an undo step hold: the hand-set look and the Placements that are not Pinned. */
  const snapshot = (): Snapshot => ({ ...hub.snapshot(), placements: arrangement.unpinned() });
  /** The Arrangement as it is before a change: the Snapshot (for the undo step it may make) and the Pinned Placements. */
  type Before = { snapshot: Snapshot; pinned: Placement[] };
  const beforeChange = (): Before => ({ snapshot: snapshot(), pinned: arrangement.pinned() });

  // The saved state is back in the held state before any Client or Module can see it: the hello and each join send it. The
  // saved Placements are in the Arrangement from the start, so every undo step and save holds them; the host runs them once it
  // has read the Applet folders (below). Loading only reads.
  const saved = await store.load();
  // A Module the saved state names and no name is kept for exists all the same, with no Module bound to it yet. Every part
  // of the state is asked: one written by hand may name a Module under its pictures alone, and they are kept with it.
  if (saved) for (const name of [saved.lights, saved.brightness, saved.keys, saved.panel, saved.dial, saved.nudge, saved.void ?? {}].flatMap(Object.keys)) hub.modules.add(name);
  // Ids are never given twice, across restarts too: a Preset loaded later brings back the ids it holds, and each must still
  // mean the Placement it meant.
  arrangement.reserve(store.placementIds());
  // The Store refuses a file whose Placements the Arrangement would refuse, and a pinned.json that shares an id with
  // state.json, so neither restore throws; should one, the Service starts without those rather than not at all.
  try { arrangement.restorePinned(store.pinned()); } catch (e) { log(`pinned.json: the Pinned Placements are left out: ${(e as Error).message}`); }
  if (saved) {
    hub.restore(saved);
    try { arrangement.restoreUnpinned(saved.placements); } catch (e) { log(`state: the saved Placements are left out: ${(e as Error).message}`); }
  }
  // One line on which directory was read and what came back, so a start from the defaults is never silent. None without a
  // directory. The Placements counted are those restored, the Pinned among them.
  if (o.stateDir !== undefined) {
    const n = saved ? [...Object.values(saved.keys).flat(), ...Object.values(saved.panel), ...Object.values(saved.dial)].filter((p) => p !== null).length : 0, m = arrangement.all().length;
    log(saved
      ? `state: ${o.stateDir}: restored, ${n} picture${n === 1 ? "" : "s"}, ${m} Placement${m === 1 ? "" : "s"}`
      : `state: ${o.stateDir}: none saved, starting from defaults`);
  }
  // The Preset slot last loaded or saved, and whether the Snapshot has changed since: kept with the state, and told to every
  // Placement (ctx.presets) when it changes.
  let loaded: Loaded = store.loaded();
  /**
   * Sets `loaded`; a change is saved with the state. Once stop has begun nothing changes. The running Placements are told by
   * host.presetsChanged() once the step has synced the host, so one that the step stops is not told, and one that it starts
   * has the new value in its start; a step that changes `loaded` before a sync sets it first, then syncs, then tells.
   */
  function setLoaded(v: Loaded): void {
    if (stopped || (v.slot === loaded.slot && v.changed === loaded.changed)) return;
    loaded = { ...v };
    store.setLoaded(loaded);
    store.save(snapshot());
  }
  /**
   * Called after every accepted change to the Snapshot: it is saved, and has changed since the Preset last loaded or saved
   * (the caller tells the Placements, see setLoaded). Once stop has begun nothing more is saved: a write still queued then is
   * not kept.
   */
  const saveState = () => {
    if (stopped) return;
    store.save(snapshot());
    setLoaded({ slot: loaded.slot, changed: true });
  };

  // What the MasterHub shows, made from the held state as restored, which it counts as what each Module was last given: every
  // join gives a Module all of it. Every change to the held state is shown through it, Client or no Client.
  // What each LED shows sits beside it: the link keeps bus time for each MasterHub on the shared clock and sends a Module that
  // lights each LED its Timelines; a Module that lights whole Lights shows a steady colour through the Shown layer instead.
  const clock = () => sharedClock(startedAt);
  /** The Modules of one MasterHub share a USB clock: a Module's group is the Base it is on, or itself while that is not known. */
  const groupOf = (module: ModuleName) => hub.modules.seat(module).hub ?? module;
  const link = createLink({ output, timings, log, clock });
  const leds: Leds = createLeds({
    link, log,
    tell: (m) => { for (const c of clients) c.send(m); },
    steadyChanged: (module, light) => shown.steadyChanged(module, light),
  });
  const shown: Shown = createShown({ hub, output, timings, log, tell: (m) => { for (const c of clients) c.send(m); }, leds });
  lost = (module) => { shown.lost(module); leds.lost(module); };

  let answering: Client | undefined; // the Client whose `dark` write is being carried out: its copy is sent by askDark
  // Dark is laid over what the Shown layer sends, and is part of nothing held: no Snapshot, no undo step, no `history`. Every
  // Client is told when it goes dark and when it wakes.
  const dark = createDark({
    settings: settings.dark, timings, log,
    displays: () => readDisplays(o.displays),
    apply: (on) => {
      shown.setDark(on);
      leds.setDark(on);
      for (const c of clients) if (c !== answering) c.send({ type: "dark", dark: on });
    },
  });
  /**
   * A `dark` write, at once: dark now, or awake now. It is no part of the held state, so it waits for nothing. Every other
   * Client has been told if it changed anything; the writer is answered either way, with its `id`.
   */
  function askDark(c: Client, w: DarkWrite): void {
    if (stopped) return;
    const was = dark.dark();
    const answer: DarkMessage = { type: "dark", dark: w.dark, ...(w.id === undefined ? {} : { id: w.id }) };
    // The writer's copy carries its id, so it is sent here and left out of what `apply` tells.
    answering = c;
    try { dark.ask(w.dark); } finally { answering = undefined; }
    c.send(answer);
    if (was === w.dark) for (const o of clients) if (o !== c) o.send({ type: "dark", dark: w.dark });
  }

  // What Clients were last told of each Module's Base, pad and serial (what an entry says that no echo carries), so that a
  // change to it is told: a Base seen on a new port moves every Module on it, in a Client's eyes.
  const seat = (module: ModuleName) => JSON.stringify([hub.modules.seat(module), hub.modules.binding(module)?.serial ?? null]);
  const toldSeats = new Map<ModuleName, string>(hub.names().map((n) => [n, seat(n)]));
  /** A Module as a `module` message carries it: its name and its whole entry. */
  const moduleMessage = (module: ModuleName) => ({ type: "module" as const, module, ...hub.entry(module) });
  /**
   * Tells every Client of each Module whose Base, pad or serial is not what they were last told, with the Module's whole entry.
   * `except`: a Module that is about to be told anyway (one joining now is told when it is announced).
   */
  function tellSeats(except?: ModuleName): void {
    for (const module of hub.names()) {
      const now = seat(module);
      if (toldSeats.get(module) === now) continue;
      toldSeats.set(module, now);
      if (module !== except) for (const c of clients) c.send(moduleMessage(module));
    }
  }

  /**
   * Keeps the Module names as they are now (modules.json), once the write before it has ended. Changes that come while one is
   * due are carried by it: sixty Modules first seen in one scan are one write, not sixty.
   */
  function keepNames(): void {
    if (namesToKeep) return;
    namesToKeep = true;
    naming = naming.then(() => {
      namesToKeep = false;
      return store.saveModules(hub.modules.bindings());
    });
  }

  /** An accepted write is held and echoed to every Client; the writer's copy carries its id. An Applet's Preset load has no writer. */
  const echo = (e: LightEcho | ScreenEcho | ImageEcho | NudgeEcho | ProbeEcho | PresetEcho | WindowsEcho, writer: Client | undefined, id?: string) => {
    for (const o of clients) o.send(o === writer && id !== undefined ? { ...e, id } : e);
  };

  // The table of Key windows each Key module name was last shown by: the table follows the Module (its serial), so the one in
  // force under a name changes with a `windows` write, and when the name comes to another Module (a swap, a Module first seen
  // or seen again under it). The same object means the same table (see MasterHub.windows).
  const shownBy = new Map<ModuleName, WindowTable>(hub.names().filter((n) => kindOf(n) === "key").map((n) => [n, hub.windows(n)]));
  /**
   * Brings everything of each Key module into line with its table of Key windows in force, where that is not the one its name
   * was last shown by: its Key Screen is composed again and sent, and every Placement with Keys on it, whose Surface and Key
   * windows are of another size now, is begun anew by the host in the same Places with the same settings (nothing of the
   * Arrangement changes, so nothing is saved and there is no undo step). Before the host is ready nothing runs yet, and what
   * starts then is told the tables as they are. Nothing is composed for a name no Module is bound to.
   */
  function followWindows(): void {
    for (const module of hub.names()) {
      if (kindOf(module) !== "key") continue;
      // A name nothing is bound to (a kind name whose Module was forgotten) has no Module to compose for: nothing is shown
      // by any table there, and a Module that later comes under the name is its first.
      if (!hub.modules.binding(module)) { shownBy.delete(module); continue; }
      const table = hub.windows(module);
      if (shownBy.get(module) === table) continue;
      const first = !shownBy.has(module); // a name just given: nothing was shown by another table
      shownBy.set(module, table);
      if (first && table === DEFAULT_WINDOWS) continue;
      if (stopped) continue;
      shown.handPicture(module);
      host.windowsChanged(module);
    }
    for (const module of [...shownBy.keys()]) if (!hub.modules.known(module)) shownBy.delete(module);
  }

  /**
   * A `windows` write: the table of Key windows of one Key module is set, or the default put back. It takes its turn on
   * `fitting`, as a `place` does, so it is applied in arrival order with every write, and it waits there until the Applet
   * folders have been read, as it may begin Placements anew. The table is the Module's, kept by its serial at once
   * (windows.json), outside every Snapshot: no undo step, no `history`, nothing of the state saved, and no gesture ended.
   * A change is put on disk first and held back while it is, as a change to the Pinned Placements is (keepPinned), so
   * nothing sees a table the disk may refuse: one it refuses is refused with the line the Store logged, nothing has changed,
   * and the same write sent again is tried again. A stop that begins meanwhile waits for the write (`windowing`).
   * It is echoed to every Client with the table now in force, one that changes nothing too; then the Key Screen is composed
   * again and the Placements with Keys there begun anew (followWindows). Refused, it is a `bad-value` error to the sender only.
   */
  function setWindows(c: Client, w: WindowsWrite): void {
    void queue("windows", async () => {
      await host.ready();
      if (stopped) return;
      const owner = hub.windowsOwner(w.module);
      const refuse = (message: string) => c.send({ type: "error", code: "bad-value", message, ...(w.id === undefined ? {} : { id: w.id }) });
      if ("refused" in owner) { refuse(owner.refused); return; }
      const tables = hub.windowTablesWith(w);
      if (tables !== undefined) {
        const saving = store.saveWindows(tables);
        windowing = saving.then(() => {});
        const failed = await saving;
        if (failed !== undefined) { refuse(`could not save the Key windows: ${failed}`); return; }
      }
      const e = hub.applyWindows(w);
      if (tables !== undefined) {
        log(`windows: ${w.module} (serial ${owner.serial}): ${e.custom ? `columns ${said(e.columns)}; rows ${said(e.rows)}` : "the default"}`);
      }
      echo(e, c, w.id);
      followWindows();
    });
  }

  /**
   * A `settings` write: any of the settings is changed. The settings are the Service's own, kept at once (settings.json),
   * outside every Snapshot: no undo step, no `history`, nothing of the state saved, and no gesture ended. It waits for nothing
   * but the `settings` write before it, so two are applied in the order they came. A change is put on disk first, as a
   * table of Key windows is: one the disk refuses is refused with the line the Store logged, nothing has changed, and the same
   * write sent again is tried again. It is echoed to every Client with the settings now in force, one that changes nothing too.
   */
  function setSettings(c: Client, w: SettingsWrite): void {
    settling = settling.then(async () => {
      if (stopped) return;
      const next = withPatch(settings, w);
      if (JSON.stringify(next) !== JSON.stringify(settings)) {
        const failed = await store.saveSettings(next);
        if (failed !== undefined) {
          c.send({ type: "error", code: "bad-value", message: `could not save the settings: ${failed}`, ...(w.id === undefined ? {} : { id: w.id }) });
          return;
        }
        settings = next;
        dark.set(settings.dark);
        log(`settings: dark ${next.dark.when}, ${next.dark.minutes} minute${next.dark.minutes === 1 ? "" : "s"}, first touch ${next.dark.firstTouch}`);
      }
      const e: SettingsEcho = { type: "settings", ...structuredClone(settings), display: dark.display() };
      for (const o of clients) o.send(o === c && w.id !== undefined ? { ...e, id: w.id } : e);
    }).catch((e) => log(`settings failed: ${(e as Error).message}`));
  }

  // The Client that last wrote each probe now set, by Module name: the probe is its own, and ends when it disconnects.
  const probeOwners = new Map<ModuleName, Client>();
  /**
   * A `probe` write, at once, however much waits on `fitting`: a probe is no part of the held state, so it has no order to
   * keep with pictures, undo, redo or Preset actions, and may come as fast as a drag's writes. It is held beside the hand-set
   * look, echoed to every Client (one that changes nothing too, so a Client can pace itself by its echoes), and its Module's
   * Screen is composed again at the usual pace: the newest wins. No undo step, nothing saved. The writer owns it from now on.
   */
  function applyProbe(c: Client, w: ProbeWrite): void {
    if (stopped) return;
    const was = JSON.stringify(hub.probe(w.module));
    const e = hub.applyProbe(w);
    if (e.show === null) probeOwners.delete(w.module); else probeOwners.set(w.module, c);
    echo(e, c, w.id);
    if (JSON.stringify(hub.probe(w.module)) !== was) shown.handPicture(w.module);
  }
  /** Ends the probe of that Module, if it has one: every Client is told `show: null`, and what lies beneath shows again. */
  function endProbe(module: ModuleName): void {
    probeOwners.delete(module);
    if (hub.probe(module) === null) return;
    echo(hub.applyProbe({ type: "probe", module, show: null }), undefined);
    shown.handPicture(module); // nothing is composed once the stop has begun: the hand-back gives the Screen back
  }

  /**
   * Called when a write changes the hand-set look (a look step; an Arrangement step is recorded in `arranged` and in
   * `applySnapshot`), with the state as it was just before (by default, as it is now): that state
   * becomes an undo step, unless the write goes on with the gesture that made the step on top. A write that changes nothing is
   * not remembered: it makes no step and ends no gesture. `words` makes the step's words from the state its step began with:
   * `before`, or, for a write that goes on with a gesture, the state the step on top holds, so a gesture's row says the whole
   * gesture, from its first write's "before" to now. `what`: the thing the write is to (one Light, a Module's Lights, a Screen,
   * a Key's nudge). A gesture is of one thing: its id on a write to another begins a new step, so no row says one Control and
   * holds a change to another as well.
   */
  const remember = (writer: Client, words: (began: Snapshot) => StepWords, gesture?: string, before: Snapshot = snapshot(), what = "") => {
    const goesOn = gesture !== undefined && lastGesture?.client === writer && lastGesture.gesture === gesture && lastGesture.what === what;
    const top = goesOn ? history.peek("undo") : undefined;
    history.record(before, words(top ?? before), top !== undefined);
    lastGesture = gesture === undefined ? undefined : { client: writer, gesture, what };
  };

  /**
   * Tells every Client the undo and redo steps when they differ from what it was last told: a count, or the words or colours
   * of a step (a gesture's, as its writes arrive). After an undo or redo it always tells them, and the sender's copy carries
   * its id, so an undo that changed nothing is still answered.
   */
  const sendHistory = (answer?: { writer: Client; id?: string }) => {
    const told = history.told(), json = JSON.stringify(told);
    if (!answer && json === sentHistory) return;
    sentHistory = json;
    const m: HistoryMessage = { type: "history", ...told };
    for (const o of clients) o.send(o === answer?.writer && answer.id !== undefined ? { ...m, id: answer.id } : m);
  };

  /** Queues a step on `fitting`. A step that throws is logged as "<what> failed: ..." and the queue goes on. */
  function queue(what: string, step: () => void | Promise<void>): Promise<void> {
    waiting++;
    fitting = fitting.then(step).catch((e) => log(`${what} failed: ${(e as Error).message}`)).finally(() => { waiting--; });
    return fitting;
  }

  async function writeImage(c: Client, bytes: Uint8Array, header: ImageHeader): Promise<void> {
    const size = kindOf(header.module) === "dial" ? SIZES.dial : header.panel ? SIZES.panel : SIZES.key;
    let fitted: Fitted | null = null;
    if (bytes.length > 0) {
      try { fitted = await fit(bytes, size[0], size[1]); } catch (e) {
        if (!(e instanceof BadImage || e instanceof TooManyPixels)) throw e;
        c.send({ type: "error", code: e instanceof BadImage ? "bad-image" : "too-big", message: e.message, ...(header.id === undefined ? {} : { id: header.id }) });
        return;
      }
    }
    if (stopped) return;
    const changed = !hub.sameImage(header, fitted);
    if (changed) remember(c, () => imageWords(header, fitted === null)); // an image write is never part of a gesture
    echo(hub.applyImage(header, fitted), c, header.id);
    sendHistory();
    if (changed) {
      saveState();
      host.presetsChanged();
    }
    shown.handPicture(header.module); // composed and sent once the frame limit allows; a Module that is back gets it when it joins
  }

  /**
   * Puts a Snapshot back: echoes what changed (the writer's copies carry its id), saves it, and shows it through the Shown layer,
   * which sends it to the attached Modules; an absent one gets it when it joins. The Arrangement takes its Placements, and the
   * host starts and stops only what differs: a Placement with the same id, Applet, Places and settings runs on untouched; the
   * Pinned are not touched. With `preset` (the slot of a Preset load), the state as it was becomes an undo step when the
   * restore changes anything, and that slot is the one last loaded, with nothing changed since, whether or not the load
   * changed anything; an undo or redo has moved the stacks itself, and a change it makes is a change since. Runs only once the
   * host is ready, and only for Placements the Arrangement takes: the caller has asked `unrestorable` first, before anything
   * moved. `writer`: the Client that asked, whose copies carry its id; none for an Applet's Preset load.
   */
  function applySnapshot(s: Snapshot, writer: Client | undefined, id?: string, { preset }: { preset?: number } = {}): void {
    const before = snapshot();
    arrangement.restoreUnpinned(s.placements);
    const r = hub.restore(s);
    const changed = r.echoes.length > 0 || !samePlacements(before.placements, s.placements);
    if (preset === undefined) {
      if (changed) saveState();
    } else {
      if (changed) {
        history.record(before, presetWords(store.presets()[preset]?.name ?? `Preset ${preset + 1}`), false, Date.now(), true); // an Arrangement step
        store.save(snapshot());
      }
      setLoaded({ slot: preset, changed: false }); // before the host starts what the Preset holds, so each starts knowing it
    }
    for (const e of r.echoes) echo(e, writer, id);
    for (const e of r.echoes) if (e.type === "light") shown.handLight(e.module, e.index ?? 0);
    for (const module of r.brightness) shown.handBrightness(module);
    for (const module of r.pictures) shown.handPicture(module);
    host.sync(arrangement.running());
    host.presetsChanged(); // after the sync: a Placement the restore stopped is not told
    tellPlacements(writer && { writer, id });
  }

  /**
   * Undo or redo takes its turn on `fitting`, so it never overtakes a picture still being fitted, and no write sent after it
   * overtakes it. A step may hold Placements, so it also waits until the host is ready. The step is checked before the stacks
   * move: one whose Placements the Arrangement would refuse beside the Pinned is a `bad-value` error and a log line, and leaves
   * both stacks as they were. (The Service never makes such a step: a pin and an unpin give new ids.)
   *
   * A look step (a Light, a Screen's brightness, a picture, a nudge) never changes a Placement, and an undo or redo across look
   * steps alone leaves the Placements in force as they are: what was arranged since with `history: false` (the Bench's Tour),
   * or pinned, is not taken back with a colour. Across an Arrangement step (a `place`, a `placement`, a Preset load) the
   * Placements of that step's moment are put back: for an undo those before the oldest such step crossed, for a redo those
   * after the last. So a jump ends where the same steps taken one at a time end.
   *
   * With `steps` it goes that many as one action: the stacks move `steps` at once, then the state reached is applied, so what
   * is echoed is what differs between the state in force and that one, and the states between are never applied; then one
   * `history`. The count is judged when the turn comes, against the steps there are then: asked for more, it is refused whole
   * and nothing moves.
   */
  function undoOrRedo(c: Client, w: UndoWrite): void {
    const refuse = (message: string) => c.send({ type: "error", code: "bad-value", message, ...(w.id === undefined ? {} : { id: w.id }) });
    void queue(w.type, async () => {
      await host.ready();
      if (stopped) return;
      const steps = w.steps ?? 1, have = history.counts()[w.type];
      if (have === 0) return refuse(`nothing to ${w.type}`);
      if (steps > have) return refuse(have === 1 ? `there is only 1 step to ${w.type}` : `there are only ${have} steps to ${w.type}`);
      // The look is that of the state reached. The Placements are those of the Arrangement step furthest along the way; when
      // every step crossed is a look step they are the ones in force, which stay exactly as they are.
      const s: Snapshot = { ...history.peek(w.type, steps)!, placements: (history.arranged(w.type, steps) ?? snapshot()).placements };
      const why = arrangement.unrestorable(s.placements);
      if (why !== undefined) {
        log(`could not ${w.type}: ${why}`);
        return refuse(`could not ${w.type}: ${why}`);
      }
      if (w.type === "undo") history.undo(snapshot(), steps); else history.redo(snapshot(), steps);
      lastGesture = undefined;
      try { applySnapshot(s, c, w.id); } finally { sendHistory({ writer: c, id: w.id }); }
    });
  }

  /**
   * A Preset save, load or clear takes its turn on `fitting` too: a save holds every write sent before it and none sent after,
   * and a load never overtakes a picture still being fitted. A load is answered like an undo (a load that changes nothing makes
   * no step), and waits as an undo does until the host is ready; a save or clear is echoed as `preset`. A save or clear the
   * disk refuses is an error to the sender and a log line, and nothing is echoed; so is a load of Placements the Arrangement
   * would refuse beside the Pinned (a Preset file edited by hand to hold a pin's id), and nothing changes.
   */
  function presetAction(c: Client, w: PresetWrite): void {
    const n = w.slot + 1; // people count the slots from 1
    const refuse = (message: string) => c.send({ type: "error", code: "bad-value", message, ...(w.id === undefined ? {} : { id: w.id }) });
    void queue(`preset ${w.action}`, async () => {
      if (stopped) return;
      if (w.action === "load") {
        const why = await loadPreset(w.slot, c, w.id);
        if (why !== undefined && !stopped) refuse(why);
        return;
      }
      let e: PresetEcho;
      try {
        if (w.action === "save") {
          const name = w.name ?? store.presets()[w.slot]?.name ?? `Preset ${n}`;
          e = { type: "preset", slot: w.slot, ...(await store.savePreset(w.slot, name, snapshot())) };
        } else {
          await store.clearPreset(w.slot);
          e = { type: "preset", slot: w.slot, name: null };
        }
      } catch (err) {
        const why = `could not ${w.action} preset ${n}: ${(err as Error).message}`;
        log(why); // the journal keeps it after the page's notice has gone
        return refuse(why);
      }
      echo(e, c, w.id);
      // A save is what is in force now; a clear of the slot last loaded leaves none loaded.
      if (w.action === "save") setLoaded({ slot: w.slot, changed: false });
      else if (loaded.slot === w.slot) setLoaded({ slot: null, changed: loaded.changed });
      host.presetsChanged(); // the list changed, and maybe the slot last loaded
    });
  }

  /**
   * A Preset load, in its turn on `fitting` (the caller queued it): it waits until the host is ready, as an undo does, and is
   * answered like one (a load that changes nothing makes no step). Resolves to the sentence refusing it (an empty slot, or
   * Placements the Arrangement would refuse beside the Pinned, which is also logged; nothing changes then), or undefined once
   * it is in force. `writer`: the Client that sent it, whose copies carry its id; none for an Applet's load (see appletLoad).
   */
  async function loadPreset(slot: number, writer?: Client, id?: string): Promise<string | undefined> {
    const n = slot + 1;
    await host.ready();
    const s = await store.loadPreset(slot);
    if (stopped) return "the Service is stopping";
    if (!s) return `preset ${n} is empty`;
    const why = arrangement.unrestorable(s.placements);
    if (why !== undefined) {
      log(`could not load preset ${n}: ${why}`);
      return `could not load preset ${n}: ${why}`;
    }
    lastGesture = undefined;
    try { applySnapshot(s, writer, id, { preset: slot }); } finally { sendHistory(writer && { writer, id }); }
    return undefined;
  }

  /**
   * An Applet's Preset load (ctx.presets.load): the same step as a Client's, on `fitting` in arrival order with every write,
   * with no writer, so every echo goes to every Client without an id. Resolves to the refusal, or undefined; never rejects
   * (a step that throws is logged by the queue, and refused here).
   */
  function appletLoad(slot: number): Promise<string | undefined> {
    return new Promise((resolve) => {
      void queue("preset load", async () => {
        if (stopped) return resolve("the Service is stopping");
        try { resolve(await loadPreset(slot)); } catch (e) {
          resolve(`could not load preset ${slot + 1}: ${(e as Error).message}`);
          throw e;
        }
      });
    });
  }

  /** A Placement as Clients see it: `blocked` from the Arrangement, else its state as the host has it. */
  function placementInfo(p: Placement): PlacementInfo {
    // The Place of its own that a Pinned Placement holds: that very Place, or the Light of an LED it lists (a Pin holds every LED of its Lights).
    const under = (q: Placement) => p.places.find((x) => q.places.includes(x) || q.places.includes(lightPlaceOf(x) ?? ""));
    const pin = arrangement.blocked(p.id) ? arrangement.pinned().find((q) => under(q) !== undefined) : undefined;
    const { state, error } = pin
      ? { state: "blocked" as const, error: `${under(pin)} is held by the pinned ${pin.applet} (${pin.id})` }
      : host.state(p.id);
    return { placement: p.id, applet: p.applet, places: p.places, settings: p.settings, pinned: p.pinned, state, error };
  }

  /** Tells every Client what changed among the Placements since they were last told (see placementEchoes). */
  function tellPlacements(answer?: { writer: Client; id?: string; named?: string[] }): void {
    const { all, writer } = placementEchoes(toldPlacements, arrangement.all().map(placementInfo), answer);
    for (const o of clients) for (const e of o === answer?.writer ? writer : all) o.send(e);
  }

  /** Makes the Arrangement hold exactly these, the unpinned emptied first so no id clashes on the way. */
  function holdOnly(pinned: Placement[], unpinned: Placement[]): void {
    arrangement.restoreUnpinned([]);
    arrangement.restorePinned(pinned);
    arrangement.restoreUnpinned(unpinned);
  }

  /**
   * Puts a change to the Pinned Placements on disk at once: pinned.json, and for a pin or an unpin `state` too (the Snapshot
   * it leaves in force). The file that gains the Placement is written first, the state for an unpin (`stateFirst`) and
   * pinned.json for a pin, so a crash or a stop between the two writes leaves the Placement in both files and never in
   * neither: at the next start the state's copy is only blocked. Resolves to the refusal when the first write is refused
   * (nothing on disk has changed) or an unpin's second is (the state is written back as it was). A pin whose state write is
   * refused stands: that save is tried again as any failed save is. Runs while the change is held back, so `snapshot()` is the
   * state as it was.
   */
  async function keepPinned(pinned: Placement[], state?: Snapshot, { stateFirst = false } = {}): Promise<string | undefined> {
    const savePins = async (): Promise<string | undefined> => {
      try { await store.savePinned(pinned); } catch (e) {
        const why = `could not save the Pinned Placements: ${(e as Error).message}`;
        log(why);
        return why;
      }
    };
    /** Writes that state now; resolves to why it failed (the Store has logged it and keeps it to try again), or undefined. */
    const saveNow = (s: Snapshot) => { store.save(s); return store.flush(); };
    if (state === undefined) return savePins(); // a Pinned Placement placed, changed or removed: the state is as it was
    if (!stateFirst) {
      const why = await savePins();
      if (why === undefined) await saveNow(state);
      return why;
    }
    const failed = await saveNow(state);
    if (failed !== undefined) {
      store.save(snapshot()); // what the Store keeps to try again is the state as it was, not the refused one
      return `could not save state: ${failed}`;
    }
    const why = await savePins();
    if (why !== undefined) await saveNow(snapshot());
    return why;
  }

  /**
   * After every change to the Arrangement, with what it was just before; resolves to the refusal when the change cannot be
   * kept. A change to the Pinned Placements is put on disk first (see keepPinned), and is held back while it is, so nothing
   * sees a change the disk may refuse: one it refuses is refused and logged, and nothing has changed. A stop that begins
   * meanwhile waits for those writes (`keeping`), and the change is applied all the same. A change to the unpinned Placements
   * is saved, and has changed the state since the Preset last loaded; then the host runs what is in force now (starting and
   * stopping only what differs, and what it starts knows of that change), the Placements are told the Presets, and every
   * Client is told. That change is an undo step from `before`, with the words `step`, unless `step` is undefined (a pin or an
   * unpin, which moves a Placement out of the Snapshot or into it; or a write that said `history: false`, which leaves both
   * stacks as they are and ends no gesture); one that left them as they were (the same settings again, or a change to a
   * Pinned one) is neither.
   */
  async function arranged(answer: { writer: Client; id?: string; named: string[] }, before: Before, step: StepWords | undefined): Promise<string | undefined> {
    const after = snapshot(), pinned = arrangement.pinned();
    const pinsChanged = !samePlacements(before.pinned, pinned);
    const stateChanged = !samePlacements(before.snapshot.placements, after.placements);
    if (pinsChanged) {
      holdOnly(before.pinned, before.snapshot.placements);
      const stateFirst = after.placements.some((p) => !before.snapshot.placements.some((q) => q.id === p.id)); // an unpin
      const kept = keepPinned(pinned, stateChanged ? after : undefined, { stateFirst });
      keeping = kept.then(() => {}, () => {});
      const why = await kept;
      if (why !== undefined) return why;
      holdOnly(pinned, after.placements);
    }
    if (stateChanged) {
      if (!pinsChanged) saveState();
      else setLoaded({ slot: loaded.slot, changed: true }); // a pin or an unpin has saved the state already, but it is a change since
    }
    host.sync(arrangement.running());
    host.presetsChanged();
    tellPlacements(answer);
    if (stateChanged && step) {
      history.record(before.snapshot, step, false, Date.now(), true); // an Arrangement step
      lastGesture = undefined;
      sendHistory();
    }
  }

  /**
   * A `place` or `placement` takes its turn on `fitting`, as an undo does, so it is applied in arrival order with every write;
   * and it waits there until the Applet folders have been read, as the host runs nothing before. Refused, it is a `bad-value`
   * error to the sender only.
   */
  function placing(c: Client, w: PlaceWrite | PlacementWrite): void {
    void queue(w.type, async () => {
      await host.ready();
      if (stopped) return;
      const refused = w.type === "place" ? await place(c, w) : await changePlacement(c, w);
      if (refused !== undefined) c.send({ type: "error", code: "bad-value", message: refused, ...(w.id === undefined ? {} : { id: w.id }) });
    });
  }

  /** The Applet listed under that id, or the sentence refusing a write that names it. */
  const appletOf = (id: string): AppletInfo | string => host.applets().find((a) => a.applet === id) ?? `there is no Applet ${id}`;
  /** An Applet's name as a step says it: its id while it is not listed. */
  const appletName = (id: string): string => host.applets().find((a) => a.applet === id)?.name ?? id;
  /**
   * Why these Places do not suit the Applet, as the refusal says it; undefined when they do. A Place on a Module the Service
   * does not know is refused first: nothing new is placed where nothing has ever been.
   */
  const misfit = (a: AppletInfo, places: PlaceName[]): string | undefined => {
    const nowhere = places.map((p) => parsePlace(p)?.module).find((m) => m !== undefined && !hub.modules.known(m));
    if (nowhere !== undefined) return `there is no Module ${nowhere}`;
    const why = fits(a.places, places);
    return why && `${a.applet} cannot go on ${places.join(", ")}: ${why}`;
  };
  /** Checks settings against the Applet's, and that each file they name is kept; the settings as kept, or the refusal. */
  const checkedSettings = (a: AppletInfo, given: Record<string, unknown>): Placement["settings"] | string => {
    const settings = checkSettings(a.settings, given);
    if (typeof settings === "string") return settings;
    for (const [key, v] of Object.entries(settings)) {
      if (typeof v === "object" && store.filePath(v.file) === undefined) return `setting ${key} names no uploaded file: ${v.file}`;
    }
    return settings;
  };

  /** The words of the step a `place` or `placement` makes; none for one that said `history: false`, which makes no step. */
  const stepOf = (w: PlaceWrite | PlacementWrite, words: () => StepWords): StepWords | undefined => (w.history === false ? undefined : words());

  /** A new Placement, Pinned with `pinned` (only on Places no Placement in force holds), run at once; else the sentence refusing it. */
  async function place(c: Client, w: PlaceWrite): Promise<string | undefined> {
    const applet = appletOf(w.applet);
    if (typeof applet === "string") return applet;
    const why = misfit(applet, w.places);
    if (why) return why;
    const settings = checkedSettings(applet, w.settings ?? {});
    if (typeof settings === "string") return settings;
    const before = beforeChange();
    const r = arrangement.place({ applet: w.applet, places: w.places, settings, pinned: w.pinned ?? false });
    if ("refused" in r) return r.refused; // a Place is held: the sentence names its holder
    return arranged({ writer: c, id: w.id, named: [r.id] }, before, stepOf(w, () => placementWords(applet.name, undefined, r)));
  }

  /** New settings or Places (either restarts it), a pin or unpin, a restart, or a removal; else the sentence refusing it. */
  async function changePlacement(c: Client, w: PlacementWrite): Promise<string | undefined> {
    const p = arrangement.get(w.placement);
    if (!p) return `there is no Placement ${w.placement}`;
    const answer = { writer: c, id: w.id, named: [p.id] };
    if (w.restart) {
      host.restart(p.id); // not a change to the Arrangement: a blocked Placement stays blocked, and a missing one is looked for again
      tellPlacements(answer);
      return;
    }
    const before = beforeChange();
    if (w.pinned !== undefined) {
      // Out of the Snapshot or into it, under a new id: the writer's id goes on the `removed` of the id it sent and on the
      // Placement under the new one. Never an undo step; the saved state follows it all the same.
      const r = w.pinned ? arrangement.pin(p.id) : arrangement.unpin(p.id);
      if ("refused" in r) return r.refused; // the sentence names the Placement in the way
      return arranged({ ...answer, named: [p.id, r.id] }, before, undefined);
    }
    if (w.remove) {
      arrangement.remove(p.id);
      return arranged(answer, before, stepOf(w, () => placementWords(appletName(p.applet), p, undefined)));
    }
    // The settings and the Places are checked against the Applet as it is listed now.
    const applet = appletOf(p.applet);
    if (typeof applet === "string") return applet;
    let patch: { settings: Placement["settings"] } | { places: PlaceName[] };
    if (w.settings) {
      const settings = checkedSettings(applet, w.settings);
      if (typeof settings === "string") return settings;
      patch = { settings };
    } else {
      const why = misfit(applet, w.places!);
      if (why) return why;
      patch = { places: w.places! };
    }
    const r = arrangement.change(p.id, patch);
    if ("refused" in r) return r.refused;
    return arranged(answer, before, stepOf(w, () => placementWords(applet.name, p, r, applet.settings)));
  }

  /**
   * A `module` write: two names change hands, or one is forgotten. It takes its turn on `fitting`, as a `place` does, so it
   * is applied in arrival order with every write, and it waits there until the Applet folders have been read. Neither is an
   * undo step: which Module has which name is outside every Snapshot. Refused, it is a `bad-value` error to the sender only.
   *
   * A swap: the Modules attached under the two names leave, the names change hands, and each joins again under its new name,
   * which gives it everything kept under that name. A forget: only while the Module is out and no Placement in force lists
   * one of its Places; the name is unbound and everything kept under it dropped (its hand-set look, what it showed). A kind
   * name stays, with nothing bound to it and the defaults; a later name is gone. Both are kept at once, and answered with a
   * `module` message for each name, carrying the writer's `id` on its copy.
   */
  function renaming(c: Client, w: ModuleWrite): void {
    void queue("module", async () => {
      await host.ready();
      if (stopped) return;
      const refuse = (message: string) => c.send({ type: "error", code: "bad-value", message, ...(w.id === undefined ? {} : { id: w.id }) });
      const names = w.swap === undefined ? [w.module] : [w.module, w.swap];
      const nowhere = names.find((n) => !hub.modules.known(n));
      if (nowhere !== undefined) return refuse(`there is no Module ${nowhere}`);
      /** Each name as it is now, to every Client; the writer's copy carries its id. */
      const answer = () => {
        for (const module of names) {
          const m = hub.modules.known(module) ? moduleMessage(module) : { type: "module" as const, module, forgotten: true as const, present: false as const };
          if (hub.modules.known(module)) toldSeats.set(module, seat(module)); else toldSeats.delete(module);
          for (const o of clients) o.send(o === c && w.id !== undefined ? { ...m, id: w.id } : m);
        }
      };
      if (w.swap !== undefined) {
        const swap = w.swap;
        // Not waited for: the joins run as any join does, and each is announced when it has ended.
        void lifecycle.renamed(names, () => {
          hub.modules.swap(w.module, swap);
          keepNames();
          log(`modules: ${w.module} and ${swap} changed hands`);
          answer();
          followWindows(); // each Module's table of Key windows went with it to the other name
        }).catch((e) => log(`re-join after the swap failed: ${(e as Error).message}`));
        return;
      }
      if (lifecycle.attached(w.module)) return refuse(`${spoken(w.module)} is plugged in: a Module is forgotten only while it is out`);
      for (const p of arrangement.all()) {
        const place = p.places.find((x) => parsePlace(x)?.module === w.module);
        if (place !== undefined) return refuse(`${place} is held by ${p.applet} (${p.id}): remove it before ${w.module} is forgotten`);
      }
      if (kindOf(w.module) === "key") endProbe(w.module); // told before the name goes
      const serial = hub.modules.binding(w.module)?.serial;
      hub.modules.forget(w.module);
      if (serial) o.simulated?.forgotten(w.module, serial); // a simulated Module is still there to be plugged in again
      hub.drop(w.module);
      shown.drop(w.module);
      leds.drop(w.module);
      keepNames();
      store.save(snapshot()); // the state no longer holds what was kept under the name
      // Nor do the undo and redo steps: a step that changed only that is gone from the list, as it would now change nothing.
      history.rewrite((s) => without(s, w.module), sameSnapshot, without(snapshot(), w.module));
      lastGesture = undefined;
      log(`modules: ${w.module} forgotten`);
      followWindows(); // the name is gone, or has no Module: the table stays kept under the Module's serial
      answer();
      sendHistory();
    });
  }

  /**
   * A Client's text message. One Client's messages run in arrival order, and every Client's writes are applied in arrival
   * order; a refused message is answered at once, so its error can come before the echo of an earlier write still waiting on
   * `fitting`.
   */
  function onText(c: Client, s: string): void {
    const r = parseWrite(s);
    if (!r.ok) { c.send({ type: "error", code: r.code, message: r.message, ...(r.id === undefined ? {} : { id: r.id }) }); return; }
    const w = r.write;
    if (w.type === "simulate") { simulate(c, w); return; } // the hand on the device: what it does to a Control is the touch
    if (w.type === "dark") { askDark(c, w); return; }
    // Every other message a Client sends that is well formed is a touch: it wakes MasterHubs that went dark by themselves,
    // and working in a Client keeps them awake.
    dark.written();
    if (w.type === "settings") { setSettings(c, w); return; }
    if (w.type === "preset") { presetAction(c, w); return; }
    if (w.type === "place" || w.type === "placement") { placing(c, w); return; }
    if (w.type === "module") { renaming(c, w); return; }
    if (w.type === "windows") {
      if (!hub.modules.known(w.module)) { c.send({ type: "error", code: "bad-value", message: `there is no Module ${w.module}`, ...(w.id === undefined ? {} : { id: w.id }) }); return; }
      setWindows(c, w);
      return;
    }
    if (w.type !== "light" && w.type !== "screen" && w.type !== "nudge" && w.type !== "probe") { undoOrRedo(c, w); return; }
    if (!hub.modules.known(w.module)) { c.send({ type: "error", code: "bad-value", message: `there is no Module ${w.module}`, ...(w.id === undefined ? {} : { id: w.id }) }); return; }
    if (w.type === "probe") { applyProbe(c, w); return; }
    // A write never overtakes an undo, redo or picture sent before it: while any waits on `fitting` the write takes its turn
    // there; with none waiting it is applied at once, so a drag's writes are not held up.
    if (waiting > 0) void queue(`${w.type} write`, () => applyWrite(c, w));
    else applyWrite(c, w);
  }

  function applyWrite(c: Client, w: LightWrite | ScreenWrite | NudgeWrite): void {
    if (stopped) return; // a write still queued when the stop began is not applied: no step, no echo, nothing sent
    const changed = !hub.same(w);
    const before = changed ? snapshot() : undefined; // the state an undo of this write goes back to
    // An accepted write is held, echoed and shown through the Shown layer. The Output queue sends what it queues to the Module
    // once one is attached (from its join, not only from its announce) and drops it for an absent one, whose join restores it.
    if (w.type === "screen") {
      // The brightness goes to the Module as it is; the void is part of the picture, so the Key Screen is composed again.
      echo(hub.applyScreen(w), c, w.id);
      if (w.brightness !== undefined) shown.handBrightness(w.module);
      if (w.void !== undefined) shown.handPicture(w.module);
    } else if (w.type === "nudge") {
      // Echoed even when it changes nothing; the Key Screen is composed again, as for an image write.
      echo(hub.applyNudge(w), c, w.id);
      shown.handPicture(w.module);
    } else {
      const echoes = hub.applyLight(w);
      for (const e of echoes) echo(e, c, w.id);
      // A write to every Light of a Module queues what it set on every one of them, even a Light that already holds it, so the
      // Output folds each property into one report: the Lights change together, and an Effect starts in step on all of them.
      const every = kindOf(w.module) !== "base" && w.index === undefined ? (["effect", "brightness", "colour"] as const).filter((p) => w[p] !== undefined) : [];
      for (const e of echoes) shown.handLight(w.module, e.index ?? 0, every);
    }
    // The step is remembered once the write is held: a Light step's words say what differs now from when the step began.
    if (before) {
      remember(c, (began) => (
        w.type === "screen" ? screenWords(w, screenLook(began, w.module), screenLook(hub.snapshot(), w.module))
        : w.type === "nudge" ? nudgeWords(w)
        : lightWords(w, began.lights[w.module] ?? [], hub.snapshot().lights[w.module] ?? [])
      ), w.gesture, before, `${w.type} ${w.module} ${w.type === "screen" ? "" : w.index ?? "all"}`);
    }
    sendHistory();
    if (changed) {
      saveState();
      host.presetsChanged();
    }
  }

  /**
   * A hand on the simulated MasterHub, at once: it is the device, not a write, so it waits for nothing, makes no undo step and
   * changes nothing saved. What it does reaches every Client as the Control events and `module` messages the device would
   * cause, and nothing else answers it; an operation on a Module that is not plugged in is a `bad-value` error. A Service that
   * drives a real MasterHub refuses every one, `not-simulated`, and does nothing.
   */
  function simulate(c: Client, w: SimulateWrite): void {
    const refuse = (code: "bad-value" | "not-simulated", message: string) => c.send({ type: "error", code, message, ...(w.id === undefined ? {} : { id: w.id }) });
    if (!o.simulated) return refuse("not-simulated", "this Service drives a real MasterHub: simulate is only for a simulated one (bun run sim)");
    if (stopped) return;
    const { type: _type, id: _id, ...op } = w;
    const refused = o.simulated.operate(op);
    if (refused !== undefined) refuse("bad-value", refused);
  }

  /**
   * An uploaded file is kept and its name answered to the sender only. It takes its turn on `fitting`, so a `place` sent after
   * it finds the file kept. One the disk refuses is an error to the sender and a log line.
   */
  async function upload(c: Client, bytes: Uint8Array, header: FileHeader): Promise<void> {
    if (stopped) return;
    const id = header.id === undefined ? {} : { id: header.id };
    let file: string;
    try { file = await store.putFile(bytes); } catch (e) {
      const why = `could not keep the file: ${(e as Error).message}`;
      log(why);
      c.send({ type: "error", code: "bad-value", message: why, ...id });
      return;
    }
    c.send({ type: "file", file, ...id });
  }

  function onBinary(c: Client, frame: Uint8Array): void {
    const r = parseBinary(frame);
    if (!r.ok) { c.send({ type: "error", code: r.code, message: r.message, ...(r.id === undefined ? {} : { id: r.id }) }); return; }
    const { header, bytes } = r;
    dark.written(); // a picture or an upload is a touch, as any write is
    if (header.type === "file") void queue("upload", () => upload(c, bytes, header));
    else if (!hub.modules.known(header.module)) c.send({ type: "error", code: "bad-value", message: `there is no Module ${header.module}`, ...(header.id === undefined ? {} : { id: header.id }) });
    else void queue("image write", () => writeImage(c, bytes, header));
  }

  // The port first: a second Service fails here, before it sends anything to a Module.
  const server = serve(o.port, {
    open(c) {
      if (stopped) return; // no hello once the stop has begun, and nothing it sends is heard
      // The hello at once: it waits for nothing. The Client joins the broadcast set in the same step, so it misses no echo,
      // event or `shown` message and sees none before the hello.
      clients.add(c);
      log(`client connected (${clients.size})`);
      c.send({
        ...hub.hello(), presets: store.presets(), history: history.told(),
        shown: { lights: shown.lights(), ...shown.revisions() } as Hello["shown"],
        leds: leds.shows(), clock: clock(),
        applets: host.applets(), placements: arrangement.all().map(placementInfo),
        settings: structuredClone(settings), dark: dark.dark(), display: dark.display(),
        ...(o.simulated ? { simulated: true as const } : {}),
      });
    },
    close(c) {
      if (!clients.delete(c)) return;
      log(`client left (${clients.size})`);
      // A probe is its last writer's: it ends with that Client's connection. Not once the stop has begun, which ends them all.
      if (!stopped) for (const [module, owner] of [...probeOwners]) if (owner === c) endProbe(module);
    },
    text: (c, s) => { if (clients.has(c)) onText(c, s); },
    binary: (c, frame) => { if (clients.has(c)) onBinary(c, frame); },
    image: (path) => hub.image(path), // the server hands over the path without its ?r=<n>
    shown: (module) => (hub.modules.known(module) ? shown.jpeg(module) : null),
    file: (sha) => store.file(sha),
  });

  // The Applet host, once the port is ours, so a second Service reads no Applet file. Made in the same turn as the server,
  // before any Client can connect. It reads the Applet folders now; everything that changes the Arrangement waits for that.
  const host = createAppletHost({
    builtin: o.applets?.builtin ?? BUILTIN_APPLETS, examples: o.applets?.examples === false ? undefined : (o.applets?.examples ?? EXAMPLE_APPLETS), own: o.applets?.own, stage: o.applets?.stage, watchBuiltin: o.applets?.watchBuiltin, configDir: o.configDir,
    shown, leds, hub, timings, log, startedAt,
    filePath: (sha) => store.filePath(sha),
    presets: () => ({ slots: store.presets(), slot: loaded.slot, changed: loaded.changed }),
    loadPreset: appletLoad,
    tell(m) {
      if (m.type === "state") { tellPlacements(); return; } // a crash, or a change to an Applet's files
      if (m.type === "applets") log(`applets listed: ${m.applets.map((a) => a.applet).join(", ") || "none"}`);
      for (const c of clients) c.send(m);
    },
  });
  /**
   * A first start (a state directory that held neither state.json nor pinned.json) places Drift on the 15 Keys and on the
   * Dial, unpinned, so a fresh MasterHub looks alive; the state is saved with them, and they are no undo step. Only when the
   * Applets listed hold a `drift`, and each only where its Places fit it (one of Travis's own may have replaced the built-in).
   */
  function firstStart(): void {
    const drift = host.applets().find((a) => a.applet === "drift");
    if (o.stateDir === undefined || !store.fresh() || !drift) return;
    const placed: string[] = [];
    const keys = PLACES.filter((p) => p.startsWith("key:"));
    for (const [places, where] of [[keys, "the 15 Keys"], [["dial"], "the Dial"]] as [PlaceName[], string][]) {
      if (fits(drift.places, places) !== undefined) continue;
      if (!("refused" in arrangement.place({ applet: "drift", places, settings: {}, pinned: false }))) placed.push(where);
    }
    if (placed.length === 0) return;
    log(`state: a first start: Drift placed on ${placed.join(" and on ")}`);
    store.save(snapshot());
  }
  // The saved Placements run once the Applet folders are read (on a first start, Drift). Every other step that syncs the host
  // waits for ready() too, and this one is first in line, so they all start from it.
  void host.ready().then(() => {
    if (stopped) return;
    firstStart();
    host.sync(arrangement.running());
    tellPlacements();
  }).catch((e) => log(`could not run the saved Placements: ${(e as Error).message}`));

  let lifecycle: Lifecycle, sleptMs: () => number;
  try {
    // The kernel's sleep clock, read once here: one that cannot be read is logged and reads 0, so the Service runs without
    // noticing a resume rather than not at all.
    const given = o.sleptMs;
    sleptMs = usableSleepClock(log, given ? () => given : undefined);
    lifecycle = createLifecycle({
      transport: o.transport, output, hub, timings, log,
      // Every Client gets every event (none connected: dropped, the hub's state already updated); a Control event also goes to
      // the Placement holding its Place, and a Module coming or going to every Placement holding a Place on it.
      event: (e) => {
        // A Module that joined or left is told with its whole entry, so a Client learns of one it has never been told of.
        const m = e.type === "module" ? moduleMessage(e.module) : e;
        if (e.type === "module") toldSeats.set(e.module, seat(e.module));
        // Where a Fader module's Faders were found as it joined is where each stands: no touch, and what a wobble is told from.
        if (e.type === "module" && e.present && kindOf(e.module) === "fader") dark.joined(e.module, hub.controls(e.module).faders);
        for (const c of clients) c.send(m);
        if (e.type === "module") host.present(e.module, e.present); else host.control(e);
      },
      // A Control touched wakes, and with firstTouch "wake" the touch that woke is told to no Client and no Applet.
      heard: (e) => dark.control(e),
      // A Control let go because its Module left is told unless its press was swallowed: then no one was told it was down.
      letGo: (e) => dark.letGo(e),
      restoreScreen: (module) => shown.restore(module),
      // A Module with Lighting: its firmware says whether it lights each LED; then its Lights, and its LEDs with its bus time.
      // The Modules of one MasterHub share a USB clock: the group is the Base it is on, or itself where that is not known.
      firmware: (module, version) => { hub.setFirmware(module, version); leds.firmware(module, version); },
      restoreLights: (module) => { leds.restore(module, groupOf(module)); return shown.restore(module); },
      busTime: (module, report) => link.heard(module, report),
      gone: (module) => leds.left(module),
      sleptMs,
      // A name given, or a Module seen on a new port: kept at once, outside every Snapshot, so no undo, redo or Preset changes
      // which Module has which name.
      named: (module) => {
        keepNames();
        followWindows(); // a Module that has a table of its own has it under whatever name it is given
        tellSeats(module);
        // A Base that has become known is the group of the Modules on it: one that joined before, in a group of its own,
        // joins the Base's now, and shares its bus time and its commits.
        for (const lit of hub.names()) if (hasLights(lit)) leds.regroup(lit, groupOf(lit));
      },
      // That Module's join ended with no announce, so what `named` left to the announce is told now: the name with its entry,
      // absent, as a `hello` lists it from the moment the name was given.
      unannounced: (module) => {
        const m = moduleMessage(module);
        for (const c of clients) c.send(m);
      },
    });
    // The hand on a simulated MasterHub works the Module this Service means by each name.
    o.simulated?.follow((module) => hub.modules.binding(module));
    // Only now, holding the port, does the Store change files: a second Service has already failed at serve() and touched none.
    // It takes its turn before any save, so it never sets aside a state.json this Service wrote.
    await store.tidy();
    const started = o.transport.start(lifecycle);
    if (started) await started;
  } catch (e) {
    // A start that fails leaves nothing running and writes nothing more, as main.ts, which exits at once, would: `stopped` holds
    // back the saved Placements' start and every change, and the Store drops a save still pending (a first start's Drift). Each
    // stop runs whether or not the one before it threw, so the port is let go and the uploads' folder removed whatever happens.
    stopped = true;
    dark.stop(); // nothing is timed any more
    try {
      try { await atMost(Promise.all([shown.stop(), leds.stop()]), timings.handBackWaitMs); } finally {
        try { await host.stop(); } finally {
          try { await output.stop(); } finally {
            try { await server.stop(true); } finally { await store.close(); }
          }
        }
      }
    } catch (err) {
      log(`could not stop everything after the failed start: ${(err as Error).message}`);
    }
    throw e;
  }

  // After a resume the Key and Dial modules are back in hardware mode with no leave or join, so every Module is re-joined as
  // soon as the tick reports it: a pass. The Base, Fader and Knob modules are back at once; the Key and Dial joins wait in
  // awake() (lifecycle.ts) until resumeSettleMs after the last sleep, so no software-mode SET goes out before the wake has
  // settled, and there is no second settle here. A resume reported while a pass's re-joins run means one more pass when they
  // end, however many come; it is logged when it is reported, so each pass logs once. A sleep that falls inside a join is
  // caught by the join itself (see joinScreen in lifecycle.ts); one that falls after its GETs, by the next pass.
  let passing = false; // a pass's re-joins are running
  let again = false; // a resume was reported while they ran: one more pass when they end
  async function pass(): Promise<void> {
    passing = true;
    do {
      again = false;
      try { await lifecycle.resumed(); } catch (e) { log(`re-join failed: ${(e as Error).message}`); }
    } while (again && !stopped);
    passing = false;
  }
  const unwatch = o.resume?.((awayMs) => {
    if (stopped || (passing && again)) return;
    log(`resumed after ${Math.round(awayMs / 1000)} s: re-joining`);
    if (passing) again = true; else void pass();
  }, sleptMs);

  let stopping: Promise<void> | undefined;
  const stop = () => (stopping ??= (async () => {
    stopped = true;
    unwatch?.();
    // A Service that stops while dark leaves no Module dark: each is sent what is in force, as if awake, and then all of the
    // stop is as ever. Nothing more goes dark. No Client is told: none is left to tell.
    const woke = shown.dark();
    dark.stop();
    shown.setDark(false);
    for (const module of hub.names()) if (kindOf(module) === "key") endProbe(module); // every probe ends with the Service, and is told
    lifecycle.stopping(); // before anything settles, so a join that finishes during shutdown is not announced
    // The pending save first, so a hand-back that hangs or fails cannot lose it; and a failed save never stops the hand-back.
    // A save still failing now is logged again, whatever was logged before: what is not saved now is lost at the next start.
    // A pin or unpin still being written finishes first, so the save carries it.
    await keeping;
    await naming;
    await windowing;
    await settling;
    try {
      const failed = await store.flush();
      if (failed !== undefined) log(`could not save state at stop: ${failed}`);
    } catch (e) { log(`could not save state at stop: ${(e as Error).message}`); }
    // The Shown layer next, so no compose starts and none sends its picture after hand-back; but a compose that takes long
    // cannot hold hand-back up.
    await atMost(shown.stop(), timings.handBackWaitMs);
    // Then every Placement is told to stop: its onStop functions get appletStopMs while the hand-back goes on, then its Worker
    // is ended. What it showed on the Screens is cleared, unseen, as nothing is composed any more (the hand-back gives the
    // Screens back). Each Light it showed is queued back to the hand-set Light at once, and those go out before the Output
    // stops, within handBackWaitMs in all: what has not gone by then is dropped, as everything else pending is.
    const applets = host.stop();
    // Every LED of every Module that lights each LED goes back to its Light, at once, whatever was on its way; a Module that
    // lights whole Lights had its Lights queued back as each Placement's LEDs were cleared just now. Bounded as the rest is.
    const ledsBack = atMost(leds.stop(), timings.handBackWaitMs);
    // A stop while dark has just queued what waking sends, and waits for all of it, the Screens' brightness too: the Lights go
    // one report per lightIntervalMs to a Module, and a Module that joined in the dark is sent every property of every Light,
    // so that wait is as long as the most there can be to send (wakeAtStopMs), and ends as soon as it has gone. A stop while
    // awake waits as it always did.
    await atMost(Promise.all(hub.names().filter((module) => woke || hasLights(module)).map((module) => output.drained(module))), woke ? wakeAtStopMs(timings) : timings.handBackWaitMs);
    await ledsBack;
    try { await output.stop(); } finally {
      try { await lifecycle.handBack(); } finally {
        try { await o.transport.stop(); } finally {
          try { await applets; } finally {
            try { await server.stop(true); } finally { await store.close(); } // last: nothing reads an uploaded file any more
          }
        }
      }
    }
  })());
  return { hostname: server.hostname!, port: server.port!, stop, leds };
}
