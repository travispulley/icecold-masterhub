// The simulated MasterHub: a Transport that stands in for the device, and referees the hardware's rules. It is any number of
// MasterHubs, each a Base with Modules on its pads, and every Module is refereed on its own. The tests run the Service on it, and `bun run sim` (src/simulate.ts) lets a person try the whole thing with no device; the Controls are
// operated through the Hand (hand.ts), which speaks in Keys, Faders, Knobs and the Dial rather than in reports.
// Its tables are written from protocol.md ("Safety rules", "Never-send list", "What the Service sends", "Images")
// and it never imports src/protocol/reports.ts, so a bug in the report builders cannot pass its own referee.
// Its Base, Fader and Knob modules run as either firmware: the vendor's, which lights whole Lights and takes none of the
// reports of every LED its own, or the open one, which keeps the contract's unit (open-unit.ts) and referees every one.
import { TIMINGS, type Timings } from "../constants";
import { BASE_PAD, lieOf, overlap, PADS, type Cells } from "../lie";
import type { Kind, Light, LightKind, ScreenKind } from "../messages";
import type { Attached, Transport, TransportListener } from "../transport/types";
import { inspectJpeg, PROVEN_MARKERS } from "./jpeg-shape";
import { OpenUnit, type UnitSource } from "./open-unit";

/** Which firmware a simulated Module with Lighting runs. */
export type Firmware = "vendor" | "open";

export interface FakeOptions {
  timings?: Timings;
  /** The Modules of the one MasterHub plugged in at start, in this order (default: one of each kind). */
  modules?: Kind[];
  /** Several MasterHubs plugged in at start, each its Modules in order; `modules` is then not read. */
  hubs?: Kind[][];
  /** Where the Faders of every Fader module sit at start. */
  faderPositions?: number[];
  geometry?: Partial<Record<ScreenKind, string>>;
  /**
   * How long after a wake the Key and Dial firmware clears software mode: its timer task notices the bus again within about
   * 200 ms (what the vendor firmware does), the default. The Service never waits on this itself (its resumeSettleMs outlasts it);
   * the fake models it in suspend().
   */
  wakeClearMs?: number;
  /**
   * Called with each violation the moment the referee finds it, as well as keeping it in `violations`. A violation is a rule
   * of the hardware the Service broke: in a simulation, a bug in the Service.
   */
  onViolation?: (violation: string) => void;
  /**
   * What every Module with Lighting (Base, Fader module, Knob module) runs: the vendor firmware (the default, so a test sees
   * what the device shows today) or the open firmware, which lights each LED. See setFirmware.
   */
  firmware?: Firmware;
}

export interface Received { at: number; id: string; type: "output" | "set" | "get"; bytes: Uint8Array }

// --- The referee's tables ---

/** The kinds of a MasterHub made with no list: the five a MasterHub has held since before the Roller module, and no Roller module (one is plugged in by naming it). */
const ALL_KINDS: Kind[] = ["base", "key", "fader", "knob", "dial"];
const IS_M0 = (k: Kind) => k === "base" || k === "fader" || k === "knob";
const IS_SCREEN = (k: Kind) => k === "key" || k === "dial";
const OUTPUT_LEN = (k: Kind) => (IS_M0(k) ? 64 : 320);
const FEATURE_LEN = 32, CHUNK_MAX = 312, IMAGE_LEN = 320;

const LIGHT_TARGET: Record<string, number> = { base: 0, fader: 1, knob: 2 };
const LIGHT_COUNT: Record<string, number> = { base: 1, fader: 5, knob: 3 };
const EFFECT_NAMES = ["off", "static", "breathing", "strobe", "spring", "cycling", "random", "wave", "water", "rainbow"] as const;
const LIGHTING_CMDS = [0x2c, 0x2d, 0x2e];

/** What the Service may send, per family (protocol.md "What the Service sends"). The Key image report 02 36 is not in it: the Service sends whole-panel images only. */
const ALLOWED_OUTPUT: Record<Kind, number[]> = { base: LIGHTING_CMDS, fader: LIGHTING_CMDS, knob: LIGHTING_CMDS, key: [0x35], dial: [0x45], roller: [] };
const ALLOWED_SET: Record<Kind, number[]> = { base: [], fader: [], knob: [], key: [0x3a, 0x34], dial: [0x49, 0x44], roller: [] };
const ALLOWED_GET: Record<Kind, number[]> = { base: [0x2e], fader: [0x2e, 0x33], knob: [0x2e], key: [0x3b], dial: [0x4b, 0x48], roller: [0x2e] };
const MODE_CMD: Record<string, number> = { key: 0x3a, dial: 0x49 };
/** The one GET the Key and Dial firmware answers in hardware mode too (what the vendor firmware does). */
const GEOMETRY_GET: Record<string, number> = { key: 0x3b, dial: 0x4b };

/** The never-send list (protocol.md), so a violation can name it. */
const NEVER_OUTPUT: Record<Kind, number[]> = {
  base: [0x2a, 0x2b, 0x2f, 0x31, 0x32, 0x33, 0x49, 0x4a],
  fader: [0x2a, 0x2b, 0x2f, 0x31, 0x32, 0x33, 0x49, 0x4a],
  knob: [0x2a, 0x2b, 0x2f, 0x31, 0x32, 0x33, 0x49, 0x4a],
  key: [0x34, 0x38, 0x39, 0x3a],
  dial: [0x44, 0x47, 0x48, 0x49],
  roller: [], // none: ALLOWED_OUTPUT has nothing for it either, so any output report to it is a violation
};
const NEVER_SET: Record<Kind, number[] | "any"> = {
  base: "any", fader: "any", knob: "any",
  key: [0x35, 0x39, 0x3c, 0x3d, 0x3e],
  dial: [0x45, 0x48, 0x4b, 0x4c, 0x4d],
  roller: "any",
};

const GEOMETRY: Record<ScreenKind, string> = {
  key: "3b 0b 14 03 05 0f e0 01 10 01 01 48 48",
  dial: "4b 0b 14 00 00 00 f0 00 f0 00 01 f0 f0",
};
const SCREEN_SIZE = { panel: [480, 272], dial: [240, 240] } as const;

/** What a Module on the open firmware answers GET 2e with: its first character, 9, is what tells it apart. */
const FIRMWARE_OPEN = "90.00.01.00";
/** The reports of every LED its own, which only the open firmware takes; 80 (streamed colours) is not sent yet, to either. */
const LED_CMDS = [0x82, 0x83, 0x84, 0x85];
/** How many LEDs a Module of each kind with Lighting has. */
const LED_COUNT: Record<string, number> = { base: 22, fader: 40, knob: 9 };
/** How far apart the frame numbers of two simulated MasterHubs are, so that no two agree: each is on a USB controller of its own. */
const HUB_FRAMES_APART = 104729;
/** An open unit's frame number is read at least this often, so its bus time never misses a turn of the 2048 (see OpenUnit.tick). */
const FRAME_READ_MS = 250;
const FIRMWARE_M0 = "01.00.05.00", FIRMWARE_DIAL = "01.00.04.00", FIRMWARE_ROLLER = "01.00.03.01"; // the Fader and Knob modules', the Dial module's and the Roller module's, as read from the device

/**
 * Where Modules sit on a simulated MasterHub: on the real pads of lie.ts, each a USB port below the Base's top hub (`1.1.3`),
 * with the Base's own controller at BASE_PAD (`1.4.4`), as on the one real Base seen. The first Module of each kind on a Base
 * is put where a Module of that kind lay in one of the two arrangements seen on the device, by the MasterHub's number (0 for
 * the first), except that a MasterHub made with a Roller module in its list lies in arrangement 1 whatever its number (below):
 * - 0, 2, 4 …, as the device first lay: the Key module on `1.1.3`, hanging one row over the top of the Base; under it the
 *   Dial module on `3.1` at the left and the Knob module on `4.2` at the right; the Fader module on `1.2.2` along the bottom.
 * - 1, 3, 5 …, as it lies now: the Key module on `3.1`, hanging two columns over the left; the Dial module on `1.1.3` at the
 *   top right, the Knob module on `2.1` under it, turned half a turn; the Fader module on `1.2.2` along the bottom.
 * So two simulated MasterHubs show an overhang each way and a turned Module. Every further Module is put by padFor.
 * The Roller module lies in arrangement 1 on `1.4.3`, as it lies on the desk, across row 0 and hanging two cells over the left
 * edge; it is the one pad there where it overlaps no other Module. Arrangement 1 is the only arrangement found that holds a
 * Module of every kind at once, so a MasterHub made with a Roller module in its list lies in it whatever its number
 * (arrangementOf); one made without lies by its number, as before. Arrangement 0 holds no Roller module: its four Modules cover
 * the Base and a Roller module overlaps one of them on every pad, so one that comes later onto a MasterHub lying in it takes
 * padFor's last resort (the first pad no Module is on) and a Client draws that MasterHub kind by kind. Which arrangement a
 * MasterHub lies in is decided once, when it is made.
 */
const ARRANGEMENTS: readonly Readonly<Partial<Record<Kind, string>>>[] = [
  { key: "1.1.3", dial: "3.1", knob: "4.2", fader: "1.2.2" },
  { key: "3.1", dial: "1.1.3", knob: "2.1", fader: "1.2.2", roller: "1.4.3" },
];
/** The arrangement that holds a Module of every kind, the Roller module's included: the one the desk lies in now. */
const ROLLER_ARRANGEMENT = 1;
/** A port a test may name as a pad: one below the Base's top hub, two or three port numbers of four-port hubs. It may be one the table of pads does not hold, as on a Base wired differently. */
const PAD_SHAPE = /^[1-4](\.[1-4]){1,2}$/;
/** The Base's face, as lie.ts has it: columns 0 to 3 and rows 0 to 5. */
const FACE = lieOf("base", BASE_PAD)!.cells;
/** How many of the cells a Module covers lie off its Base's face: those of a Module that hangs over an edge. */
const offBase = (c: Cells) => {
  const across = Math.max(0, Math.min(c.column + c.columns, FACE.column + FACE.columns) - Math.max(c.column, FACE.column));
  const down = Math.max(0, Math.min(c.row + c.rows, FACE.row + FACE.rows) - Math.max(c.row, FACE.row));
  return c.columns * c.rows - across * down;
};
/** The port of the top hub of the simulated MasterHub of that number (0 for the first): each is on a port of its own. */
const topHub = (hub: number) => `1-${hub + 1}`;

/** What add and plug throw when a Module is to come onto a simulated Base that has a Module on each of its pads. */
export class NoFreePad extends Error {
  constructor(hub: number) {
    super(`the Base of MasterHub ${hub + 1} has no free pad: there is a Module on each of its ${Object.keys(PADS).length}`);
    this.name = "NoFreePad";
  }
}

/**
 * One simulated Module, plugged in or not: its serial number, the MasterHub it is on and its pad there, and, for a Fader
 * module, where its Faders sit (a Fader stays where it is while its Module is out).
 */
export interface Unit { serial: string; kind: Kind; hub: number; pad: string; faders: number[] }

const hexOf = (b: Uint8Array, n = 12) => Array.from(b.subarray(0, n), (x) => x.toString(16).padStart(2, "0")).join(" ") + (b.length > n ? " .." : "");
const parseHex = (s: string, len: number) => { const b = new Uint8Array(len); s.trim().split(/\s+/).forEach((x, i) => (b[i] = parseInt(x, 16))); return b; };
const allZero = (b: Uint8Array, from: number) => { for (let i = from; i < b.length; i++) if (b[i] !== 0) return false; return true; };
const colourOf = (r: number, g: number, b: number) => "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Every M0 Module powers up in the rainbow at full brightness. */
const powerOnLight = (): Light => ({ colour: "#ffffff", brightness: 100, effect: "rainbow" });

interface Attachment {
  id: string;
  kind: Kind;
  serial: string;
  unit: Unit;
  plugged: boolean;
  mode: "hardware" | "software"; // what the Module is in
  sentSoftware: boolean; // whether the last mode SET sent to it was software mode (the lockup rule's test)
  asleep: boolean; // suspended, and no software-mode SET has come since: a GET but the geometry GET is a violation, before the clear too
  wedgedFlag: boolean;
  softwareAt: number;
  lastLightAt: number;
  lastOutputAt: number; // when the last output report reached it: what an open unit's pace is refereed by
  slowMs: number;
  failing: number; // how many more writes fail without reaching it
  writing: number; // how many write() calls to it have not ended yet
  midWrite: Received[]; // the feature calls that reached it while one had not
  lights: Light[];
  /** The contract's unit, on a Module that runs the open firmware; none on the vendor firmware. Unplugging loses it: all of it is in RAM. */
  open?: OpenUnit;
  brightness?: number;
  images: Uint8Array[];
  assembly: { expect: number; parts: Uint8Array[]; broken: boolean; dropped: boolean }; // dropped: a chunk came in hardware mode, so the picture is not shown
  log: Received[];
}

export class FakeMasterHub implements Transport {
  violations: string[] = [];
  private t: Timings;
  private wakeClearMs: number;
  private atts: Attachment[] = [];
  private listener?: TransportListener;
  private stopped = false;
  private seq = 0;
  private faders: number[]; // where a new Fader module's Faders sit
  private geometry: Record<ScreenKind, string>;
  private initial: Kind[][];
  private lying = new Map<number, number>(); // the arrangement (index into ARRANGEMENTS) each MasterHub made with a list of kinds lies in, decided when it was made
  private made: Unit[] = []; // every simulated Module there has been, in the order they were made
  private unanswered = new Set<number>();
  private onViolation?: (violation: string) => void;
  private firmware: Firmware;
  private frames?: ReturnType<typeof setInterval>;
  /** Each MasterHub's USB clock where a test made it run at a rate of its own: it read `at` frames at `since`, and counts `rate` frames a millisecond. */
  private usbClocks = new Map<number, { at: number; since: number; rate: number }>();

  constructor(o: FakeOptions = {}) {
    this.firmware = o.firmware ?? "vendor";
    this.t = o.timings ?? TIMINGS;
    this.onViolation = o.onViolation;
    this.wakeClearMs = o.wakeClearMs ?? 200;
    this.initial = o.hubs ?? [o.modules ?? ALL_KINDS];
    this.initial.forEach((kinds, hub) => this.decideArrangement(hub, kinds));
    this.faders = (o.faderPositions ?? [0, 0, 0, 0, 0]).slice(0, 5);
    while (this.faders.length < 5) this.faders.push(0);
    this.geometry = { ...GEOMETRY, ...o.geometry };
  }

  // --- Transport ---

  /** Plugs the configured Modules in (announced on the next microtask, as a real scan would). */
  start(listener: TransportListener): void {
    this.listener = listener;
    this.stopped = false;
    queueMicrotask(() => { this.initial.forEach((kinds, hub) => { for (const k of kinds) this.add(k, hub); }); });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.listener = undefined;
    clearInterval(this.frames);
    this.frames = undefined;
  }

  async write(id: string, reports: Uint8Array[]): Promise<void> {
    const a = this.live(id);
    if (a.failing > 0) { a.failing--; throw new Error(`write to ${id} failed`); } // it never reached the Module
    const now = performance.now();
    for (const r of reports) {
      a.log.push({ at: now, id, type: "output", bytes: r.slice() });
      this.output(a, r, now);
    }
    a.writing++;
    try {
      if (a.slowMs > 0) await Bun.sleep(a.slowMs);
      if (!a.plugged) throw new Error(`Module ${id} went away during the write`);
    } finally { a.writing--; }
  }

  async setFeature(id: string, report: Uint8Array): Promise<void> {
    const a = this.live(id);
    this.note(a, { at: performance.now(), id, type: "set", bytes: report.slice() });
    this.feature(a, report);
  }

  async getFeature(id: string, reportId: number): Promise<Uint8Array> {
    const a = this.live(id);
    const now = performance.now();
    const req = new Uint8Array(FEATURE_LEN);
    req[0] = reportId;
    this.note(a, { at: now, id, type: "get", bytes: req });
    if (!ALLOWED_GET[a.kind].includes(reportId)) {
      this.violate(a, "not-allowed GET", req);
      throw new Error(`GET ${reportId.toString(16)} is not on ${a.kind}'s allow list`);
    }
    if (a.kind === "key" || a.kind === "dial") {
      if (!a.sentSoftware) {
        this.violate(a, "lockup: GET while the last mode SET was not software mode", req);
        a.wedgedFlag = true;
        throw new Error(`${a.kind} Module did not answer`);
      }
      // Before the firmware's clear the GET is still answered, but whether it lands before the clear is a bet on timing.
      if (a.asleep && reportId !== GEOMETRY_GET[a.kind]) this.violate(a, "after a suspend: GET before software mode was sent again", req);
      if (a.wedgedFlag || a.mode !== "software") throw new Error(`${a.kind} Module did not answer`);
      if (now - a.softwareAt < this.t.softwareModeWaitMs - 2) this.violate(a, `wait: GET ${Math.round(now - a.softwareAt)} ms after software mode`, req);
    }
    if (this.unanswered.has(reportId)) throw new Error(`${a.kind} Module did not answer GET ${reportId.toString(16)}`);
    return this.reply(a, reportId);
  }

  /** Keeps a feature call in the Module's log, and apart when it came while an output write to the Module was still under way. */
  private note(a: Attachment, call: Received): void {
    a.log.push(call);
    if (a.writing > 0) a.midWrite.push(call);
  }

  // --- Test controls ---

  /** The serial of the `n`th Module of a kind this simulation makes: `FAKE-key`, then `FAKE-key-2`. */
  private serialFor(kind: Kind, n: number): string { return n === 1 ? `FAKE-${kind}` : `FAKE-${kind}-${n}`; }

  /**
   * The simulated Module of that serial, made on that MasterHub (default the first) when there is none. On another MasterHub
   * than `hub` says, it is moved there; on another pad than `pad` says, it is moved onto that one. Made or moved with no pad
   * named, it is put where padFor says; neither made nor moved, it stays where it was, as a Module plugged in again does.
   */
  private unit(kind: Kind, serial: string, hub?: number, pad?: string): Unit {
    const u = this.made.find((x) => x.serial === serial && x.kind === kind);
    const on = hub ?? u?.hub ?? 0;
    if (u && on === u.hub && (pad === undefined || pad === u.pad)) return u;
    const at = pad === undefined ? this.padFor(kind, on, u) : this.namedPad(kind, on, pad, u);
    if (!u) {
      const made: Unit = { serial, kind, hub: on, pad: at, faders: [...this.faders] };
      this.made.push(made);
      return made;
    }
    u.hub = on;
    u.pad = at;
    return u;
  }

  /**
   * The pad a Module of that kind is put on as it comes onto that MasterHub (`unit`: the Module moving there, which leaves its
   * old pad). Every other Module made on that Base holds its pad, plugged in or not: one pulled out keeps its pad, so it comes
   * back where it was when it is plugged in again. In this order:
   * - the first Module of its kind there takes the pad of its kind in that MasterHub's arrangement (ARRANGEMENTS);
   * - any other, and the first when that pad is held or the Module would overlap one there, takes, of the pads on which it
   *   overlaps no Module there, the one where the fewest of its cells lie off the Base, and of those the first in the table's
   *   order (`1.1.1`, `1.1.2` … `4.4`). A Module hangs over a real Base by two cells at most, as far as has been seen, so the
   *   pad that keeps it most on the Base is the likeliest place a person would put it; the first that fits could leave three
   *   of a Key module's four columns off the Base;
   * - one that fits nowhere takes the first pad no Module there is on. It overlaps, and a Client that draws the Base as it lies
   *   falls back to drawing it kind by kind: so it is with a Module added to a MasterHub that has one of each kind, since
   *   those cover 28 cells and a Base has 24, and on a real Base it would not fit either.
   * A Base is always on its controller's port. A Base with a Module on each of its 27 pads takes no more: NoFreePad.
   */
  private padFor(kind: Kind, hub: number, unit?: Unit): string {
    if (kind === "base") return BASE_PAD;
    const there = this.made.filter((u) => u.hub === hub && u.kind !== "base" && u !== unit);
    const held = new Set(there.map((u) => u.pad));
    const covered = there.flatMap((u) => lieOf(u.kind, u.pad)?.cells ?? []); // a pad the table does not hold covers no cell it knows
    const fits = (pad: string) => !held.has(pad) && !covered.some((c) => overlap(c, lieOf(kind, pad)!.cells));
    const own = there.some((u) => u.kind === kind) ? undefined : ARRANGEMENTS[this.arrangementOf(hub)][kind];
    if (own !== undefined && fits(own)) return own;
    const pads = Object.keys(PADS);
    const off = (pad: string) => offBase(lieOf(kind, pad)!.cells);
    const pad = pads.filter(fits).reduce<string | undefined>((best, p) => (best === undefined || off(p) < off(best) ? p : best), undefined)
      ?? pads.find((p) => !held.has(p));
    if (pad === undefined) throw new NoFreePad(hub);
    return pad;
  }

  /**
   * `pad`, when a Module of that kind may be put on it on that MasterHub (`unit`: the Module put there): a pad no other Module
   * there holds, plugged in or not, and never the Base's own controller; a Base only on that. It may overlap a Module there, as
   * a test of a Base the table does not fit wants; and it may be a pad the table does not hold (PAD_SHAPE).
   */
  private namedPad(kind: Kind, hub: number, pad: string, unit?: Unit): string {
    if (kind === "base") {
      if (pad !== BASE_PAD) throw new Error(`a Base is on its own controller's port, ${BASE_PAD}, not on ${pad}`);
      return pad;
    }
    if (pad === BASE_PAD) throw new Error(`${pad} is the Base's own controller, not a pad`);
    if (!PAD_SHAPE.test(pad)) throw new Error(`"${pad}" is not a pad: a pad is a port below the Base's top hub, such as 1.1.3 or 3.1`);
    const other = this.made.find((u) => u.hub === hub && u.kind !== "base" && u !== unit && u.pad === pad);
    if (other) throw new Error(`pad ${pad} of the Base of MasterHub ${hub + 1} is held by ${other.serial}`);
    return pad;
  }

  /** Decides which arrangement the MasterHub of that number lies in, once, from the kinds it is made with: the desk's if it has a Roller module, else by its number. */
  private decideArrangement(hub: number, kinds: Kind[]): void {
    this.lying.set(hub, kinds.includes("roller") ? ROLLER_ARRANGEMENT : hub % ARRANGEMENTS.length);
  }

  /** The arrangement (index into ARRANGEMENTS) that MasterHub lies in: as decided when it was made, and by its number for one made some other way. */
  private arrangementOf(hub: number): number { return this.lying.get(hub) ?? hub % ARRANGEMENTS.length; }

  /** Every simulated Module there has been, plugged in or not, in the order they were made; with `kind`, those of that kind. */
  units(kind?: Kind): Unit[] { return this.made.filter((u) => kind === undefined || u.kind === kind).map((u) => ({ ...u, faders: [...u.faders] })); }

  /** How many MasterHubs there have been: the next one added is of this number. */
  hubCount(): number { return Math.max(0, ...this.made.map((u) => u.hub + 1), this.initial.length); }

  /**
   * Plugs in a Module of that kind that has never been there, on that MasterHub (default the first), on the pad padFor gives it.
   * Returns its attachment's id. Throws NoFreePad, making nothing, when that Base has a Module on each of its pads.
   */
  add(kind: Kind, hub = 0): string {
    return this.plug(kind, this.serialFor(kind, this.made.filter((u) => u.kind === kind).length + 1), hub);
  }

  /** Plugs in a whole new MasterHub: a Base and these Modules (default one of each kind). Returns its number. */
  addHub(kinds: Kind[] = ALL_KINDS): number {
    const hub = this.hubCount();
    this.decideArrangement(hub, kinds);
    for (const k of kinds) this.add(k, hub);
    return hub;
  }

  /**
   * A new attachment, in hardware mode and not wedged. Returns its id. `serial`: which Module it is (default the first of its
   * kind): one seen before comes back where it was, as a replug; a new one is put on the first MasterHub. `hub`: the MasterHub
   * to put it on, which moves a Module that was on another. `pad`: the pad to put it on, which moves a Module that was on
   * another pad (see namedPad for the pads refused). This is for tests: nothing a Client sends reaches it, and the Hand plugs a
   * Module in only where it was or where padFor puts it.
   */
  plug(kind: Kind, serial = `FAKE-${kind}`, hub?: number, pad?: string): string {
    const n = LIGHT_COUNT[kind] ?? 0;
    const unit = this.unit(kind, serial, hub, pad);
    const a: Attachment = {
      id: `${kind}-${++this.seq}`, kind, serial, unit, plugged: true,
      mode: "hardware", sentSoftware: false, asleep: false, wedgedFlag: false, softwareAt: 0, lastLightAt: -Infinity, lastOutputAt: -Infinity, slowMs: 0, failing: 0, writing: 0, midWrite: [],
      lights: Array.from({ length: n }, powerOnLight), images: [], assembly: { expect: 0, parts: [], broken: false, dropped: false }, log: [],
    };
    if (IS_M0(kind) && this.firmware === "open") {
      const hub = unit.hub;
      a.open = new OpenUnit(LED_COUNT[kind], () => this.frame(hub));
      // Every open unit reads its frame number often, as the chip does; the timer keeps no process alive.
      this.frames ??= (() => { const t = setInterval(() => { for (const x of this.atts) if (x.plugged) x.open?.tick(); }, FRAME_READ_MS); t.unref(); return t; })();
    }
    this.atts.push(a);
    this.listener?.joined({ id: a.id, kind, serial, port: `${topHub(unit.hub)}.${unit.pad}` } satisfies Attached);
    return a.id;
  }

  /** The earliest attachment of that kind (or the one of that id or serial) goes away: `left` is called and later calls on its id reject. */
  unplug(kindOrId: Kind | string): void {
    const a = this.find(kindOrId, true);
    if (!a.plugged) throw new Error(`${a.id} is already unplugged`);
    a.plugged = false;
    this.listener?.left(a.id);
  }

  /** Injects an input report (hex, e.g. "01 34 11 00 ...") as if the Module sent it, synchronously. To the first Module of that kind, or the one with that id or serial. */
  input(kindOrId: Kind | string, hexReport: string): void {
    const a = this.find(kindOrId, true);
    if (!a.plugged) throw new Error(`no ${kindOrId} Module is plugged in`);
    const n = hexReport.trim().split(/\s+/).length;
    this.listener?.input(a.id, parseHex(hexReport, Math.max(64, n))); // padded to 64 bytes like a hidraw read
  }

  /**
   * What the machine sleeping and waking does to the firmware (what the vendor firmware does); no leave, no
   * join. Every Key and Dial module loses its picture at once (backlight off, black). wakeClearMs later, when the firmware
   * notices the bus again, it drops to hardware mode and plays its animation, undoing any software-mode SET that came sooner.
   * From that clear each is refereed exactly as if freshly plugged in hardware mode: a GET before the next software-mode SET is
   * the lockup. From the suspend itself until the next software-mode SET, a GET other than the geometry GET is a violation even
   * before the clear: it would be answered only if it beat the clear. A picture cut off by the sleep is not shown, and the rest
   * of it, sent in order, is not out of order. Brightness stays, as the firmware keeps it in RAM.
   */
  suspend(): void {
    const screens = this.atts.filter((a) => a.plugged && IS_SCREEN(a.kind));
    for (const a of screens) a.asleep = true;
    const lose = () => {
      for (const a of screens) {
        a.images = [];
        if (a.assembly.expect > 0) a.assembly.dropped = true; // a picture cut off part way
      }
    };
    lose();
    setTimeout(() => {
      lose(); // the animation covers whatever came since
      for (const a of screens) { a.mode = "hardware"; a.sentSoftware = false; a.softwareAt = 0; }
    }, this.wakeClearMs);
  }

  /** What a Module with Lighting plugged in from now on runs. One that is plugged in goes on as it is: a firmware changes while a Module is out. */
  setFirmware(firmware: Firmware): void { this.firmware = firmware; }

  /** The frame number every Module of that MasterHub reads now, 0 to 2047: one a millisecond, and no two MasterHubs the same. */
  private frame(hub: number): number { return (Math.floor(this.usbClock(hub)) + HUB_FRAMES_APART * hub) & 0x7ff; }
  /** That MasterHub's USB clock, in frames: the computer's clock, unless a test set it a rate of its own. */
  private usbClock(hub: number): number {
    const c = this.usbClocks.get(hub), now = performance.now();
    return c ? c.at + (now - c.since) * c.rate : now;
  }
  /**
   * For tests: from now on the USB clock of that MasterHub (default the first) counts `rate` frames in each millisecond of the
   * computer's clock, as a real host's does, a little fast or slow (1.01: one part in a hundred fast). It does not jump.
   */
  setFrameRate(rate: number, hub = 0): void {
    for (const a of this.atts) if (a.plugged && a.unit.hub === hub) a.open?.tick();
    this.usbClocks.set(hub, { at: this.usbClock(hub), since: performance.now(), rate });
  }
  /** For tests: a USB bus reset reaches that open-firmware Module, so its bus time is not set any more (see OpenUnit.busReset). */
  busReset(which: Kind | string): void { this.openUnit(which).busReset(); }
  /** For tests: how many `83` and `84` reports reached that open-firmware Module while a commit of its was still waiting. */
  stagedWhileWaiting(which: Kind | string): number { return this.openUnit(which).stagedWhileWaiting(); }

  /** A Module's open unit; throws for a Module that has none: one with no Lighting, or one on the vendor firmware. */
  private openUnit(which: Kind | string): OpenUnit {
    const a = this.find(which, true);
    if (!a.open) throw new Error(`${a.id} ${IS_M0(a.kind) ? "runs the vendor firmware: it lights whole Lights" : "has no LEDs"}`);
    return a.open;
  }
  /**
   * What each LED of an open-firmware Module shows in the frame drawn at bus time `T` (default: the last frame drawn): its
   * colour, or `null` for an LED on its Light's Effect, which `lights` tells. By the LED's number among the Module's LEDs.
   */
  leds(which: Kind | string, T?: number): (string | null)[] { return this.openUnit(which).colours(T); }
  /** What each LED of an open-firmware Module holds: its Timeline slot, start and phase, or `null` on its Light's Effect. */
  ledSources(which: Kind | string): (UnitSource | null)[] { return this.openUnit(which).sources(); }
  /** An open-firmware Module's bus time now, and whether it has been set since the Module was plugged in. */
  busTimeOf(which: Kind | string): { time: number; set: boolean } { const u = this.openUnit(which); return { time: u.busTime(), set: u.busTimeSet() }; }

  /** Each write() to that Module resolves `ms` later. */
  slowWrites(which: Kind | string, ms: number): void { this.find(which, true).slowMs = ms; }

  /** The next `n` write() calls to that Module reject without reaching it, as a write the kernel refuses. */
  failWrites(which: Kind | string, n = 1): void { this.find(which, true).failing = n; }

  /** GETs of that report id, to any Module, get no answer (the call rejects) until called again with `false`. */
  noAnswer(reportId: number, on = true): void { if (on) this.unanswered.add(reportId); else this.unanswered.delete(reportId); }

  /** The Fader module that `which` names: the one of that serial, else the first there has been; none before any was plugged in. */
  private faderUnit(which: string): Unit | undefined {
    return this.made.find((u) => u.kind === "fader" && u.serial === which) ?? this.made.find((u) => u.kind === "fader");
  }
  /** What GET `33` reports: where the Faders of a Fader module sit (the first one, or the one of that serial; before any is plugged in, where the first will). */
  setFaderPositions(at: number[], which = "fader"): void {
    const faders = at.slice(0, 5);
    while (faders.length < 5) faders.push(0);
    const u = this.faderUnit(which);
    if (u) u.faders = faders; else this.faders = faders;
  }
  /** What GET `33` reports now: where the five Faders of that Fader module sit. */
  faderPositions(which = "fader"): number[] { return [...(this.faderUnit(which)?.faders ?? this.faders)]; }

  /** Whether a Module of that kind, or the one of that serial, is plugged in. */
  plugged(which: Kind | string): boolean { return this.atts.some((a) => (a.kind === which || a.serial === which) && a.plugged); }
  /**
   * Whether that Module (the first of that kind plugged in, or the one of that serial) sends Control reports now: plugged in
   * and, for the Key and Dial modules, in software mode (in hardware mode they play their animation and report nothing). The
   * Base, Fader, Knob and Roller modules report from the start (the Roller module has no handshake: protocol.md).
   */
  reporting(which: Kind | string): boolean {
    const a = this.atts.find((x) => (x.kind === which || x.serial === which) && x.plugged);
    return a !== undefined && (!IS_SCREEN(a.kind) || (a.mode === "software" && !a.wedgedFlag));
  }

  /** Everything the Module received, violating or not, in order. */
  received(kindOrId: Kind | string): Received[] { return this.find(kindOrId, true).log; }
  /** Everything every Module received since it was last plugged in, each list with its Module's serial. */
  receivedAll(): { serial: string; kind: Kind; plugged: boolean; log: Received[] }[] {
    return this.atts.map((a) => ({ serial: a.serial, kind: a.kind, plugged: a.plugged, log: a.log }));
  }

  /**
   * The feature calls (SET and GET) that reached the Module before an output write to it had ended, in order. Nothing here is
   * a violation: a brightness SET may come in mid-picture. A test asks which calls did.
   */
  duringWrite(kindOrId: Kind | string): Received[] { return this.find(kindOrId, true).midWrite; }

  mode(which: ScreenKind | string): "hardware" | "software" { return this.find(which, true).mode; }
  wedged(which: ScreenKind | string): boolean { return this.find(which, true).wedgedFlag; }
  /** What the Module shows now: 1 (Base), 5 (Fader module) or 3 (Knob module) Lights. */
  lights(which: LightKind | string): Light[] { return this.find(which, true).lights.map((l) => ({ ...l })); }
  brightness(which: ScreenKind | string): number | undefined { return this.find(which, true).brightness; }
  /**
   * Complete JPEGs that arrived in software mode in the proven shape, in order, since the last suspend (and its clear): the
   * whole-panel images of the first Key module (`panel`), the first Dial's images (`dial`), or those of the Module of that serial.
   */
  images(target: "panel" | "dial" | string): Uint8Array[] { return this.find(target === "panel" ? "key" : target, true).images; }

  // --- The referee ---

  /** A violation names the Module's kind; one that is not the first of its kind, its serial too. */
  private violate(a: Attachment, reason: string, bytes: Uint8Array): void {
    const v = `${a.kind}${a.serial === `FAKE-${a.kind}` ? "" : ` ${a.serial}`}: ${reason} ${hexOf(bytes)}`;
    this.violations.push(v);
    this.onViolation?.(v);
  }

  private live(id: string): Attachment {
    const a = this.atts.find((x) => x.id === id);
    if (this.stopped) throw new Error("transport stopped");
    if (!a || !a.plugged) throw new Error(`Module ${id} is gone`);
    return a;
  }

  /**
   * `kindOrId`: an attachment's id; or a serial, meaning that Module's attachment (the one plugged in, else its latest); or a
   * kind, meaning the earliest attachment of that kind still plugged in. With `fallback`, a kind with none plugged in means its
   * latest one.
   */
  private find(kindOrId: string, fallback = false): Attachment {
    const byId = this.atts.find((x) => x.id === kindOrId);
    if (byId) return byId;
    const ofSerial = this.atts.filter((x) => x.serial === kindOrId);
    if (ofSerial.length > 0) return ofSerial.find((x) => x.plugged) ?? ofSerial.at(-1)!;
    const ofKind = this.atts.filter((x) => x.kind === kindOrId);
    const a = ofKind.find((x) => x.plugged) ?? (fallback ? ofKind.at(-1) : undefined);
    if (!a) throw new Error(`no ${kindOrId} Module`);
    return a;
  }

  private reply(a: Attachment, reportId: number): Uint8Array {
    const r = new Uint8Array(FEATURE_LEN);
    if (reportId === 0x3b || reportId === 0x4b) return parseHex(this.geometry[a.kind as ScreenKind], FEATURE_LEN);
    if (reportId === 0x2e || reportId === 0x48) {
      r[0] = reportId; r[1] = 0x0f;
      r.set(new TextEncoder().encode(a.kind === "dial" ? FIRMWARE_DIAL : a.kind === "roller" ? FIRMWARE_ROLLER : a.open ? FIRMWARE_OPEN : FIRMWARE_M0), 6);
      return r;
    }
    r[0] = 0x33; r[1] = 0x05; // Fader positions
    r.set(a.unit.faders, 2);
    return r;
  }

  private feature(a: Attachment, r: Uint8Array): void {
    const cmd = r[1];
    if (r.length !== FEATURE_LEN || r[0] !== 0x03) return this.violate(a, "feature report is not 32 bytes of report 03", r);
    const never = NEVER_SET[a.kind];
    if (never === "any" || never.includes(cmd)) return this.violate(a, "never-send SET", r);
    if (!ALLOWED_SET[a.kind].includes(cmd)) return this.violate(a, "not-allowed SET", r);
    if (cmd === MODE_CMD[a.kind]) {
      if (r[2] > 1) return this.violate(a, "mode argument is not 0 or 1", r);
      if (!allZero(r, 3)) return this.violate(a, "padding byte not 0", r);
      a.sentSoftware = r[2] === 1;
      if (r[2] === 1) a.asleep = false;
      if (a.wedgedFlag) return; // a wedged Module ignores mode SETs
      if (r[2] === 1 && a.mode !== "software") a.softwareAt = performance.now();
      a.mode = r[2] === 1 ? "software" : "hardware";
      return;
    }
    // brightness
    if (r[2] < 1 || r[2] > 100) {
      a.wedgedFlag = true; // brightness 0 wedges the Module
      return this.violate(a, `brightness ${r[2]} is not 1 to 100`, r);
    }
    if (!allZero(r, 3)) return this.violate(a, "padding byte not 0", r);
    if (a.mode !== "software") return; // in hardware mode the firmware drops every SET but the mode SET (what the vendor firmware does)
    a.brightness = r[2];
  }

  private output(a: Attachment, r: Uint8Array, now: number): void {
    const cmd = r[1];
    if (r[0] !== 0x02) return this.violate(a, "not an output report", r);
    if (NEVER_OUTPUT[a.kind].includes(cmd)) return this.violate(a, "never-send output", r);
    if (a.open) {
      // The contract: a unit on the open firmware takes one output report every 3 ms (ledReportMs), whatever the report. The
      // tolerance is the Lighting rate rule's.
      const since = now - a.lastOutputAt;
      a.lastOutputAt = now;
      if (since < this.t.ledReportMs - 2) this.violate(a, `rate: an output report ${since.toFixed(1)} ms after the last`, r);
    }
    if (a.open && LED_CMDS.includes(cmd)) return this.led(a, a.open, r);
    if (!ALLOWED_OUTPUT[a.kind].includes(cmd)) return this.violate(a, "not-allowed output", r);
    if (IS_M0(a.kind)) return this.lighting(a, r, now);
    this.imageChunk(a, r, now);
  }

  /**
   * A report of every LED its own (82 to 85) to a Module on the open firmware: its unit takes it or says which rule of the
   * contract it breaks. The one rate that binds them binds every output report to the unit (see output). The answer to 82
   * comes as an input report, on a later turn of the event loop.
   * To a Module on the vendor firmware none of them gets this far: it is a not-allowed output, as 80 is to either.
   */
  private led(a: Attachment, unit: OpenUnit, r: Uint8Array): void {
    const { reply, violation } = unit.output(r);
    if (violation !== undefined) return this.violate(a, violation, r);
    if (reply) setImmediate(() => { if (a.plugged && !this.stopped) this.listener?.input(a.id, reply); });
  }

  private lighting(a: Attachment, r: Uint8Array, now: number): void {
    const cmd = r[1];
    if (r.length !== 64) return this.violate(a, "Lighting report is not 64 bytes", r);
    if (r[2] !== LIGHT_TARGET[a.kind]) return this.violate(a, "Lighting target is not this Module's", r);
    const count = LIGHT_COUNT[a.kind];
    const idx = r[3];
    const targets = a.kind === "base" ? (idx === 0 ? [0] : []) : idx === 0xff ? [...Array(count).keys()] : idx < count ? [idx] : [];
    if (targets.length === 0) return this.violate(a, "Lighting index out of range", r);
    let apply: (l: Light) => void;
    if (cmd === 0x2c) {
      if (r[4] > 9) return this.violate(a, `effect ${r[4]} is not 0 to 9`, r);
      if (r[5] !== 0) return this.violate(a, "save byte not 0", r);
      if (!allZero(r, 6)) return this.violate(a, "padding byte not 0", r);
      apply = (l) => { l.effect = EFFECT_NAMES[r[4]]; };
    } else if (cmd === 0x2d) {
      if (r[7] !== 0) return this.violate(a, "save byte not 0", r);
      if (!allZero(r, 8)) return this.violate(a, "padding byte not 0", r);
      apply = (l) => { l.colour = colourOf(r[4], r[5], r[6]); };
    } else {
      if (r[4] < 1 || r[4] > 100) return this.violate(a, `brightness ${r[4]} is not 1 to 100`, r);
      if (!allZero(r, 5)) return this.violate(a, "padding byte not 0", r);
      apply = (l) => { l.brightness = r[4]; };
    }
    const since = now - a.lastLightAt;
    a.lastLightAt = now;
    if (since < this.t.lightIntervalMs - 2) this.violate(a, `rate: Lighting ${since.toFixed(1)} ms after the last`, r);
    for (const i of targets) apply(a.lights[i]);
  }

  /**
   * One chunk of an image: order, size and padding per chunk, the JPEG's shape when the last chunk lands. One violation per bad
   * image. Refereed in either mode; but in hardware mode the firmware drops every output report (what the vendor firmware does),
   * so a picture any chunk of which came then is not shown.
   */
  private imageChunk(a: Attachment, r: Uint8Array, now: number): void {
    const s = a.assembly;
    const last = r[7] === 1;
    if (a.mode !== "software") s.dropped = true;
    const done = () => { s.expect = 0; s.parts = []; s.broken = false; s.dropped = false; };
    const bad = (reason: string) => { this.violate(a, reason, r); if (last) done(); else { s.broken = true; s.parts = []; } };
    if (s.broken) { if (last) done(); return; }
    if (r.length !== IMAGE_LEN) return bad(`image chunk is ${r.length} bytes, not ${IMAGE_LEN}`);
    const chunk = r[2] | (r[3] << 8), len = r[4] | (r[5] << 8);
    if (chunk !== s.expect) return bad(`image chunk ${chunk} out of order, wanted ${s.expect}`);
    if (len > CHUNK_MAX) return bad(`image chunk carries ${len} bytes, over ${CHUNK_MAX}`);
    if (r[6] !== 0) return bad("image index is not 0");
    if (r[7] > 1) return bad("image last flag is not 0 or 1");
    if (!allZero(r, 8 + len)) return bad("image chunk padding not 0");
    if (chunk === 0 && a.mode === "software" && now - a.softwareAt < this.t.softwareModeWaitMs - 2) {
      this.violate(a, `wait: image ${Math.round(now - a.softwareAt)} ms after software mode`, r);
    }
    s.parts.push(r.slice(8, 8 + len));
    s.expect++;
    if (!last) return;
    const jpeg = new Uint8Array(s.parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of s.parts) { jpeg.set(p, o); o += p.length; }
    const shown = !s.dropped;
    done();
    const [w, h] = a.kind === "key" ? SCREEN_SIZE.panel : SCREEN_SIZE.dial;
    try {
      const shape = inspectJpeg(jpeg);
      if (shape.markers !== PROVEN_MARKERS) throw new Error(`markers ${shape.markers}, wanted ${PROVEN_MARKERS}`);
      if (!shape.standardTables) throw new Error("Huffman tables are not the standard ones");
      if (shape.width !== w || shape.height !== h) throw new Error(`size ${shape.width}x${shape.height}, wanted ${w}x${h}`);
    } catch (e) {
      return this.violate(a, `jpeg not of the proven shape (${(e as Error).message})`, r);
    }
    if (shown) a.images.push(jpeg);
  }
}

