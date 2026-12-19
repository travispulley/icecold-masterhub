// The crash hand-back helper over a temp sysfs whose nodes are plain files, with the ioctl faked: nothing opens /dev/hidraw*.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { handBackAll, serviceRunning } from "../src/handback";
import { hex } from "../src/protocol/reports";
import { HIDIOCSFEATURE } from "../src/transport/libc";

/** A sysfs root and a dev directory holding one plain file per node. */
function hub(devs: Record<string, [string, string]>): { root: string; dev: string } {
  const root = mkdtempSync(`${tmpdir()}/hidraw-`), dev = mkdtempSync(`${tmpdir()}/dev-`);
  for (const [name, [product, uniq]] of Object.entries(devs)) {
    mkdirSync(`${root}/${name}/device`, { recursive: true });
    writeFileSync(`${root}/${name}/device/uevent`, `HID_ID=0003:00002516:0000${product}\nHID_UNIQ=${uniq}\n`);
    writeFileSync(`${dev}/${name}`, "");
  }
  return { root, dev };
}

const all = { hidraw1: ["01f6", "BASE"], hidraw2: ["01fe", "KEY"], hidraw3: ["0200", "FADER"], hidraw4: ["0202", "KNOB"], hidraw5: ["0206", "DIAL"] } as Record<string, [string, string]>;

test("sends exactly the two mode-0 SETs, to the Key and Dial modules only", () => {
  const { root, dev } = hub(all);
  const calls: { node: string; request: number; bytes: string }[] = [];
  const logs: string[] = [];
  const ok = handBackAll({ log: (l) => logs.push(l), root, dev, ioctl: (fd, request, buf) => {
    calls.push({ node: readlinkSync(`/proc/self/fd/${fd}`), request, bytes: hex(buf) });
    return 32;
  } });
  expect(ok).toBe(true);
  const set = (b: string) => `${b} ${Array(29).fill("00").join(" ")}`; // 32 bytes, zero padded
  expect(calls).toEqual([
    { node: `${dev}/hidraw2`, request: HIDIOCSFEATURE(32), bytes: set("03 3a 00") },
    { node: `${dev}/hidraw5`, request: HIDIOCSFEATURE(32), bytes: set("03 49 00") },
  ]);
  expect(logs).toEqual(["handed back key serial=KEY", "handed back dial serial=DIAL"]);
});

test("a SET that fails is logged and the other Module is still handed back; the result says so", () => {
  const { root, dev } = hub(all);
  const logs: string[] = [];
  const ok = handBackAll({ log: (l) => logs.push(l), root, dev, ioctl: (_fd, _request, buf) => (buf[1] === 0x3a ? -1 : 32) });
  expect(ok).toBe(false);
  expect(logs).toEqual([expect.stringMatching(new RegExp(`^could not hand back key ${dev}/hidraw2: errno \\d+$`)), "handed back dial serial=DIAL"]);
});

test("with no Key or Dial module it sends nothing and says so", () => {
  const { root, dev } = hub({ hidraw1: ["01f6", "BASE"], hidraw4: ["0202", "KNOB"] });
  const logs: string[] = [];
  const ok = handBackAll({ log: (l) => logs.push(l), root, dev, ioctl: () => { throw new Error("no ioctl expected"); } });
  expect(ok).toBe(true);
  expect(logs).toEqual(["no Key or Dial module found"]);
});

test("a Service holding the port counts as running", async () => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const port = server.port!;
  expect(await serviceRunning(port)).toBe(true);
  await server.stop(true);
  expect(await serviceRunning(port)).toBe(false);
});
