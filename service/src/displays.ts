// Whether the computer's displays are on, read from the kernel: each display connector has a folder in /sys/class/drm
// (`card1-DP-1`, `card2-HDMI-A-3`) whose `status` says whether a display is connected and whose `dpms` says its power state
// (`On`, or `Off`, `Standby`, `Suspend`). It needs no desktop bus and is the same on any Linux desktop. Only ever read: nothing
// here writes. The folder is a parameter, so tests and the simulation give one of their own.
//
// The lock screen and the screen saver are not followed: a locked computer with its display on is `on`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DisplayState } from "./messages";

/** Where the kernel says it on Linux. */
export const DISPLAYS_FOLDER = "/sys/class/drm";

/** A connector's folder: a card, a dash, the connector's name. `card1`, `renderD128` and `version` are not connectors. */
const CONNECTOR = /^card\d+-./;

/**
 * The displays' state as that folder says it now: `off` when at least one connector is connected and none of the connected
 * ones has `dpms` `On`; `on` when one has; `unknown` when there is no folder (none given, or it cannot be read) or no
 * connected connector. A connector whose `status` or `dpms` cannot be read says nothing.
 */
export function readDisplays(folder: string | undefined): DisplayState {
  if (folder === undefined) return "unknown";
  let names: string[];
  try { names = readdirSync(folder); } catch { return "unknown"; }
  let connected = 0;
  for (const name of names) {
    if (!CONNECTOR.test(name)) continue;
    try {
      if (readFileSync(join(folder, name, "status"), "utf8").trim() !== "connected") continue;
      const dpms = readFileSync(join(folder, name, "dpms"), "utf8").trim();
      if (dpms === "On") return "on";
      connected++;
    } catch { /* says nothing */ }
  }
  return connected > 0 ? "off" : "unknown";
}
