#!/usr/bin/env bun
// arrange: the Arrangement from the command line. Lists the Applets that can be placed and the Placements in force, places
// an Applet on some Places with its settings, and removes, pins or unpins a Placement.
//
//   bun arrange.ts [--to ws://127.0.0.1:2516/ws] list
//   bun arrange.ts [--to ...] place <applet> <place>... [<setting>=<value>...]   e.g. place marquee key:3 key:4 colour=#00ff00
//   bun arrange.ts [--to ...] remove|pin|unpin <placement>
//
// A Place is key:0 to key:14, fader:0 to fader:4, knob:0 to knob:2, dial or base on the first Module of each kind. On any
// other it begins with that Module's name, which `list` prints: key2:3, fader2:0, dial2, base2. A Placement's Keys are all on
// one Key module; its other Places may be on any. A setting's value is read as the Applet's `list` entry says: a number, true
// or false for a toggle, and for a picture `@<file>` to upload that file first (or the name of a file already uploaded). The
// Service checks everything else and says what is wrong.
//
// It reads the Modules, the Applets and the Placements from the `hello` (and waits for an `applets` message when the Service has not yet
// read its Applet folders), sends one `place` or `placement` write with an `id`, and waits for the echo carrying that id.
// What it changes: the Arrangement, as you ask, and it does not put it back. A place or a remove is an undo step, unless the
// Placement is Pinned; a pin or unpin is never one (a Pinned Placement stays through every Preset load and undo), and gives
// the Placement a new id.
// Exit codes: 0 done, 1 the Service refused it (its message is printed), 2 a wrong command line or a file that cannot be
// read, 3 nothing answers at --to or the Service closed the connection.
import { parseArgs } from "node:util";

const HELP = `usage: bun arrange.ts [--to <ws url>] list | place <applet> <place>... [<setting>=<value>...] | remove|pin|unpin <placement>`;
type Msg = Record<string, any>;

function fail(code: number, line: string): never {
  console.error(`arrange: ${line}`);
  process.exit(code);
}

let args;
try {
  args = parseArgs({ allowPositionals: true, options: { to: { type: "string", default: "ws://127.0.0.1:2516/ws" }, help: { type: "boolean", short: "h" } } });
} catch (e) {
  fail(2, `${(e as Error).message}\n${HELP}`);
}
if (args.values.help) { console.log(HELP); process.exit(0); }
const to = args.values.to, [command, ...rest] = args.positionals;
const ok = command === "list" ? rest.length === 0 : command === "place" ? rest.length >= 2 : ["remove", "pin", "unpin"].includes(command!) && rest.length === 1;
if (!ok) fail(2, HELP);

// Every message goes to whichever waits for it; `next` waits for the first that `want` accepts. Given none within `ms`, it
// resolves with `or` when there is one, and otherwise gives up.
const waiting = new Set<(m: Msg) => void>();
function next(want: (m: Msg) => boolean, ms: number, what: string, or?: Msg): Promise<Msg> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiting.delete(w); return or ? resolve(or) : fail(3, `no ${what} from the Service within ${ms / 1000} s`); }, ms);
    const w = (m: Msg) => { if (want(m)) { clearTimeout(timer); waiting.delete(w); resolve(m); } };
    waiting.add(w);
  });
}

let ws: WebSocket;
try { ws = new WebSocket(to); } catch (e) { fail(2, (e as Error).message); }
let opened = false;
ws.onopen = () => { opened = true; };
ws.onclose = () => fail(3, opened ? "the Service closed the connection" : `nothing answers at ${to}: is the Service running?`);
ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); for (const w of [...waiting]) w(m); };

/** Sends a write with an id of its own and resolves with the first answer carrying that id that `done` accepts; an `error` ends the run. */
let ids = 0;
async function ask(write: Msg, done: (m: Msg) => boolean, bytes?: Uint8Array): Promise<Msg> {
  const id = `arrange-${process.pid}-${ids++}`;
  const answer = next((m) => m.id === id && (m.type === "error" || done(m)), 20_000, `answer to ${write.type}`);
  const text = JSON.stringify({ ...write, id });
  ws.send(bytes === undefined ? text : Buffer.concat([Buffer.from(text + "\n"), bytes])); // a file goes as an image does
  const m = await answer;
  return m.type === "error" ? fail(1, `the Service refused it: ${m.message}`) : m;
}

const hello = await next((m) => m.type === "hello", 5000, "hello");
const applets: Msg[] = hello.applets.length > 0 ? hello.applets // empty only until the Service has read its Applet folders
  : (await next((m) => m.type === "applets", 3000, "list of Applets", { applets: [] })).applets;
const state = (p: Msg) => `${p.pinned ? "pinned, " : ""}${p.state}${p.error ? `: ${p.error}` : ""}`;
const describe = (p: Msg) => `${p.applet} (${p.placement}) on ${p.places.join(" ")}, ${state(p)}`;

if (command === "list") {
  console.log(`Modules: ${Object.entries<Msg>(hello.modules).map(([name, m]) => (m.present ? name : `${name} (not attached)`)).join(", ")}`);
  console.log(applets.length === 0 ? "No Applets can be placed." : "Applets that can be placed:");
  for (const a of applets) {
    const places = Object.entries(a.places).map(([k, v]: [string, any]) => (typeof v === "object" ? `${k} ${v.min}-${v.max}${v.shape ? ` ${v.shape}` : ""}` : v === "optional" ? `${k} optional` : v ? k : "")).filter(Boolean);
    const settings = Object.entries(a.settings).map(([k, s]: [string, any]) => `${k} (${s.type}${s.options ? `: ${s.options.join("|")}` : ""}${s.default !== undefined ? `, default ${s.default}` : ""})`);
    console.log(`  ${a.applet}: ${a.name}. ${a.description}\n    places: ${places.join(", ")}${settings.length ? `\n    settings: ${settings.join(", ")}` : ""}`);
  }
  console.log(hello.placements.length === 0 ? "No Placements in force." : "Placements in force:");
  for (const p of hello.placements) console.log(`  ${describe(p)}${Object.keys(p.settings).length ? `, ${JSON.stringify(p.settings)}` : ""}`);
} else if (command === "place") {
  const [applet, ...words] = rest, declared = applets.find((a) => a.applet === applet)?.settings ?? {};
  const settings: Msg = {};
  for (const [key, value] of words.filter((w) => w.includes("=")).map((w) => [w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)])) {
    const type = declared[key]?.type; // unknown: sent as text, and the Service names what is wrong
    if (type === "number") settings[key] = Number(value);
    else if (type === "toggle") settings[key] = value === "true" ? true : value === "false" ? false : value;
    else if (type === "picture" && value.startsWith("@")) {
      const bytes = await Bun.file(value.slice(1)).bytes().catch((e: Error) => fail(2, `cannot read ${value.slice(1)}: ${e.message}`));
      settings[key] = { file: (await ask({ type: "file" }, (m) => m.type === "file", bytes)).file };
    } else settings[key] = type === "picture" ? { file: value } : value;
  }
  const places = words.filter((w) => !w.includes("="));
  console.log(`placed ${describe(await ask({ type: "place", applet, places, settings }, (m) => m.type === "placement" && !m.removed))}`);
} else {
  const placement = rest[0];
  const write = command === "remove" ? { remove: true } : { pinned: command === "pin" };
  // A pin or unpin is answered with `removed` for the old id, then the Placement in full under its new one.
  const m = await ask({ type: "placement", placement, ...write }, (m) => m.type === "placement" && (command === "remove" ? m.removed : !m.removed));
  console.log(command === "remove" ? `removed ${placement}` : `${command}ned ${placement}, now ${describe(m)}`);
}
ws.onclose = null;
ws.close();
process.exit(0);
