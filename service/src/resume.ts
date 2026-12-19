// How the Service hears that the computer has woken from sleep: a tick that reads the kernel's time slept.
import { RESUME_TICK_MS, SLEPT_MIN_MS } from "./constants";

/**
 * Calls onResume(awayMs) when the machine has slept; returns a function that stops watching. `sleptMs` is the Service's sleep
 * clock (see sleep-clock.ts), which reads 0 for ever when the kernel's could not be read: then no resume is reported.
 */
export type ResumeWatch = (onResume: (awayMs: number) => void, sleptMs: () => number) => () => void;

/**
 * A tick every tickMs (1000). When the time slept has grown by SLEPT_MIN_MS (50) or more since the last tick, that is a
 * resume; awayMs is that growth. A stall or a step of the wall clock does not move it, so neither is a resume.
 * `sleptMs` (instead of the Service's clock) and `every` are for tests.
 */
export function tickWatch(o: { tickMs?: number; sleptMs?: () => number; every?: (fn: () => void, ms: number) => () => void } = {}): ResumeWatch {
  const tickMs = o.tickMs ?? RESUME_TICK_MS;
  const every = o.every ?? ((fn, ms) => { const timer = setInterval(fn, ms); return () => clearInterval(timer); });
  return (onResume, sleptMs) => {
    const slept = o.sleptMs ?? sleptMs;
    let last = slept();
    return every(() => {
      const total = slept(), awayMs = total - last;
      last = total;
      if (awayMs >= SLEPT_MIN_MS) onResume(awayMs);
    }, tickMs);
  };
}
