// The open firmware's unit for every LED its own, as its contract has it (the firmware repository's docs/per-led.md): bus
// time counted from the USB frame number, 16 Timeline slots, a source for each LED, all of it staged and live, and the
// commit between them. Pure: it has no clock of its own, and is told the frame number by whoever holds it. It parses the
// bytes itself and never calls the Service's report builders: it is their referee, so a report that breaks a rule of the
// contract changes nothing and is said as a violation. The colours are worked out by the same arithmetic the Service and a
// Client use (leds/timeline.ts), which the contract's test vectors hold to the firmware's.
//
// What it leaves out: the Effects (an LED on its Light's Effect is `null` here, and the simulated Module's Lights say what
// the Light shows), the Light's brightness, streamed colours (`80`: not sent yet, a violation), and the contract's rule that
// bus time counts as not set after a second without a start-of-frame (a test says so itself, with busReset).
import { colourAt, colourOf, FRAME_MS, KEYFRAMES_MAX, SHARE, SLOTS, type Rgb, type Timeline } from "../leds/timeline";

/** What an LED on a Timeline holds: its slot, the bus time its loop began, and its phase. */
export interface UnitSource { slot: number; start: number; phase: number }

interface State { slots: (Timeline | null)[]; sources: (UnitSource | null)[] }

const SOURCE_LEDS_MAX = 27, REPORT_LEN = 64, FRAMES = 2048;
const zeroFrom = (r: Uint8Array, from: number) => { for (let i = from; i < r.length; i++) if (r[i] !== 0) return false; return true; };
const u16 = (r: Uint8Array, at: number) => r[at] | (r[at + 1] << 8);
const u32 = (r: Uint8Array, at: number) => (r[at] | (r[at + 1] << 8) | (r[at + 2] << 16) | (r[at + 3] << 24)) >>> 0;
const hex2 = (n: number) => n.toString(16).padStart(2, "0");

export class OpenUnit {
  private time = 0; // bus time, unsigned 32-bit: its low 11 bits are always the frame number
  private lastFrame = 0;
  private isSet = false;
  private live!: State;
  private staged!: State;
  private waiting: number | null = null; // the bus time a commit waits for
  private commits = 0;
  private mixed = 0;

  /** `leds`: how many LEDs the unit has. `frame`: the USB frame number now, 0 to 2047. */
  constructor(private readonly leds: number, private readonly frame: () => number) {
    this.reset();
  }

  /** Power lost: every LED on its Light, every slot empty, bus time not set and counting from the frame number seen now. */
  reset(): void {
    this.lastFrame = this.frame() & (FRAMES - 1);
    this.time = this.lastFrame;
    this.isSet = false;
    this.live = { slots: Array(SLOTS).fill(null), sources: Array(this.leds).fill(null) };
    this.staged = this.copy(this.live);
    this.waiting = null;
    this.commits = 0;
    this.mixed = 0;
  }

  /**
   * A USB bus reset, as the contract has it: bus time is not set any more. It goes on counting from the frame number, and
   * its high bits, which can no longer be trusted, are gone. Everything else is kept.
   */
  busReset(): void {
    this.tick();
    this.time &= FRAMES - 1;
    this.isSet = false;
  }

  /**
   * How many `83` and `84` reports arrived while a commit was still waiting for its bus time. The contract allows it; the
   * Service does not do it, since the waiting commit would then carry out half of the next change: a test asks.
   */
  stagedWhileWaiting(): number { return this.mixed; }

  /**
   * Reads the frame number: bus time advances by the difference to the last one read, modulo 2048. It must be called at
   * least once in every two seconds or so, as a unit reads its register all the time (the simulated MasterHub sees to it).
   */
  tick(): void {
    const f = this.frame() & (FRAMES - 1);
    this.time = (this.time + ((f - this.lastFrame) & (FRAMES - 1))) >>> 0;
    this.lastFrame = f;
  }

  busTime(): number { this.tick(); return this.time; }
  busTimeSet(): boolean { return this.isSet; }

  /** What each LED holds, live: its slot, start and phase; `null` for an LED on its Light's Effect. */
  sources(): (UnitSource | null)[] {
    this.settle();
    return this.live.sources.map((s) => s && { ...s });
  }

  /**
   * What each LED on a Timeline shows in the frame drawn at bus time `T` (default: the last frame drawn, bus time now rounded
   * down to a multiple of 20), `null` for an LED on its Light's Effect. A commit that is waiting counts as carried out when
   * its time has come by `T`; looking ahead carries nothing out. An LED whose slot is empty is dark. The drive limit is
   * applied (see limited), each LED on its Light's Effect counted as taking the whole of its share: what the Service sends
   * never reaches the limit, so a colour that comes out scaled here is a mistake in the Service's share.
   */
  colours(T?: number): (string | null)[] {
    this.settle();
    const at = (T ?? this.frameTime()) >>> 0;
    const state = this.waiting !== null && ((at - this.waiting) | 0) >= 0 ? this.staged : this.live;
    const dark: Rgb = [0, 0, 0], third = Math.floor(SHARE / 3);
    const drawn = state.sources.map((s): Rgb => {
      if (s === null) return [third, third, third];
      const t = state.slots[s.slot];
      return t === null ? dark : colourAt(t, at, s.start, s.phase);
    });
    return this.limited(drawn).map((c, i) => (state.sources[i] === null ? null : colourOf(c)));
  }

  /** The firmware's drive limit: when the channels of a frame sum over LEDs x 330, every channel is multiplied by limit / sum, rounded down. */
  limited(colours: Rgb[]): Rgb[] {
    const limit = this.leds * SHARE;
    let sum = 0;
    for (const [r, g, b] of colours) sum += r + g + b;
    if (sum <= limit) return colours.map((c) => [c[0], c[1], c[2]] as const);
    const scale = (c: number) => Math.floor((c * limit) / sum);
    return colours.map((c) => [scale(c[0]), scale(c[1]), scale(c[2])] as const);
  }

  /**
   * Takes one output report: `82` to `85` change the staged or the live state as the contract says, and `82` is answered with
   * the input report in `reply`. Anything that breaks a rule of the contract, and any other report, changes nothing and comes
   * back as a violation, a sentence saying which rule.
   */
  output(report: Uint8Array): { reply?: Uint8Array; violation?: string } {
    this.settle();
    const r = report, bad = (violation: string) => ({ violation });
    if (r.length !== REPORT_LEN) return bad(`a report of ${r.length} bytes, not ${REPORT_LEN}`);
    if (r[0] !== 0x02) return bad("not an output report");
    const padded = (from: number) => zeroFrom(r, from);
    if ((r[1] === 0x83 || r[1] === 0x84) && this.waiting !== null) this.mixed++;
    switch (r[1]) {
      case 0x82: {
        if (r[2] > 1) return bad(`bus time mode ${r[2]} is not ask or set`);
        if (!padded(r[2] === 0 ? 3 : 7)) return bad("a byte after the last field of 82 is not 0");
        if (r[2] === 1) {
          const T = u32(r, 3), f = this.time & (FRAMES - 1);
          let c = ((T & ~(FRAMES - 1)) | f) >>> 0;
          if (((c - T) | 0) > FRAMES / 2) c = (c - FRAMES) >>> 0;
          else if (((T - c) | 0) > FRAMES / 2) c = (c + FRAMES) >>> 0;
          this.time = c;
          this.isSet = true;
          this.settle(); // a commit whose time has come on the new bus time
        }
        return { reply: this.busTimeReport() };
      }
      case 0x83: {
        const slot = r[2], period = u16(r, 3), n = r[5];
        if (slot >= SLOTS) return bad(`Timeline slot ${slot}: there are ${SLOTS}, 0 to ${SLOTS - 1}`);
        if (period === 0) {
          if (n !== 0) return bad("period 0 empties a slot, and takes no keyframe");
          if (!padded(6)) return bad("a byte after the last field of 83 is not 0");
          this.staged.slots[slot] = null;
          return {};
        }
        if (n < 1 || n > KEYFRAMES_MAX) return bad(`${n} keyframes: a Timeline has 1 to ${KEYFRAMES_MAX}`);
        const t: Timeline = { period, keyframes: [] };
        for (let i = 0; i < n; i++) {
          const o = 6 + 6 * i, at = u16(r, o), flags = r[o + 5];
          if (at >= period) return bad(`a keyframe at ${at}, not under the period ${period}`);
          if (i > 0 && at <= t.keyframes[i - 1].at) return bad(`a keyframe at ${at}, not after the one before it`);
          if (flags > 1) return bad(`a keyframe's flags are ${hex2(flags)}: only bit 0 is used`);
          t.keyframes.push({ at, colour: colourOf([r[o + 2], r[o + 3], r[o + 4]]), fade: flags === 1 });
        }
        if (!padded(6 + 6 * n)) return bad("a byte after the last keyframe of 83 is not 0");
        this.staged.slots[slot] = t;
        return {};
      }
      case 0x84: {
        const first = r[2], count = r[3], source = r[4];
        if (count < 1) return bad("a source for no LED");
        if (first + count > this.leds) return bad(`LEDs ${first} to ${first + count - 1}: the unit has ${this.leds}`);
        if (source === 0) {
          if (!padded(5)) return bad("a byte after the last field of 84 is not 0");
          for (let i = 0; i < count; i++) this.staged.sources[first + i] = null;
          return {};
        }
        if (source !== 1) return bad(`source ${source} is not the Light's Effect or a Timeline`);
        if (count > SOURCE_LEDS_MAX) return bad(`a Timeline for ${count} LEDs in one report: ${SOURCE_LEDS_MAX} at most`);
        const slot = r[5], start = u32(r, 6);
        if (slot >= SLOTS) return bad(`Timeline slot ${slot}: there are ${SLOTS}, 0 to ${SLOTS - 1}`);
        if (!padded(10 + 2 * count)) return bad("a byte after the last phase of 84 is not 0");
        for (let i = 0; i < count; i++) this.staged.sources[first + i] = { slot, start, phase: u16(r, 10 + 2 * i) };
        return {};
      }
      case 0x85: {
        const mode = r[2];
        if (mode > 2) return bad(`commit mode ${mode} is not at a bus time, now or forget`);
        if (!padded(mode === 0 ? 7 : 3)) return bad("a byte after the last field of 85 is not 0");
        if (mode === 0) { this.waiting = u32(r, 3); this.settle(); } // one commit waits at a time: this one replaces it
        else if (mode === 1) this.commit();
        else { this.waiting = null; this.staged = this.copy(this.live); }
        return {};
      }
      default: return bad(`report 02 ${hex2(r[1])} is not one of 82 to 85`);
    }
  }

  /** The bus time of the last frame drawn: a frame is drawn at every bus time divisible by 20. */
  private frameTime(): number { return this.time - (this.time % FRAME_MS); }

  /** Reads the frame number, and carries out a waiting commit whose time has come by the last frame drawn. */
  private settle(): void {
    this.tick();
    if (this.waiting !== null && ((this.frameTime() - this.waiting) | 0) >= 0) this.commit();
  }

  private commit(): void {
    this.live = this.copy(this.staged);
    this.waiting = null;
    this.commits = (this.commits + 1) & 0xff;
  }

  private copy(s: State): State {
    return { slots: s.slots.map((t) => t && { period: t.period, keyframes: t.keyframes.map((k) => ({ ...k })) }), sources: s.sources.map((x) => x && { ...x }) };
  }

  private busTimeReport(): Uint8Array {
    const r = new Uint8Array(REPORT_LEN), t = this.time;
    r.set([0x01, 0x82, 0x09, 0x00, (this.isSet ? 1 : 0) | (this.waiting !== null ? 2 : 0), t & 0xff, (t >>> 8) & 0xff, (t >>> 16) & 0xff, (t >>> 24) & 0xff, this.commits, 0x01, SLOTS, KEYFRAMES_MAX]);
    return r;
  }
}
