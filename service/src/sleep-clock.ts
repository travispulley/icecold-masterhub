// How long the machine has spent suspended since boot, read from the kernel. CLOCK_BOOTTIME counts time suspended and
// CLOCK_MONOTONIC does not, so their difference grows only across a suspend. The kernel adds the time slept before it thaws
// any process, so a process sees it as soon as it runs again; a stall or a step of the wall clock does not move it.
// libc is loaded when the Service opens the clock, not at import, so a clock that cannot be loaded is one log line, not a
// Service that cannot start (see usableSleepClock).
import { dlopen, FFIType, ptr } from "bun:ffi";

const CLOCK_MONOTONIC = 1, CLOCK_BOOTTIME = 7;

/** Two MONOTONIC reads around the BOOTTIME read further apart than this mean the thread was paused between them: read again. */
const READ_SPREAD_MS = 1;
/** How many times the reads are taken before the last one is used anyway (a false alarm at worst: a needless re-join). */
const READ_TRIES = 10;

/** One clock, in ms. Throws when it cannot be read. */
export type ClockRead = (clock: number) => number;

/** clock_gettime through `lib`. Throws, saying why, when the library or the symbol cannot be loaded. */
function libcClock(lib: string): ClockRead {
  const { clock_gettime } = dlopen(lib, {
    clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  }).symbols;
  const timespec = new BigInt64Array(2); // { tv_sec, tv_nsec }, two 64-bit integers on 64-bit Linux
  return (clock) => {
    if (clock_gettime(clock, ptr(timespec)) !== 0) throw new Error(`clock_gettime(${clock}) failed`);
    return Number(timespec[0]) * 1000 + Number(timespec[1]) / 1e6;
  };
}

/**
 * Milliseconds slept since boot, from MONOTONIC, BOOTTIME, MONOTONIC read in that order: BOOTTIME minus the mean of the two
 * MONOTONIC reads. While those two are more than 1 ms apart the thread was paused between them, which would count as sleep,
 * so they are read again.
 */
export function sleptFrom(read: ClockRead): number {
  for (let tries = 1; ; tries++) {
    const before = read(CLOCK_MONOTONIC), boot = read(CLOCK_BOOTTIME), after = read(CLOCK_MONOTONIC);
    if (after - before <= READ_SPREAD_MS || tries >= READ_TRIES) return boot - (before + after) / 2;
  }
}

/** The kernel's time slept, in ms, as a function to call each time it is wanted. Throws when libc cannot be loaded. */
export function kernelSleptMs(lib = "libc.so.6"): () => number {
  const read = libcClock(lib);
  return () => sleptFrom(read);
}

/**
 * The sleep clock the Service runs with: `open()` (the kernel's, by default), read once to show it works. When it cannot be
 * loaded or read, one log line, and a clock that always reads 0: no resume is ever noticed, and the Service runs on.
 */
export function usableSleepClock(log: (line: string) => void, open: () => () => number = kernelSleptMs): () => number {
  try {
    const sleptMs = open();
    sleptMs();
    return sleptMs;
  } catch (e) {
    log(`cannot read the sleep clock: ${(e as Error).message}; resume will not be noticed`);
    return () => 0;
  }
}
