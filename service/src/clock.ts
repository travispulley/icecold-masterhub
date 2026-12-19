// The Service's one clock for everything that is played or drawn in step: the time since the Service started, in whole ms,
// counted on the computer's monotonic clock (the kernel's CLOCK_MONOTONIC). That clock only ever runs forward at its own
// steady rate: setting the time of day, or a correction of it, does not move it. (It does not count while the computer
// sleeps; after a sleep every Module is joined again, and its bus time set again.) It reads the same in every thread of the
// process, which no clock of the runtime does (performance.now() and its like count from when their own thread began), so an
// Applet's Worker and the Service agree on it.
import { dlopen, FFIType, ptr } from "bun:ffi";

const CLOCK_MONOTONIC = 1;

/**
 * libc is loaded at the first read, not at import. Where it cannot be loaded or read, the time of day at this thread's start
 * and the time since stand in: as steady from then on, and the same in every thread unless the time of day was set between
 * the starts of two of them.
 */
let read: (() => number) | undefined;
function open(): () => number {
  try {
    const { clock_gettime } = dlopen("libc.so.6", { clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 } }).symbols;
    const timespec = new BigInt64Array(2); // { tv_sec, tv_nsec }, two 64-bit integers on 64-bit Linux
    const kernel = () => {
      if (clock_gettime(CLOCK_MONOTONIC, ptr(timespec)) !== 0) throw new Error("clock_gettime failed");
      return Number(timespec[0]) * 1000 + Number(timespec[1]) / 1e6;
    };
    kernel();
    return kernel;
  } catch {
    return () => performance.timeOrigin + performance.now();
  }
}

/** The monotonic clock now, in ms: the same number in every thread at one moment. */
export const monotonicMs = (): number => (read ??= open())();

/** The shared clock now, for a Service that started when the monotonic clock read `startedAt`. */
export const sharedClock = (startedAt: number): number => Math.floor(monotonicMs() - startedAt);
