// What the tests of the link share: the link over the real Output queue on a simulated MasterHub whose Modules run the open
// firmware and referee every report.
import { expect } from "bun:test";
import { createLink, type LedLink, type LedSource } from "../src/leds/link";
import type { Timeline } from "../src/leds/timeline";
import type { Kind } from "../src/messages";
import { createOutput, type Output } from "../src/output";
import { FakeMasterHub, type Received } from "../src/simulated/fake-masterhub";
import type { Timings } from "../src/constants";
import { FAST } from "./harness";

export const BLINK: Timeline = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
export const GREEN: Timeline = { period: 1, keyframes: [{ at: 0, colour: "#00ff00", fade: false }] };
export const src = (timeline: Timeline, phase = 0, start = 0): LedSource => ({ timeline, start, phase });
export const u32 = (r: Uint8Array, at: number) => (r[at] | (r[at + 1] << 8) | (r[at + 2] << 16) | (r[at + 3] << 24)) >>> 0;

export interface Rig {
  fake: FakeMasterHub; output: Output; link: LedLink; logs: string[];
  /** The shared clock the link reads: a test sets it. */
  clock: { ms: number };
  /** Attaches the Module of that serial under that name, as the Service does at a join. */
  join(module: string, serial?: string, group?: string): void;
  leave(module: string): void;
  /**
   * The commands of the output reports that Module was sent since it was plugged in, as hex: "82", "83". The link's questions
   * (`82` ask) are left out, all but those before the Module's bus time was first set: how many follow a batch, and when the
   * one asked now and then comes, is a matter of timing.
   */
  sent(serial: string): string[];
  /** What `sent` tells of, as the simulated Module received it. */
  got(serial: string): Received[];
  /** The bus time of that Module's MasterHub when the computer's clock (performance.now()) read `at`, with its USB clock at `rate`. */
  busAt(serial: string, at: number, rate?: number): number;
  /** Modules whose bus time answers are dropped before the link hears them. */
  deaf: Set<string>;
  ids: Record<string, string>;
}

let rigs: Rig[] = [];
/** After each test: every rig it made is stopped, and its simulated MasterHub saw no rule broken. */
export async function cleanup(): Promise<void> {
  for (const r of rigs.splice(0)) {
    await r.link.stop();
    await r.output.stop();
    await r.fake.stop();
    expect(r.fake.violations).toEqual([]);
  }
}

/** `more`: timings other than the tests' own. The link's question now and then (ledAskMs) is a minute away unless a test asks for it. */
export async function rig(hubs: Kind[][] = [["base", "fader", "knob"]], more: Partial<Timings> = {}): Promise<Rig> {
  const timings: Timings = { ...FAST, ledAskMs: 60_000, ...more };
  const fake = new FakeMasterHub({ timings, firmware: "open", hubs });
  const logs: string[] = [], ids: Record<string, string> = {}, names = new Map<string, string>(), deaf = new Set<string>();
  const clock = { ms: 0 };
  let link: LedLink | undefined;
  const output = createOutput(fake, timings, (l) => logs.push(l), (module) => link?.lost(module));
  link = createLink({ output, timings, log: (l) => logs.push(l), clock: () => clock.ms });
  fake.start({
    joined: (m) => { ids[m.serial] = m.id; },
    left() {},
    input: (id, report) => { const module = names.get(id); if (module !== undefined && !deaf.has(module)) link!.heard(module, report); },
  });
  await Bun.sleep(0);
  const r: Rig = {
    fake, output, link, logs, clock, deaf, ids,
    join(module, serial = `FAKE-${module}`, group = "base") { output.attach(module, ids[serial], true); names.set(ids[serial], module); link!.attach(module, group); },
    leave(module) { output.detach(module); link!.detach(module); },
    got(serial) {
      const all = fake.received(serial).filter((x) => x.type === "output");
      const set = all.findIndex((x) => x.bytes[1] === 0x82 && x.bytes[2] === 1);
      return all.filter((x, i) => !(x.bytes[1] === 0x82 && x.bytes[2] === 0 && set >= 0 && i > set));
    },
    sent: (serial) => r.got(serial).map((x) => x.bytes[1].toString(16)),
    busAt(serial, at, rate = 1) { const now = performance.now(); return fake.busTimeOf(serial).time - (now - at) * rate; },
  };
  rigs.push(r);
  return r;
}

export const nulls = (n: number): null[] => Array(n).fill(null);
/** What a knob (9 LEDs) is to show: these LEDs, the rest on their Lights. */
export const knobWith = (set: Record<number, LedSource>): (LedSource | null)[] => nulls(9).map((_, i) => set[i] ?? null);

