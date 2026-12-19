// Acceptance of Applets, guided on the MasterHub itself: a Client that places the built-in Applets over the WebSocket, writes
// each step's instruction on the Dial Screen as a hand-set picture, and takes the answer from the two bottom Knobs, which it
// lights for the purpose: the right one (green) says yes, the left one (red) says no. It opens no window and can run in the
// background for as long as it takes; each wait gives up after `--wait` minutes.
//   bun tools/acceptance-applets.ts [--to ws://127.0.0.1:2516/ws] [--signals <folder>] [--log <file>] [--wait 45]
// What it changes, and puts back when it ends, however it ends: the hand-set Dial picture and the two Knob Lights (kept in
// Preset 6 meanwhile, loaded again and cleared at the end), Presets 4 and 5 (used and cleared), every Placement it placed
// (removed), and a check `acceptance-flag` in the signals folder (removed). It refuses to start when Presets 4 to 6 are not all
// empty or any Placement is in force, so it never puts back less than it found. The undo steps it leaves cannot be removed.
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { serviceFolders } from "../src/store";

function option(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i < 0 ? undefined : process.argv[i + 1];
}
const TO = option("--to") ?? "ws://127.0.0.1:2516/ws";
const SIGNALS = option("--signals") ?? join(serviceFolders(process.env, 0).configDir, "signals");
const LOG = option("--log");
const WAIT_MS = Number(option("--wait") ?? 45) * 60_000;
const CHECK = "acceptance-flag";
const FLAG = join(process.env.XDG_RUNTIME_DIR || tmpdir(), "masterhub-acceptance.flag");
const [SLOT_A, SLOT_B, SLOT_BEFORE] = [3, 4, 5];
const [NO, YES] = [0, 1]; // the Knobs that answer: bottom-left and bottom-right
const ALL_KEYS = Array.from({ length: 15 }, (_, i) => `key:${i}`);

type Msg = Record<string, any>;
const started = Date.now();
const say = (line: string) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(7)} s  ${line}`);

// ---- the Client ------------------------------------------------------------------------------------------------------------

const ws = new WebSocket(TO);
ws.binaryType = "arraybuffer";
let hello: Msg | undefined;
const placements = new Map<string, Msg>(); // every Placement in force, by its `placement`
const presets: (Msg | null)[] = [];
const knobDown = [false, false, false];
let watchers: ((m: Msg) => void)[] = []; // told every message, until removed
let nextId = 0;

ws.onmessage = (e) => {
  if (typeof e.data !== "string") return;
  const m = JSON.parse(e.data) as Msg;
  if (m.type === "hello") {
    hello = m;
    for (const p of m.placements ?? []) placements.set(p.placement, p);
    presets.splice(0, presets.length, ...(m.presets ?? []));
  } else if (m.type === "placement") {
    if (m.removed) placements.delete(m.placement); else placements.set(m.placement, m);
  } else if (m.type === "preset") presets[m.slot] = m.name === null ? null : { name: m.name, savedAt: m.savedAt };
  else if (m.type === "knob" && "down" in m) knobDown[m.index] = m.down;
  for (const w of [...watchers]) w(m);
};
const closed = new Promise<never>((_, reject) => {
  ws.onclose = () => reject(new Error("the Service closed the connection"));
  ws.onerror = () => reject(new Error(`cannot reach the Service at ${TO}`));
});
closed.catch(() => {}); // heard through the races below

/** Resolves with the first message `want` accepts; rejects after `ms`, or when the connection goes. */
function next(want: (m: Msg) => boolean, ms: number, what: string): Promise<Msg> {
  let w: (m: Msg) => void, timer: ReturnType<typeof setTimeout>;
  const found = new Promise<Msg>((resolve, reject) => {
    w = (m) => { if (want(m)) resolve(m); };
    watchers.push(w);
    timer = setTimeout(() => reject(new Error(`gave up waiting for ${what}`)), ms);
  });
  return Promise.race([found, closed]).finally(() => { clearTimeout(timer); watchers = watchers.filter((x) => x !== w); });
}

/** Sends a write and resolves with its answer: the first message carrying its id that `done` accepts. An `error` rejects. */
async function ask(message: Msg, bytes?: Uint8Array, done: (m: Msg) => boolean = () => true): Promise<Msg> {
  const id = `acc${nextId++}`;
  const answer = next((m) => m.id === id && (m.type === "error" || done(m)), 20_000, `the answer to ${JSON.stringify(message)}`);
  const text = JSON.stringify({ ...message, id });
  if (bytes === undefined) ws.send(text);
  else ws.send(Buffer.concat([Buffer.from(text + "\n"), bytes]));
  const m = await answer;
  if (m.type === "error") throw new Error(`${message.type} refused: ${m.message}`);
  return m;
}

const place = async (applet: string, places: string[], settings: Msg = {}, pinned = false): Promise<string> =>
  (await ask({ type: "place", applet, places, settings, pinned }, undefined, (m) => m.type === "placement" && !m.removed)).placement;
const remove = (placement: string) => ask({ type: "placement", placement, remove: true });
const removeAll = async () => { for (const id of [...placements.keys()]) if (placements.has(id)) await remove(id); };
const savePreset = (slot: number, name: string) => ask({ type: "preset", slot, action: "save", name });
const loadPreset = (slot: number) => ask({ type: "preset", slot, action: "load" }, undefined, (m) => m.type === "history");
const clearPreset = (slot: number) => ask({ type: "preset", slot, action: "clear" });
const upload = async (bytes: Uint8Array): Promise<{ file: string }> => ({ file: (await ask({ type: "file" }, bytes)).file });

// ---- pictures --------------------------------------------------------------------------------------------------------------

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * A card for the Dial Screen: a title in a colour and lines of white text, centred, at the largest size at which every line
 * fits a round screen (the Dial Screen's corners may not show).
 */
async function card(title: string, lines: string[], colour = "#ffcc33"): Promise<Uint8Array> {
  const all = [title, ...lines];
  let size = 26, lead = 0, top = 0;
  for (; size > 11; size--) {
    lead = size * 1.22;
    top = 120 - ((all.length - 1) * lead) / 2;
    const fits = all.every((l, i) => {
      const dy = Math.abs(top + i * lead - 120) + size * 0.6;
      return dy < 116 && l.length * size * 0.52 <= 2 * Math.sqrt(116 * 116 - dy * dy); // a glyph is about half its size wide
    });
    if (fits) break;
  }
  const text = all.map((l, i) => `<text x="120" y="${(top + i * lead + size * 0.35).toFixed(1)}" fill="${i === 0 ? colour : "#ffffff"}"`
    + `${i === 0 ? ' font-weight="bold"' : ""}>${xml(l)}</text>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#000000"/>`
    + `<g font-family="sans-serif" font-size="${size}" text-anchor="middle">${text}</g></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}

/** A plain square picture for a Key: a word on a colour. */
async function tile(word: string, background: string): Promise<Uint8Array> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><rect width="144" height="144" fill="${background}"/>`
    + `<text x="72" y="${word.length > 1 ? 86 : 104}" font-family="sans-serif" font-weight="bold" font-size="${word.length > 1 ? 40 : 96}" `
    + `text-anchor="middle" fill="#ffffff">${xml(word)}</text></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}

/** Writes a card on the Dial Screen, as the hand-set Dial picture. */
async function tell(title: string, lines: string[], colour?: string): Promise<void> {
  say(`Dial: ${title} | ${lines.join(" | ")}`);
  await ask({ type: "image", module: "dial" }, await card(title, lines, colour));
}

// ---- answers ---------------------------------------------------------------------------------------------------------------

/** Waits for a press of the right Knob (true) or the left one (false), once both are up. */
async function answer(): Promise<boolean> {
  const until = Date.now() + WAIT_MS;
  while (knobDown[NO] || knobDown[YES]) await next((m) => m.type === "knob" && m.down === false, until - Date.now(), "the Knobs to be let go");
  const m = await next((m) => m.type === "knob" && m.down === true && (m.index === NO || m.index === YES), until - Date.now(), "a yes or no on the Knobs");
  return m.index === YES;
}

interface Result { step: string; saw: boolean; observed: Record<string, unknown> }
const results: Result[] = [];

/** Runs one step: `during` hears every message while the answer is awaited and returns what it counted. */
async function step(name: string, observe: (m: Msg) => void, observed: () => Record<string, unknown>): Promise<boolean> {
  const trouble: string[] = [];
  const w = (m: Msg) => {
    if (m.type === "applet-log") trouble.push(`log ${m.placement}: ${m.line}`);
    if (m.type === "placement" && m.error) trouble.push(`${m.applet} ${m.placement} ${m.state}: ${m.error}`);
    observe(m);
  };
  watchers.push(w);
  try {
    const saw = await answer();
    results.push({ step: name, saw, observed: { ...observed(), ...(trouble.length ? { trouble: [...new Set(trouble)].slice(0, 20) } : {}) } });
    say(`${name}: ${saw ? "YES" : "NO"} ${JSON.stringify(results[results.length - 1].observed)}`);
    return saw;
  } finally { watchers = watchers.filter((x) => x !== w); }
}

// ---- the look, kept and put back -------------------------------------------------------------------------------------------

const look = (h: Msg) => JSON.stringify({ modules: h.modules, presets: h.presets, placements: h.placements }).replace(/\?r=\d+/g, "").replace(/"down":true/g, '"down":false').replace(/"at":\d+/g, '"at":0');
let before: string | undefined; // the look as found, once Preset 6 holds it
let finishing: Promise<void> | undefined;

/** Puts everything back: Placements removed, the look of Preset 6 loaded, Presets 4 to 6 cleared, the check and flag removed. */
function putBack(): Promise<void> {
  return (finishing ??= (async () => {
    rmSync(FLAG, { force: true });
    rmSync(join(SIGNALS, CHECK), { force: true });
    if (before === undefined || ws.readyState !== WebSocket.OPEN) return;
    const attempt = async (what: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { say(`could not ${what}: ${(e as Error).message}`); } };
    await attempt("remove the Placements", removeAll);
    await attempt("load Preset 6", () => loadPreset(SLOT_BEFORE));
    await attempt("remove the Placements", removeAll); // none is expected: Preset 6 holds none
    for (const slot of [SLOT_A, SLOT_B, SLOT_BEFORE]) if (presets[slot]) await attempt(`clear Preset ${slot + 1}`, () => clearPreset(slot));
  })());
}

/** Reads a fresh hello on a connection of its own. */
function freshHello(): Promise<Msg> {
  return new Promise((resolve, reject) => {
    const c = new WebSocket(TO);
    const t = setTimeout(() => { c.close(); reject(new Error("no hello")); }, 5000);
    c.onmessage = (e) => { if (typeof e.data === "string") { clearTimeout(t); c.close(); resolve(JSON.parse(e.data)); } };
    c.onerror = () => { clearTimeout(t); reject(new Error("cannot connect")); };
  });
}

// ---- the steps -------------------------------------------------------------------------------------------------------------

async function run(): Promise<void> {
  await next((m) => m.type === "hello", 5000, "the hello");
  const h = hello!;
  if (!Array.isArray(h.applets)) throw new Error("this Service knows no Applets");
  if (h.applets.length === 0) await next((m) => m.type === "applets", 10_000, "the Applets to be listed");
  for (const kind of ["base", "key", "fader", "knob", "dial"]) if (!h.modules[kind].present) throw new Error(`the ${kind} Module is not attached`);
  if (placements.size > 0) throw new Error("a Placement is in force: remove it first, so that it is not lost");
  for (const slot of [SLOT_A, SLOT_B, SLOT_BEFORE]) if (presets[slot]) throw new Error(`Preset ${slot + 1} is in use: this needs Presets 4 to 6 empty`);

  await savePreset(SLOT_BEFORE, "Before acceptance");
  before = look(h);
  say("the look as found is kept in Preset 6");

  await ask({ type: "light", module: "knob", index: NO, colour: "#ff0000", brightness: 10, effect: "static" });
  await ask({ type: "light", module: "knob", index: YES, colour: "#00ff00", brightness: 10, effect: "static" });
  await tell("APPLETS", ["Six things to try.", "Answer on the Knobs:", "right (green) = yes", "left (red) = no", "Right Knob to begin"]);
  await answer();

  // 1. Picture, and its pressed picture
  {
    const [rest, pressed] = [await upload(await tile("P", "#1144cc")), await upload(await tile("DOWN", "#dd5500"))];
    const id = await place("picture", ["key:7"], { picture: rest, pressed });
    await tell("1/6 PICTURE", ["Middle Key: a blue P.", "Hold it: orange DOWN.", "Let go: the P again.", "Right = yes, left = no"]);
    let presses = 0;
    await step("1 Picture", (m) => { if (m.type === "key" && m.index === 7 && m.down) presses++; }, () => ({ middleKeyPresses: presses }));
    await remove(id);
  }

  // 2. Ripple across the 15 Keys
  {
    const id = await place("ripple", ALL_KEYS);
    await tell("2/6 RIPPLE", ["Press any Key:", "a ring spreads out", "across the other Keys.", "Try a corner too.", "Right = yes, left = no"]);
    const pressed = new Set<number>();
    await step("2 Ripple", (m) => { if (m.type === "key" && m.down) pressed.add(m.index); }, () => ({ keysPressed: [...pressed].sort((a, b) => a - b) }));
    await remove(id);
  }

  // 3. Signal on the Base, its check a flag file the top-left Key makes and removes
  mkdirSync(SIGNALS, { recursive: true });
  writeFileSync(join(SIGNALS, CHECK), `#!/bin/sh\n# Written by tools/acceptance-applets.ts, which removes it when it ends.\nexec test -e '${FLAG}'\n`);
  chmodSync(join(SIGNALS, CHECK), 0o755);
  rmSync(FLAG, { force: true });
  {
    const id = await place("signal", ["base"], { check: CHECK, every: 1 });
    await tell("3/6 SIGNAL", ["Press the top-left Key:", "the Base breathes amber", "within a second or two.", "Press it again: it stops.", "Right = yes, left = no"]);
    let lit = 0, cleared = 0, toggles = 0;
    await step("3 Signal", (m) => {
      if (m.type === "key" && m.index === 0 && m.down) { toggles++; if (existsSync(FLAG)) rmSync(FLAG, { force: true }); else writeFileSync(FLAG, ""); }
      if (m.type === "shown" && m.place === "base") { if (m.light) lit++; else cleared++; }
    }, () => ({ topLeftPresses: toggles, baseLitByApplet: lit, baseGivenBack: cleared }));
    await remove(id);
  }

  // 4. Drift on the Key Screen, in four Placements that line up, while Signal holds the middle Key
  writeFileSync(FLAG, "");
  {
    const ids = [await place("signal", ["key:7"], { check: CHECK, every: 1 })];
    for (const keys of [[0, 1, 2, 3, 4], [5, 6], [8, 9], [10, 11, 12, 13, 14]]) ids.push(await place("drift", keys.map((k) => `key:${k}`)));
    await tell("4/6 DRIFT", ["The Keys show one slow", "gradient, lined up from", "Key to Key. The middle", "Key pulses amber instead.", "Right = yes, left = no"]);
    await step("4 Drift beside Signal", () => {}, () => ({ states: ids.map((id) => `${placements.get(id)?.applet} ${placements.get(id)?.state}`) }));
    for (const id of ids) await remove(id);
  }
  rmSync(FLAG, { force: true });

  // 5. Preset dial, through an unplug of the Dial module
  {
    await tell("5/6 PRESET DIAL", ["Next the Dial shows", '"Accept A". Unplug the', "Dial module, count to 3,", "plug it back. The name", "returns? Then answer.", "Right Knob to start"]);
    await answer();
    await savePreset(SLOT_A, "Accept A");
    await loadPreset(SLOT_A);
    const id = await place("preset-dial", ["dial"], {}, true);
    const dial: string[] = [];
    await step("5 Preset dial after a replug", (m) => { if (m.type === "module" && m.module === "dial") dial.push(m.present ? "joined" : "left"); },
      () => ({ dialModule: dial, presetDial: placements.get(id)?.state }));
    await remove(id);
  }

  // 6. Two Presets with different Arrangements, switched with the Dial
  {
    await tell("6/6 PRESETS", ["Turn the Dial to a name,", "press it to load.", "Accept A: Keys drift.", "Accept B: Keys ripple,", "Base breathes amber.", "Switch both ways.", "Right Knob to start"]);
    const drift = await place("drift", ALL_KEYS);
    await savePreset(SLOT_A, "Accept A");
    await remove(drift);
    writeFileSync(FLAG, "");
    await place("ripple", ALL_KEYS);
    await place("signal", ["base"], { check: CHECK, every: 1 });
    await savePreset(SLOT_B, "Accept B");
    await loadPreset(SLOT_A);
    await answer();
    const id = await place("preset-dial", ["dial"], {}, true);
    const loads: string[] = [];
    let turns = 0, dialPresses = 0;
    await step("6 Presets switched with the Dial", (m) => {
      if (m.type === "dial" && "clicks" in m) turns++;
      if (m.type === "dial" && m.down === true) dialPresses++;
      if (m.type === "placement" && !m.removed && m.applet === "drift" && loads[loads.length - 1] !== "A") loads.push("A");
      if (m.type === "placement" && !m.removed && m.applet === "ripple" && loads[loads.length - 1] !== "B") loads.push("B");
    }, () => ({ dialClicks: turns, dialPresses, arrangementsLoaded: loads, presetDial: placements.get(id)?.state }));
  }

  await tell("DONE", ["Thank you.", "Putting your look", "back now."], "#55dd55");
  await new Promise((r) => setTimeout(r, 2500));
}

let failed: string | undefined;
const stop = (why: string) => { failed ??= why; void finish(); };
process.on("SIGINT", () => stop("interrupted"));
process.on("SIGTERM", () => stop("stopped"));

let ending = false;
async function finish(): Promise<void> {
  if (ending) return;
  ending = true;
  await putBack();
  let restored: boolean | string = "nothing was changed";
  if (before !== undefined) {
    try { const now = look(await freshHello()); restored = now === before; if (!restored) say(`the look is not as found:\n was ${before}\n now ${now}`); }
    catch (e) { restored = `could not be read: ${(e as Error).message}`; }
  }
  const summary = { finished: failed === undefined, ...(failed ? { stoppedBecause: failed } : {}), restored, results };
  say(`summary ${JSON.stringify(summary)}`);
  if (LOG) await Bun.write(LOG, JSON.stringify(summary, null, 1) + "\n");
  process.exit(failed === undefined && restored === true && results.every((r) => r.saw) ? 0 : failed === undefined ? 1 : 2);
}

try { await run(); } catch (e) { failed ??= (e as Error).message; say(`stopped: ${failed}`); }
await finish();
