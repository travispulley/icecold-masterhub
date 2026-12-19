import { expect, test } from "bun:test";
import { kernelSleptMs, sleptFrom, usableSleepClock } from "../src/sleep-clock";

const MONOTONIC = 1, BOOTTIME = 7;

// The only test that reads the real clock; every other test hands the Service a sleptMs of its own.
test("the kernel's time slept reads as a number that a short wait does not move", async () => {
  const sleptMs = kernelSleptMs();
  const before = sleptMs();
  expect(Number.isFinite(before)).toBe(true);
  expect(before).toBeGreaterThanOrEqual(-1); // a few µs of jitter between the clock reads, no more
  await Bun.sleep(100);
  expect(sleptMs() - before).toBeLessThan(50);
});

test("a pause between the clock reads does not count as sleep: the reads are taken again", () => {
  // MONOTONIC, BOOTTIME, MONOTONIC. The first time the thread is paused for 60 ms after the first read; the machine has
  // slept 100 ms since boot all along.
  const reads: [number, number][] = [[MONOTONIC, 1000], [BOOTTIME, 1160], [MONOTONIC, 1060], [MONOTONIC, 2000], [BOOTTIME, 2100.2], [MONOTONIC, 2000.4]];
  const clocks: number[] = [];
  const slept = sleptFrom((clock) => {
    clocks.push(clock);
    const [want, value] = reads.shift()!;
    expect(clock).toBe(want);
    return value;
  });
  expect(slept).toBeCloseTo(100, 6);
  expect(clocks).toEqual([MONOTONIC, BOOTTIME, MONOTONIC, MONOTONIC, BOOTTIME, MONOTONIC]);
});

test("reads 1 ms apart or less are used as they are", () => {
  const reads = [5000, 5300.5, 5001];
  expect(sleptFrom(() => reads.shift()!)).toBeCloseTo(300, 6);
  expect(reads).toEqual([]);
});

test("a sleep clock that cannot be loaded or read is one log line and a clock that always reads 0", () => {
  const logs: string[] = [];
  const unloadable = usableSleepClock((l) => logs.push(l), () => kernelSleptMs("libmasterhub-not-here.so.6"));
  expect(unloadable()).toBe(0);
  expect(logs).toEqual([expect.stringMatching(/^cannot read the sleep clock: .+; resume will not be noticed$/)]);

  logs.length = 0;
  const failing = usableSleepClock((l) => logs.push(l), () => () => { throw new Error("clock_gettime(7) failed"); });
  expect(failing()).toBe(0);
  expect(logs).toEqual(["cannot read the sleep clock: clock_gettime(7) failed; resume will not be noticed"]);

  logs.length = 0;
  const working = usableSleepClock((l) => logs.push(l), () => () => 42);
  expect(working()).toBe(42);
  expect(logs).toEqual([]);
});
