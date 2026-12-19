// What `bun run sim` is asked for on its command line (src/simulate.ts), read here so it can be tested without starting it.
import { SIM_PORT } from "../constants";
import { PADS } from "../lie";
import type { Kind } from "../messages";

export const SIM_USAGE = "usage: bun run sim [--port 2517] [--state <dir>] [--own <folder>] [--minute <seconds>] [--firmware open|vendor] [--hubs <n> | --hub base,key,fader,knob,dial,roller ... | --modules base,key,fader,knob,dial,roller]";

/** The most MasterHubs `--hubs` makes: each is five Modules for the Service to join and a Client to draw. */
export const SIM_HUBS_MAX = 100;

export interface SimOptions {
  port: number;
  /** A folder to keep the state in, made when missing, so a second run restores; undefined: a fresh one, removed on quit. */
  state?: string;
  /** A folder of the person's own Applets, watched; undefined: none. */
  own?: string;
  /** How long a minute lasts for going dark, in ms (`--minute <seconds>`); undefined: a minute. */
  minuteMs?: number;
  /** The MasterHubs attached at start, each the Modules on it in this order: one MasterHub with a Module of each kind when nothing says otherwise. */
  hubs: Kind[][];
  /**
   * Which firmware every simulated Base, Fader module and Knob module runs: the open one, which lights each LED, unless
   * `--firmware vendor` asks for the vendor's, which lights whole Lights, as every real Module does today.
   */
  firmware: "open" | "vendor";
}

/** The kinds a list may name. */
const KINDS: Kind[] = ["base", "key", "fader", "knob", "dial", "roller"];
/** What a MasterHub has when nothing names its Modules: one of each of the five kinds there were before the Roller module, and no Roller module. */
const DEFAULT_KINDS: Kind[] = ["base", "key", "fader", "knob", "dial"];
const FLAGS = ["--port", "--state", "--own", "--minute", "--modules", "--hubs", "--hub", "--firmware"];

/**
 * The options in `args` (the words after the script's name), or the sentence saying what is wrong with them. The simulated
 * MasterHubs are said in one of three ways: `--hubs <n>`, that many MasterHubs with one Module of each of the five kinds (no Roller module); `--hub <list>`,
 * once for each MasterHub, its Modules as kinds joined by commas, where a kind may come more than once (two Fader modules on
 * one Base); or `--modules <list>`, one MasterHub with each kind at most once, or `none`. `--minute <seconds>`: how many
 * seconds a minute lasts where the MasterHubs go dark after so many minutes, so that can be tried without waiting.
 * `--firmware open|vendor`: which firmware the simulated Modules with Lighting run (open when not said).
 * `--help` is answered with the usage.
 */
export function simOptions(args: string[]): SimOptions | { help: true } | string {
  const given = new Map<string, string>(), each: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === "--help" || flag === "-h") return { help: true };
    if (!FLAGS.includes(flag)) return `${flag} is not an option`;
    if (given.has(flag) && flag !== "--hub") return `${flag} is given twice`;
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) return `${flag} needs a value`;
    given.set(flag, value);
    if (flag === "--hub") each.push(value);
  }
  const o: SimOptions = { port: SIM_PORT, hubs: [[...DEFAULT_KINDS]], firmware: "open" };
  const firmware = given.get("--firmware");
  if (firmware !== undefined) {
    if (firmware !== "open" && firmware !== "vendor") return "--firmware must be open or vendor: which firmware the simulated Base, Fader and Knob modules run";
    o.firmware = firmware;
  }
  const port = given.get("--port");
  if (port !== undefined) {
    if (!/^\d+$/.test(port) || Number(port) > 65535) return `--port must be a port number, 0 to 65535 (0: any free port)`;
    o.port = Number(port);
  }
  const state = given.get("--state"), own = given.get("--own"), modules = given.get("--modules"), hubs = given.get("--hubs");
  if (state !== undefined) o.state = state;
  if (own !== undefined) o.own = own;
  const minute = given.get("--minute");
  if (minute !== undefined) {
    const seconds = /^\d+(\.\d+)?$/.test(minute) ? Number(minute) : NaN;
    if (!(seconds > 0 && seconds <= 60)) return "--minute must be how many seconds a minute lasts, more than 0 and at most 60";
    o.minuteMs = Math.round(seconds * 1000);
  }
  if ([modules !== undefined, hubs !== undefined, each.length > 0].filter(Boolean).length > 1) return "--modules, --hubs and --hub each say which MasterHubs there are: give only one of them";
  /** The kinds a list names, or the sentence refusing it. */
  const kinds = (flag: string, list: string[], once: boolean): Kind[] | string => {
    for (const [i, m] of list.entries()) {
      if (!KINDS.includes(m as Kind)) return `${flag} takes ${KINDS.join(", ")}${once ? " or none" : ""}, joined by commas: ${m || "an empty name"} is not one`;
      if (once && list.indexOf(m) !== i) return `--modules names ${m} twice`;
    }
    return list as Kind[];
  };
  if (modules !== undefined) {
    const list = kinds("--modules", modules === "none" ? [] : modules.split(",").map((m) => m.trim()), true);
    if (typeof list === "string") return list;
    o.hubs = [list];
  }
  if (hubs !== undefined) {
    if (!/^\d+$/.test(hubs) || Number(hubs) < 1 || Number(hubs) > SIM_HUBS_MAX) return `--hubs must be a number of MasterHubs, 1 to ${SIM_HUBS_MAX}`;
    o.hubs = Array.from({ length: Number(hubs) }, () => [...DEFAULT_KINDS]);
  }
  if (each.length > 0) {
    o.hubs = [];
    for (const value of each) {
      const list = kinds("--hub", value.split(",").map((m) => m.trim()), false);
      if (typeof list === "string") return list;
      if (list.filter((k) => k === "base").length > 1) return "--hub names one MasterHub, which has one Base: give --hub again for another";
      // Every simulated Module is put on a pad of its Base, and a Base has as many as the table of pads holds.
      const modules = list.filter((k) => k !== "base").length, pads = Object.keys(PADS).length;
      if (modules > pads) return `--hub names one MasterHub, whose Base has ${pads} pads: ${modules} Modules are more than it holds`;
      o.hubs.push(list);
    }
  }
  return o;
}
