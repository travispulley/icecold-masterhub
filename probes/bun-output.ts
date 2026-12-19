/**
 * Proof without eyes: Bun writes an output report to a hidraw node and the Module takes it.
 *
 *     bun probes/bun-output.ts
 *
 * The Base only (M0 family: no init, feature GETs safe at any time). Sends, in order:
 *   GET 32                     Lighting brightness, before
 *   output 02 2e 00 00 0b      Base Lighting brightness 11   (fs.writeSync, 64 bytes)
 *   GET 32                     must now read 11
 *   output 02 2e 00 00 0a      Base Lighting brightness 10 (Travis's level)
 *   GET 32                     must now read 10
 * A step of one brightness level is not visible, and nothing is saved to flash (save byte 0).
 * The ioctl and errno pattern is probes/bun-hidraw.ts's.
 */

import { dlopen, FFIType, ptr, read as peek } from "bun:ffi";
import { closeSync, constants, openSync, readdirSync, readFileSync, writeSync } from "node:fs";

const BASE = { vendor: 0x2516, product: 0x01f6 };
const M0_REPORT_LEN = 64;
const FEATURE_LEN = 32;
const LIGHTING_BRIGHTNESS = 0x32; // the only GET this file sends
const hidioc = (nr: number, len: number) => ((3 << 30) | (len << 16) | (0x48 << 8) | nr) >>> 0;

const libc = dlopen("libc.so.6", {
  ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
  __errno_location: { args: [], returns: FFIType.ptr },
}).symbols;
const errno = () => peek.i32(libc.__errno_location()!, 0);
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");

function findBase(): string {
  for (const dev of readdirSync("/sys/class/hidraw").sort()) {
    const m = readFileSync(`/sys/class/hidraw/${dev}/device/uevent`, "utf8").match(/^HID_ID=\w+:(\w+):(\w+)$/m);
    if (m && parseInt(m[1], 16) === BASE.vendor && parseInt(m[2], 16) === BASE.product) return `/dev/${dev}`;
  }
  throw new Error("Base not attached");
}

function getBrightness(fd: number): number {
  const buf = new Uint8Array(FEATURE_LEN);
  buf[0] = LIGHTING_BRIGHTNESS;
  if (libc.ioctl(fd, hidioc(0x07, FEATURE_LEN), ptr(buf)) < 0) throw new Error(`HIDIOCGFEATURE failed, errno ${errno()}`);
  console.log(`  GET 32 -> ${hex(buf.subarray(0, 4))}`);
  return buf[2]; // [id, payload length, one byte per Light]
}

/** Output report 02 2e <target 00 = Base> <index 00> <level>, zero padded: the save byte stays 0. */
function setBrightness(fd: number, level: number): void {
  if (!(level >= 1 && level <= 100)) throw new Error("brightness is 1-100");
  const report = new Uint8Array(M0_REPORT_LEN);
  report.set([0x02, 0x2e, 0x00, 0x00, level]);
  const n = writeSync(fd, report);
  console.log(`  write ${hex(report.subarray(0, 5))} ... (${report.length} bytes) -> wrote ${n}`);
  if (n !== M0_REPORT_LEN) throw new Error("short write");
}

const path = findBase();
console.log(`Base at ${path}`);
const fd = openSync(path, constants.O_RDWR | constants.O_NONBLOCK);
let ok = true;
try {
  console.log(`before: ${getBrightness(fd)}`);
  for (const level of [11, 10]) {
    setBrightness(fd, level);
    await Bun.sleep(100);
    const got = getBrightness(fd);
    console.log(`set ${level}, read back ${got}: ${got === level ? "match" : "MISMATCH"}`);
    ok &&= got === level;
  }
} finally {
  closeSync(fd);
}
console.log(ok ? "PASS: output reports from Bun reach the Module" : "FAIL");
process.exit(ok ? 0 : 1);
