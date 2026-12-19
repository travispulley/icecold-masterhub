#!/usr/bin/env bun
// follow: a Client that reacts. While it runs, the Base's Light follows a Fader and a Knob: the Fader's position sets its
// brightness (1 at the bottom to 100 at the top), and each Click of the Knob steps its hue by 15 degrees, at full colour.
// Ctrl-C puts the Light back as it found it.
//
//   bun follow.ts [--to ws://127.0.0.1:2516/ws] [--fader 0-4] [--knob 0-2] [--module <name>]...   (default Fader 0 and Knob 0)
//
// It means the first Fader module, Knob module and Base, whose Module names are `fader`, `knob` and `base`. --module, once
// for each that is another, names it: `--module fader2 --module base2` follows the second Fader module on the second Base's
// Light. Every Control event says which Module it is from, and this acts only on those of its own two: with two MasterHubs,
// Fader 0 of the other one moves nothing.
//
// It shows a Client holding state across events (the Light it found, the hue it has reached), the `gesture` field, which
// makes each sweep of the Fader or run of Clicks one undo step rather than one per message, and cleaning up on the way out.
//
// Honestly, this job is better done as an Applet. An Applet runs inside the Service with no terminal open, holds only the
// Places it is given (by default here `base`, `fader:0` and `knob:0`), and shows over the hand-set look rather than changing it, so
// nothing needs putting back and a crash leaves nothing behind. The `level` and `mixer` example Applets in ../applets do
// jobs of this shape. This Client is here to show the shape of one that reacts, for when a Client is what you need.
//
// What it changes: the Base's hand-set Light, while it runs; on Ctrl-C (or SIGTERM) it writes back the colour, brightness
// and Effect it found. Killed outright, or cut off from the Service, it cannot put the Light back. Every sweep of the Fader,
// every run of Clicks, and the putting back, is an undo step. Where a Placement shows on the Base, you change the hand-set Light beneath it; it says so.
// Exit codes: 0 put back after Ctrl-C, 1 the Service refused a write, 2 a wrong command line, 3 nothing answers at --to or
// the Service closed the connection.
import { parseArgs } from "node:util";

const HELP = `usage: bun follow.ts [--to <ws url>] [--fader 0-4] [--knob 0-2] [--module <fader, knob or base name>]...`;
type Msg = Record<string, any>;

function fail(code: number, line: string): never {
  console.error(`follow: ${line}`);
  process.exit(code);
}

let args;
try {
  args = parseArgs({ options: { to: { type: "string", default: "ws://127.0.0.1:2516/ws" }, fader: { type: "string", default: "0" }, knob: { type: "string", default: "0" }, module: { type: "string", multiple: true, default: [] }, help: { type: "boolean", short: "h" } } });
} catch (e) {
  fail(2, `${(e as Error).message}\n${HELP}`);
}
if (args.values.help) { console.log(HELP); process.exit(0); }
const { to } = args.values, fader = Number(args.values.fader), knob = Number(args.values.knob);
if (![0, 1, 2, 3, 4].includes(fader) || ![0, 1, 2].includes(knob)) fail(2, HELP);
// The three Modules it means, by Module name: the kind itself (the first of that kind) unless a --module of that kind says another.
const on = { fader: "fader", knob: "knob", base: "base" };
for (const name of args.values.module) {
  const kind = /^(fader|knob|base)\d*$/.exec(name)?.[1] as keyof typeof on | undefined;
  if (!kind) fail(2, `${name} is not the name of a Fader module, a Knob module or a Base\n${HELP}`);
  on[kind] = name;
}

/** The hue of a `#rrggbb` colour, 0 to 360; 0 for a grey. */
function hueOf(colour: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
/** The colour of that hue at full saturation and value, as `#rrggbb`. */
function colourOf(hue: number): string {
  const f = (n: number) => { const k = (n + hue / 60) % 6; return Math.round(255 * (1 - Math.max(0, Math.min(k, 4 - k, 1)))); };
  return "#" + [f(5), f(3), f(1)].map((v) => v.toString(16).padStart(2, "0")).join("");
}

let ws: WebSocket;
try { ws = new WebSocket(to); } catch (e) { fail(2, (e as Error).message); }
let opened = false;
ws.onopen = () => { opened = true; };
ws.onclose = () => fail(3, opened ? "the Service closed the connection" : `nothing answers at ${to}: is the Service running?`);

// The state this Client holds across events: the Light as it found it, the hue it has reached, and the gesture under way.
let found: Msg | undefined, hue = 0;
let gesture = "", lastControl = "", lastAt = 0, gestures = 0;
/** One gesture per sweep: a new one when the other Control moves, or when this one has rested for half a second. */
function gestureFor(control: string): string {
  if (control !== lastControl || performance.now() - lastAt > 500) gesture = `follow-${++gestures}`;
  [lastControl, lastAt] = [control, performance.now()];
  return gesture;
}
/** A Base Light with the Effect `off` shows nothing, so it is lit `static` while this runs. */
const set = (light: Msg, control: string) =>
  ws.send(JSON.stringify({ type: "light", module: on.base, ...light, ...(found!.effect === "off" ? { effect: "static" } : {}), gesture: gestureFor(control) }));

ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  if (m.type === "hello") {
    for (const name of Object.values(on)) if (!(name in m.modules)) fail(1, `there is no Module ${name}`); // `modules` is keyed by Module name
    found = m.modules[on.base].light; // the hand-set Light: what to put back
    hue = hueOf(found!.colour);
    console.log(`following ${on.fader}:${fader} (brightness) and ${on.knob}:${knob} (hue) on the Light of ${on.base}; Ctrl-C puts back ${found!.colour}, brightness ${found!.brightness}, ${found!.effect}`);
    if (m.shown.lights.some((l: Msg) => l.place === on.base)) console.log(`note: a Placement shows on ${on.base}, so this changes the hand-set Light beneath it`);
  } else if (found === undefined) return;
  // A Control event names its Module: the same Fader on another Fader module is not ours.
  else if (m.type === "fader" && m.module === on.fader && m.index === fader) set({ brightness: Math.max(1, m.at) }, "fader");
  else if (m.type === "knob" && m.module === on.knob && m.index === knob && "clicks" in m) set({ colour: colourOf((hue = (hue + 15 * m.clicks + 360) % 360)) }, "knob");
  else if (m.type === "error") { // put the Light back before ending: what was set before the refusal would otherwise stay
    console.error(`follow: the Service refused a write: ${m.message}`);
    void putBack(1);
  }
};

/** Puts the Light back as it was found, waits for the echo of that write, and ends. */
async function putBack(code = 0): Promise<never> {
  if (found === undefined) process.exit(code); // never started: nothing to put back
  const echoed = new Promise<Msg>((resolve) => { ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id === "put-back") resolve(m); }; });
  ws.send(JSON.stringify({ type: "light", module: on.base, ...found, id: "put-back" }));
  const m = await Promise.race([echoed, Bun.sleep(5000).then(() => fail(3, "the Service did not answer the putting back within 5 s"))]);
  if (m.type === "error") fail(1, `the Service refused the putting back: ${m.message}`);
  console.log(`put the Light of ${on.base} back: ${m.colour}, brightness ${m.brightness}, ${m.effect}`);
  ws.onclose = null;
  ws.close();
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void putBack());
