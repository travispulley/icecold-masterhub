// The Module lifecycle: what happens when a Module joins or leaves, and the hand-back on exit.
import { SLEPT_MIN_MS, type Timings } from "./constants";
import type { ControlEvent, LightKind, ModuleChange, ScreenKind } from "./messages";
import type { MasterHub } from "./masterhub";
import { isLightKind, isScreenKind, type ModuleName } from "./modules";
import type { Output } from "./output";
import { parseInput } from "./protocol/parse";
import { fadersOf, firmwareOf, GEOMETRY_REPLY, GET, hex, isOpenFirmware, modeReport } from "./protocol/reports";
import type { Attached, Transport, TransportListener } from "./transport/types";

export interface LifecycleDeps {
  transport: Transport;
  output: Output;
  hub: MasterHub;
  timings: Timings;
  log: (line: string) => void;
  /** Where Control events go, and the news that a Module joined or left (every connected Client). */
  event: (e: ControlEvent | ModuleChange) => void;
  /**
   * Asked of each Control event an input report makes, before `event` is told of it: false, and it is told to no one (the
   * first touch in the dark, which only wakes). The held state has changed all the same, so a Fader's position is right.
   * Not asked of what the Service makes itself: a Control let go because its Module left (see `letGo`), a Fader found
   * elsewhere at a join.
   */
  heard?: (e: ControlEvent) => boolean;
  /**
   * Asked of each release the Service makes because a Module left with that Control down, before `event` is told of it:
   * false, and it is told to no one (its press was not told either: the first touch in the dark, which only wakes).
   */
  letGo?: (e: ControlEvent) => boolean;
  /** Queues the brightness and the picture that show on an attached Screen (the Shown layer's restore); resolves once they are queued. */
  restoreScreen: (module: ModuleName) => Promise<void>;
  /** Queues every property of every Light that shows on an attached Module with Lighting (the Shown layer's restore); resolves once queued. */
  restoreLights: (module: ModuleName) => Promise<void>;
  /** The kernel's time slept (the Service's clock, see sleep-clock.ts), which a join reads to notice that the machine slept; tests move it on. */
  sleptMs: () => number;
  /**
   * A Module was given its name, or was seen on another port than before: what is kept of the names has changed, and so may
   * where other Modules sit. Called as the Module's join begins, before anything is sent to it.
   */
  named?: (module: ModuleName) => void;
  /**
   * The join of a Module that `named` was called for has ended with no announce: it was ignored for its geometry, it failed,
   * or the Module left meanwhile. Called once for that join, and never once the Service has begun to stop. Whoever left the
   * news of the name to the announce tells it now.
   */
  unannounced?: (module: ModuleName) => void;
  /**
   * The firmware version a Module with Lighting answered with as it joined: called after the read, before its Lights are
   * restored. It says whether the Module lights each LED (a version beginning with 9: the open firmware).
   */
  firmware?: (module: ModuleName, version: string) => void;
  /**
   * Asked of every input report of a Module with Lighting, joined or joining, before it is parsed: true, and the report was a
   * bus time report (the open firmware's answer to `82`), which has been used and goes no further.
   */
  busTime?: (module: ModuleName, report: Uint8Array) => boolean;
  /** A Module that was attached under that name is gone, joined or still joining: nothing is sent to it any more. */
  gone?: (module: ModuleName) => void;
}

interface Joining {
  m: Attached;
  name: ModuleName; // the Module name it is driven under
  owner: boolean; // false for a Module whose serial another attached Module reports: ignored, never sent anything
  unsaid: boolean; // `named` was called for this join, and neither an announce nor `unannounced` has followed yet
  software: boolean; // the last mode SET sent to it was software mode (Key and Dial modules)
  gone: boolean;
  present: boolean;
  moved: Set<number>; // Faders an input report has moved since the join began: a GET `33` reply is older than these
}

export interface Lifecycle extends TransportListener {
  /** The Service has begun to stop: no join announces and no input is heard from now on. */
  stopping(): void;
  /** Hands back (SET mode 0) every Key and Dial module that may be in software mode. */
  handBack(): Promise<void>;
  /**
   * Every attached Module leaves and joins again without being closed: Clients see present false, then true once its held
   * state is back. A Module whose re-join fails is tried once more rejoinRetryMs later if it is still attached. Resolves once
   * every re-join has finished: announced, failed for good, or its Module left. A Module ignored for its serial stays ignored.
   *
   * After a real resume the Key and Dial modules are in hardware mode, so the re-join is the join itself: the settle (awake(),
   * resumeSettleMs after the last sleep), then the software-mode SET, sent once, never a GET before it. The Base, Fader and Knob
   * modules have no settle and are back at once, and so is a Roller module, which is sent only its firmware GET (see joinPlain). A Module still in software mode when it is re-joined (a sleep too short for
   * its firmware to notice) gets that same SET, which changes nothing: the SET only sets a flag, and the firmware resumes its animation when the flag
   * is 0 and does nothing when it is 1 (what the vendor firmware does, Key and Dial alike).
   *
   * Every GET a re-join sends, and why each is safe:
   * - Key `3b` and Dial `4b` (geometry): sent after the SET and its wait, and answered in either mode anyway
   *   (what the vendor firmware does).
   * - Base, Fader, Knob and Roller `2e` (firmware version) and Fader `33` (positions): the M0 firmware has no hardware mode and
   *   every GET is a plain read (what the vendor firmware does).
   *
   * No re-join sends the Dial its `48` (firmware version), the one GET that wedges it in hardware mode (same table, row
   * `38`/`48`, whose "Answered in hardware mode?" column says no): the serial was asked at its first join, and what came back
   * is reused (see joinScreen), even when the reply was empty or the call failed. So no re-join sends a Key or Dial module a
   * GET that can wedge it, whatever the firmware's timing after a wake turns out to be.
   *
   * Then brightness, picture and Lighting, as for any join.
   */
  resumed(): Promise<void>;
  /** Whether a Module is attached under that name now: joined or joining. */
  attached(module: ModuleName): boolean;
  /**
   * The Modules attached under these names leave, `change` is made (to which Module has which name), and each joins again,
   * under the name it has now, as after a resume: none is closed, and a Key or Dial module is sent the software-mode SET it
   * already had, which changes nothing. Resolves once those joins have ended.
   *
   * Each of those joins sends its Module nothing until every write the Output had handed over for that Module has ended (a
   * picture is several reports, and a Lighting report may be going out): a resume's re-join comes seconds after the last write,
   * this one comes at once, and nothing says what a Key module makes of a feature report between two chunks of a picture. A
   * Module pulled out during that wait is not joined, and a stop during it still hands back a Key or Dial module.
   */
  renamed(names: ModuleName[], change: () => void): Promise<void>;
}

export function createLifecycle(d: LifecycleDeps): Lifecycle {
  const { transport, output, hub, timings, log, sleptMs } = d;
  const modules = new Map<string, Joining>();
  const owner = new Map<ModuleName, string>(); // by Module name, the id of the Module that is joined or joining under it
  // The Dial's firmware version by serial, read at that serial's first join and reused by every later join of it, so that a
  // join after the first sends the Dial no GET `48` (see joinScreen). An empty reply is kept as "" (asked, no version).
  const dialFirmware = new Map<string, string>();
  let stopped = false;
  // The time slept that the joins have accounted for, and when the settle after the last sleep they saw ends (performance.now()).
  // Shared by every join and moved only by awake(), so a sleep at any moment (before the tick reports it, during a retry's
  // wait, between passes, inside another join) is settled before the next software-mode SET goes out.
  let mark = sleptMs(), settledAt = 0;

  const dead = (j: Joining) => j.gone || stopped;

  /**
   * Resolves once the machine has not slept for a full resumeSettleMs (6 s; at once when it has not slept since the mark), with
   * the mark as it then stands. A sleep it sees moves the mark and starts the settle again, and every join in here waits it
   * out, not only the one that saw it. This is the only settle after a wake: the Service starts a pass as soon as the tick
   * reports one, and the Key and Dial joins wait here before their software-mode SET.
   */
  async function awake(): Promise<number> {
    for (;;) {
      const slept = sleptMs();
      if (slept - mark >= SLEPT_MIN_MS) { mark = slept; settledAt = performance.now() + timings.resumeSettleMs; }
      const wait = settledAt - performance.now();
      if (wait <= 0) return mark;
      await Bun.sleep(wait);
    }
  }

  /**
   * A Module that has no Lighting and no Screen (the Roller module): its firmware version is read (GET `2e`, read from the
   * device: protocol.md, "Roller module"), and it is announced. It is sent nothing else: no attachment to the Output (so a
   * write queued for its name is dropped, never made), no Lights restored (protocol.md, "Never-send list"). The read only
   * names the version in the log: a Roller module that does not answer it is announced all the same, with `firmware=unknown`,
   * because hearing it needs nothing from the read. It is heard from its announce on, as every Module is.
   */
  async function joinPlain(j: Joining): Promise<void> {
    let firmware = "";
    try { firmware = firmwareOf(await transport.getFeature(j.m.id, GET.firmware.roller)); } catch (e) {
      if (dead(j)) return;
      log(`could not read the firmware version of ${j.name} serial=${j.m.serial}: ${(e as Error).message}`);
    }
    finish(j, firmware === "" ? "unknown" : firmware);
  }

  async function joinLit(j: Joining, kind: LightKind): Promise<void> {
    const firmware = firmwareOf(await transport.getFeature(j.m.id, GET.firmware[kind]));
    if (dead(j)) return;
    output.attach(j.name, j.m.id, isOpenFirmware(firmware)); // the open firmware takes one output report every 3 ms, Lighting or not
    d.firmware?.(j.name, firmware);
    await d.restoreLights(j.name);
    if (dead(j)) return;
    if (kind === "fader") {
      let at: number[] | undefined;
      try { at = fadersOf(await transport.getFeature(j.m.id, GET.faders)); } catch (e) {
        if (dead(j)) return;
        // No reply: the Fader module is announced anyway, with the held positions; the next move brings each Fader up to date.
        log(`could not read the Fader positions serial=${j.m.serial}: ${(e as Error).message}; keeping the held ones`);
      }
      if (dead(j)) return;
      // Faders that differ from the held positions are reported before the announce, except those an input report has moved meanwhile.
      if (at) for (const e of hub.setFaders(j.name, at, j.moved)) d.event(e);
    }
    await output.drained(j.name);
    finish(j, firmware);
  }

  /**
   * The settle, software mode, its wait, the geometry check and, at a Dial serial's first join only, the firmware read; then the
   * brightness and picture that show on it.
   *
   * After a sleep the firmware drops the Module to hardware mode not at the suspend but once it notices the bus again: its
   * timer task looks about every 200 ms and, on activity, clears the software-mode flag (what the vendor firmware does).
   * A software-mode SET that lands before that clear is undone, and a GET after it other than the
   * geometry GET (the Dial's `48`) wedges the Module. So no SET goes out until the wake has settled (awake()). And the join
   * checks for a sleep itself, since on wake its own continuation runs before the resume tick can report it: just before each
   * GET it reads the time slept, and if the machine slept since the mark it settled on, it starts over from the settle. That
   * mark is the one awake() returned, held from just before the SET: the shared mark may have been moved by another join in
   * the meantime.
   *
   * The Dial's `48` goes out at most once per serial per process, at its first join (as a rule when the Service starts): the
   * serial is marked as asked before the call, and what it answered is then kept in dialFirmware. Every later join of that
   * serial (a re-join after a resume, its retry, a fresh join after the Transport reopened the node, a replug) reuses it, so the
   * only GET it sends is the geometry GET, which the firmware answers in either mode: a SET that did not hold leaves the Dial in
   * its animation, and cannot wedge it. A `48` whose reply is empty went unanswered (the Dial was in hardware mode, so it may
   * already be in trouble): that is logged once, the version is kept as unknown (`firmware=unknown` on every `joined` line of
   * that serial), and the Dial is never sent `48` again. A `48` call that fails fails that join, as any failed call does, and
   * the version is unknown in the same way: no later join of that serial sends `48`.
   */
  async function joinScreen(j: Joining, kind: ScreenKind): Promise<void> {
    const { id } = j.m;
    // Before the settle and the SET, so a stop while either is under way still hands the Module back; the hand-back must not
    // miss one still in software mode. A mode-0 SET to a Module already in hardware mode is queued, in one of the firmware's 64
    // slots, and drained with no effect once the next software-mode SET suspends the animation, so one per stop is harmless
    // (what the vendor firmware does).
    j.software = true;
    const settledOn = await awake();
    if (dead(j)) return;
    await transport.setFeature(id, modeReport(kind, true));
    await Bun.sleep(timings.softwareModeWaitMs);
    if (dead(j)) return;
    const slept = () => {
      if (sleptMs() - settledOn < SLEPT_MIN_MS) return false;
      log(`${j.name} serial=${j.m.serial}: the machine slept while it was joining, starting again`);
      return true;
    };
    if (slept()) return joinScreen(j, kind);
    const geometry = await transport.getFeature(id, GET.geometry[kind]);
    if (dead(j)) return;
    if (hex(geometry, 13) !== GEOMETRY_REPLY[kind]) {
      await transport.setFeature(id, modeReport(kind, false));
      j.software = false;
      log(`ignored ${j.name} serial=${j.m.serial} geometry ${hex(geometry, 13)}`);
      return;
    }
    let firmware: string | undefined;
    if (kind === "dial") {
      let version = dialFirmware.get(j.m.serial);
      if (version === undefined) {
        if (slept()) return joinScreen(j, kind);
        dialFirmware.set(j.m.serial, ""); // asked: never again, even if the call fails
        version = firmwareOf(await transport.getFeature(id, GET.firmware.dial));
        dialFirmware.set(j.m.serial, version);
        if (version === "") log(`${j.name} serial=${j.m.serial}: no firmware version in the reply`);
      }
      firmware = version === "" ? "unknown" : version;
    }
    if (dead(j)) return;
    // Attached first, so a change that lands from now on is queued; then the brightness and the picture that show on it.
    output.attach(j.name, id);
    await d.restoreScreen(j.name);
    if (dead(j)) return;
    await output.drained(j.name);
    finish(j, firmware);
  }

  function finish(j: Joining, firmware?: string): void {
    if (dead(j)) return;
    j.present = true;
    j.unsaid = false;
    hub.setPresent(j.name, true);
    log(`joined ${j.name} serial=${j.m.serial}${firmware === undefined ? "" : ` firmware=${firmware}`}`);
    d.event({ type: "module", module: j.name, present: true });
  }

  /** The join has ended, or its Module has left: when it was named and never announced, that is said, once. */
  function unannounced(j: Joining): void {
    if (!j.unsaid || j.present || stopped) return;
    j.unsaid = false;
    d.unannounced?.(j.name);
  }

  /**
   * Starts a Module's join. Resolves "failed" when the join failed and said so; "ended" when it ended any other way: announced,
   * ignored, or cut short by a leave or the stop, which says nothing.
   *
   * `after` (a Module that was left only to change its name, see renamed): the Module is taken under its name at once, as in
   * any join, but nothing is sent to it before `after.quiet` resolves, and nothing at all when it has left or the Service is
   * stopping by then. `after.software`: whether it was in software mode when it was left; it still is, and is handed back at
   * a stop that comes during the wait.
   */
  function join(m: Attached, after?: { quiet: Promise<void>; software: boolean }): Promise<"failed" | "ended"> {
    // Its name is the one its serial is bound to, and a serial never seen before is bound now, to the lowest free name of its
    // kind: no Module is left out for being a second one. Only a Module that reports the serial of one already attached is.
    const taken = hub.modules.nameFor(m.kind, m.serial, m.port);
    if (taken !== undefined && owner.has(taken)) {
      modules.set(m.id, { m, name: taken, owner: false, unsaid: false, software: false, gone: false, present: false, moved: new Set() });
      log(`ignored ${m.kind} serial=${m.serial}: ${taken} is attached and reports the same serial`);
      return Promise.resolve("ended");
    }
    const { name, changed } = hub.modules.claim(m.kind, m.serial, m.port, (n) => owner.has(n));
    const j: Joining = { m, name, owner: true, unsaid: changed, software: after?.software ?? false, gone: false, present: false, moved: new Set() };
    modules.set(m.id, j);
    owner.set(name, m.id);
    if (changed) d.named?.(name);
    const begin = () => (isScreenKind(m.kind) ? joinScreen(j, m.kind) : isLightKind(m.kind) ? joinLit(j, m.kind) : joinPlain(j));
    const work = after ? after.quiet.then(() => (dead(j) ? undefined : begin())) : begin();
    // A Module that left during its join fails its next call: that is the abort, not news.
    return work.then(() => { unannounced(j); return "ended"; }, (e) => {
      if (dead(j)) return "ended";
      log(`could not join ${name} serial=${m.serial}: ${(e as Error).message}`);
      unannounced(j);
      return "failed";
    });
  }

  function leave(id: string): void {
    const j = modules.get(id);
    if (!j) return;
    modules.delete(id);
    j.gone = true;
    if (!j.owner) return;
    owner.delete(j.name);
    output.detach(j.name);
    d.gone?.(j.name);
    for (const e of hub.release(j.name)) if (d.letGo?.(e) !== false) d.event(e);
    if (j.present) {
      d.event({ type: "module", module: j.name, present: false });
      log(`left ${j.name} serial=${j.m.serial}`);
    }
    unannounced(j);
  }

  /**
   * A re-join after a resume or a change of name: a join that fails is tried once more rejoinRetryMs later, if the Module is
   * still attached. `after`: what the first try waits for (see join).
   */
  async function rejoin(m: Attached, after?: { quiet: Promise<void>; software: boolean }): Promise<void> {
    if ((await join(m, after)) !== "failed") return;
    await Bun.sleep(timings.rejoinRetryMs);
    if (stopped || !modules.has(m.id)) return; // the Module left meanwhile: a plug-in joins it as usual
    leave(m.id);
    await join(m);
  }

  return {
    joined(m) {
      if (!stopped) void join(m);
    },

    left: leave,

    input(id, report) {
      const j = modules.get(id);
      if (!j || !j.owner || stopped) return; // an ignored Module is never listened to
      // A bus time report is no Control's: it is the answer to a question asked while the Module joins, and after.
      if (isLightKind(j.m.kind) && d.busTime?.(j.name, report)) return;
      // A Module's Controls report from its announce on. Only the Fader module is heard while joining, so its GET `33` reply
      // cannot overwrite a newer move; Key and Knob-press reports are whole snapshots, so the first one after the announce is read against released state.
      if (!j.present && j.m.kind !== "fader") return;
      const events = hub.applyInput(j.name, parseInput(j.m.kind, report, hub.controls(j.name)));
      for (const e of events) {
        if (e.type === "fader" && !j.present) j.moved.add(e.index);
        if (d.heard?.(e) !== false) d.event(e);
      }
    },

    stopping() {
      stopped = true;
    },

    async handBack() {
      stopped = true;
      for (const j of modules.values()) {
        if (!j.software || j.gone || !isScreenKind(j.m.kind)) continue;
        try { await transport.setFeature(j.m.id, modeReport(j.m.kind, false)); j.software = false; } catch (e) {
          log(`could not hand back ${j.name} serial=${j.m.serial}: ${(e as Error).message}`);
        }
      }
      log("handed back");
    },

    async resumed() {
      if (stopped) return;
      const again = [...modules.values()].filter((j) => j.owner).map((j) => j.m);
      for (const m of again) leave(m.id);
      await Promise.all(again.map((m) => rejoin(m)));
    },

    attached: (module) => owner.has(module),

    async renamed(names, change) {
      const again = names.flatMap((n) => { const id = owner.get(n); return id === undefined ? [] : [modules.get(id)!]; });
      for (const j of again) leave(j.m.id);
      change();
      if (stopped) return;
      // In this same turn each is taken under its new name, so a leave or a stop from now on finds it; what the Output was
      // still sending it under its old name goes out first.
      await Promise.all(again.map((was) => rejoin(was.m, { quiet: output.quiet(was.m.id), software: was.software })));
    },
  };
}
