import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { findModules } from "../src/transport/sysfs";

test("finds Modules by vendor and product id, with their serial", () => {
  const root = mkdtempSync(`${tmpdir()}/hidraw-`);
  const dev = (name: string, id: string, uniq: string) => {
    mkdirSync(`${root}/${name}/device`, { recursive: true });
    writeFileSync(`${root}/${name}/device/uevent`, `DRIVER=hid-generic\nHID_ID=${id}\nHID_NAME=x\nHID_UNIQ=${uniq}\n`);
  };
  dev("hidraw6", "0003:00002516:000001F6", "MHBS01");
  dev("hidraw9", "0003:00002516:00000202", "MHKB03");
  dev("hidraw3", "0003:00002516:00000204", "ROLLER");
  dev("hidraw4", "0003:00002516:00000299", "STRANGER");
  dev("hidraw1", "0003:0000046D:0000C52B", "MOUSE");
  expect(findModules(root).sort((a, b) => a.node.localeCompare(b.node))).toEqual([
    { node: "/dev/hidraw3", product: 0x0204, kind: "roller", serial: "ROLLER", port: null },
    { node: "/dev/hidraw4", product: 0x0299, kind: null, serial: "STRANGER", port: null },
    { node: "/dev/hidraw6", product: 0x01f6, kind: "base", serial: "MHBS01", port: null },
    { node: "/dev/hidraw9", product: 0x0202, kind: "knob", serial: "MHKB03", port: null },
  ]);
});

test("a missing root, a device with no uevent, and a missing serial are tolerated", () => {
  expect(findModules(`${tmpdir()}/no-such-hidraw-root`)).toEqual([]);
  const root = mkdtempSync(`${tmpdir()}/hidraw-`);
  mkdirSync(`${root}/hidraw0`, { recursive: true });
  mkdirSync(`${root}/hidraw2/device`, { recursive: true });
  writeFileSync(`${root}/hidraw2/device/uevent`, "HID_ID=0003:00002516:00000206\n");
  expect(findModules(root)).toEqual([{ node: "/dev/hidraw2", product: 0x0206, kind: "dial", serial: "", port: null }]);
});
