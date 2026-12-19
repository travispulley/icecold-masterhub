// Finding the Modules: /sys/class/hidraw/*/device/uevent, `HID_ID=<bus>:<vendor>:<product>` and `HID_UNIQ=<serial>`.
// Never by node number: the numbers change across replugs (protocol.md, "Finding the Modules"). Where a Module sits is read
// from the path sysfs keeps its device under, which holds the name of its USB device: its port path (`3-4.1.1.3`).
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { PRODUCT_KIND, VENDOR_ID } from "../constants";
import type { Kind } from "../messages";

/**
 * `kind` is null for a product of the Cooler Master vendor id that the Service has no kind for (the Roller module has one: it is found and heard, and sent only its firmware GET).
 * `port` is the Module's USB port path, null when the device's path in sysfs holds none.
 */
export interface Found { node: string; product: number; kind: Kind | null; serial: string; port: string | null }

/** A USB device's name in sysfs: its bus, then the port on each hub down to it, as `3-4` or `3-4.1.1.3`. */
const USB_DEVICE = /^\d+-\d+(\.\d+)*$/;

/**
 * The port path of the USB device a hidraw device belongs to: `device` is a link into the device tree
 * (`.../usb3/3-4/3-4.1/3-4.1.1/3-4.1.1.3/3-4.1.1.3:1.0/0003:2516:01FE.0012`), and the last folder on that path named as a
 * USB device is the Module's own. Null when the path cannot be read or names none.
 */
function portOf(device: string): string | null {
  let path: string;
  try { path = realpathSync(device); } catch { return null; }
  return path.split("/").findLast((part) => USB_DEVICE.test(part)) ?? null;
}

/** `dev` is where the nodes live: /dev, or a temp directory in tests. */
export function findModules(root = "/sys/class/hidraw", dev = "/dev"): Found[] {
  let names: string[];
  try { names = readdirSync(root); } catch { return []; } // no hidraw at all: nothing found
  const found: Found[] = [];
  for (const name of names.sort()) {
    let uevent: string;
    try { uevent = readFileSync(`${root}/${name}/device/uevent`, "utf8"); } catch { continue; } // gone mid-scan
    const id = uevent.match(/^HID_ID=\w+:(\w+):(\w+)$/m);
    if (!id || parseInt(id[1], 16) !== VENDOR_ID) continue;
    const product = parseInt(id[2], 16);
    const serial = uevent.match(/^HID_UNIQ=(.*)$/m)?.[1].trim() ?? "";
    found.push({ node: `${dev}/${name}`, product, kind: PRODUCT_KIND[product] ?? null, serial, port: portOf(`${root}/${name}/device`) });
  }
  return found;
}
