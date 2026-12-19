// Carry-over: reads a running Service (its hello and every picture) and saves it as the state in a state directory, so the first
// start of a newer Service finds everything the older one held. It needs only `hello.modules` and the /image/... URLs, so it works
// against a Service that has no Presets or history. It only reads from the Service, never sends it anything, and never removes a file.
// It carries the state only: not the Module names (modules.json), not the settings (settings.json) and not a Key module's own table of Key windows (windows.json),
// which are no part of the state; copy those files, or set them again.
// It reads the hello first and the pictures after, so run it when nothing is being changed. It reports success only after it has
// read the saved state back from the directory and found it the same as what it read from the Service.
//   bun tools/carry-over.ts [--from http://127.0.0.1:2516] [--dir <default state dir>] [--force]
import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp, { type OutputInfo } from "sharp";
import { LIGHT_COUNT, SIZES } from "../src/constants";
import { isNudge, type Snapshot } from "../src/masterhub";
import type { Hello, Light } from "../src/messages";
import { fromRgb, type Fitted } from "../src/pictures";
import { defaultStateDir, openStore } from "../src/store";

/** The part of a hello this tool reads: the same in every version of the Service. */
type Modules = Hello["modules"];

const HELLO_MS = 5000, PICTURE_MS = 5000;

/**
 * Reads the Service at `from` and saves what it holds as the state in `dir`. Refuses when `dir` already holds a state.json
 * unless `force`, before it connects. `say` is told each step. `helloMs` and `pictureMs` are how long to wait for the hello and
 * for each picture (default 5000 each). It resolves only when the state read back from `dir` equals what it read from the Service.
 */
export async function carryOver(from: string, dir: string, o: { force?: boolean; say?: (line: string) => void; helloMs?: number; pictureMs?: number } = {}): Promise<{ pictures: number }> {
  const say = o.say ?? (() => {});
  const file = join(dir, "state.json");
  if (existsSync(file) && !o.force) throw new Error(`${file} already exists: use --force to replace it`);
  const base = new URL(from);

  say(`reading the hello from ${base.origin}`);
  const modules = await readModules(base, o.helloMs ?? HELLO_MS);

  const light = (l: Light): Light => ({ colour: l.colour.toLowerCase(), brightness: l.brightness, effect: l.effect });
  const faders = modules.fader.faders.map((f) => light(f.light)), knobs = modules.knob.knobs.map((k) => light(k.light));
  if (faders.length !== LIGHT_COUNT.fader || knobs.length !== LIGHT_COUNT.knob || modules.key.keys.length !== 15) throw new Error("the hello has the wrong number of Faders, Knobs or Keys");

  let pictures = 0;
  const picture = async (url: string | null, size: readonly [number, number], what: string): Promise<Fitted | null> => {
    if (url === null) return null;
    say(`reading ${what}`);
    const fitted = await fetchPicture(new URL(url, base), size, what, o.pictureMs ?? PICTURE_MS);
    pictures++;
    return fitted;
  };
  const keys: (Fitted | null)[] = [];
  for (const [i, k] of modules.key.keys.entries()) keys.push(await picture(k.image, SIZES.key, `the Key ${i} image`));
  const snapshot: Snapshot = {
    lights: { base: [light(modules.base.light)], fader: faders, knob: knobs },
    brightness: { key: modules.key.screen.brightness, dial: modules.dial.screen.brightness },
    keys: { key: keys },
    panel: { key: await picture(modules.key.screen.panel, SIZES.panel, "the Whole-panel image") },
    dial: { dial: await picture(modules.dial.screen.image, SIZES.dial, "the Dial image") },
    // Each Key's nudge where the hello says one (a Service from before the nudge says none: 0, 0).
    nudge: { key: modules.key.keys.map((k) => (isNudge(k.nudge?.x) && isNudge(k.nudge?.y) ? { x: k.nudge.x, y: k.nudge.y } : { x: 0, y: 0 })) },
    // The Key module's void where the hello says one (a Service from before it says none: black).
    void: { key: modules.key.screen.void === "shown" ? "shown" : "black" },
    placements: [], // the hand-set look only: no Placement is carried over
  };

  say(`saving to ${dir}`);
  const saveLog: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 0, log: (l) => { saveLog.push(l); say(l); } });
  store.save(snapshot);
  await store.flush(); // no tidy(): nothing already in the directory is removed
  await verify(dir, snapshot, saveLog.find((l) => l.startsWith("could not save state")), say);
  say(`verified the saved state in ${dir}`);
  return { pictures };
}

/**
 * The store logs a save that fails and goes on, so the only proof that the state is on disk is to read it back, through a new
 * store, and compare it with what was built. A difference, or nothing there, is an error.
 */
async function verify(dir: string, built: Snapshot, saveFailed: string | undefined, say: (line: string) => void): Promise<void> {
  const why: string[] = saveFailed === undefined ? [] : [saveFailed];
  let read: Snapshot | null = null;
  try {
    read = await (await openStore(dir, { saveDelayMs: 0, log: (l) => { why.push(l); say(l); } })).load();
  } catch (e) { why.push((e as Error).message); }
  const problem = read === null ? `nothing could be read back${why.length > 0 ? ` (${why[0]})` : ""}` : difference(built, read);
  if (problem !== undefined) throw new Error(`could not keep the state in ${dir}: ${problem}. Nothing was verified: do not rely on this directory.`);
}

/** What differs between two Snapshots, or undefined when they are the same: every Light, both brightnesses, every nudge, and each picture's size and pixels. */
function difference(a: Snapshot, b: Snapshot): string | undefined {
  if (JSON.stringify(a.lights) !== JSON.stringify(b.lights)) return "the Lights read back differ";
  if (a.brightness.key !== b.brightness.key || a.brightness.dial !== b.brightness.dial) return "the Screen brightnesses read back differ";
  if (JSON.stringify(a.nudge.key) !== JSON.stringify(b.nudge.key)) return "the nudges read back differ";
  if ((a.void?.key ?? "black") !== (b.void?.key ?? "black")) return "the void read back differs";
  const pictures: [string, Fitted | null, Fitted | null][] = [...a.keys.key.map((p, i): [string, Fitted | null, Fitted | null] => [`the Key ${i} image`, p, b.keys.key?.[i] ?? null]), ["the Whole-panel image", a.panel.key, b.panel.key ?? null], ["the Dial image", a.dial.dial, b.dial.dial ?? null]];
  for (const [what, x, y] of pictures) {
    if (x === null || y === null) { if (x !== y) return `${what} read back ${y === null ? "missing" : "where there was none"}`; continue; }
    if (x.width !== y.width || x.height !== y.height) return `${what} read back as ${y.width}x${y.height}, not ${x.width}x${x.height}`;
    if (Buffer.compare(x.rgb, y.rgb) !== 0) return `${what} read back with other pixels`;
  }
  return undefined;
}

/** Connects as a Client only long enough to receive the hello, sends nothing, and closes. */
function readModules(base: URL, ms: number): Promise<Modules> {
  const url = new URL("/ws", base);
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const done = (end: () => void) => { clearTimeout(timer); ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); end(); };
    const timer = setTimeout(() => done(() => reject(new Error(`no hello from ${base.origin} within ${ms} ms`))), ms);
    ws.onerror = () => done(() => reject(new Error(`could not connect to ${url}`)));
    ws.onclose = () => done(() => reject(new Error(`${url} closed before it sent a hello`)));
    ws.onmessage = (ev) => {
      let m: any;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m?.type !== "hello") return;
      done(() => (isModules(m.modules) ? resolve(m.modules) : reject(new Error("the hello is not the shape a Service sends"))));
    };
  });
}

function isModules(m: any): m is Modules {
  const url = (v: unknown) => v === null || typeof v === "string";
  return Boolean(m?.base?.light && Array.isArray(m.key?.keys) && m.key.keys.every((k: any) => url(k?.image)) && m.key.screen && url(m.key.screen.panel) && Array.isArray(m.fader?.faders) && Array.isArray(m.knob?.knobs) && m.dial?.screen && url(m.dial.screen.image));
}

/** The Screen-sized picture at `url`, from its JPEG. */
async function fetchPicture(url: URL, [width, height]: readonly [number, number], what: string, ms: number): Promise<Fitted> {
  let data: Buffer, info: OutputInfo;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    ({ data, info } = await sharp(await res.bytes()).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true }));
  } catch (e) {
    throw new Error(`${what}: could not read ${url}: ${(e as Error).message}`);
  }
  if (info.width !== width || info.height !== height) throw new Error(`${what} is ${info.width}x${info.height}, not ${width}x${height}`);
  return fromRgb(new Uint8Array(data.buffer, data.byteOffset, data.length), width, height);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let from = "http://127.0.0.1:2516", dir = defaultStateDir(process.env), force = false;
  try {
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "--force") force = true;
      else if (a === "--from" || a === "--dir") {
        const v = args[++i];
        if (v === undefined) throw new Error(`${a} needs a value`);
        if (a === "--from") from = v; else dir = v;
      } else throw new Error(`unknown argument ${a}\nusage: bun tools/carry-over.ts [--from <url>] [--dir <state dir>] [--force]`);
    }
    const { pictures } = await carryOver(from, dir, { force, say: console.log });
    console.log(`carried over ${pictures} picture${pictures === 1 ? "" : "s"} into ${dir}`);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
