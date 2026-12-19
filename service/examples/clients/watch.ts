#!/usr/bin/env bun
// watch: the smallest useful Client. It lists every Module the Service has a name for, with the Base it is on, whether it is
// attached and where each Fader stands (from the `hello` the Service sends as soon as you connect), then prints one line for
// every Control event and every Module joining or leaving, until you press Ctrl-C. It only listens: it sends the Service
// nothing and changes nothing on a MasterHub.
//
//   bun watch.ts [--to ws://127.0.0.1:2516/ws] [--json]
//
// Every line begins with a Module name (`key`, `fader2`) or a Place on one (`key:7`, `fader2:3`, `dial`): the Service drives
// any number of Modules and names each, so an event says which Module it is from. With one MasterHub of one Module of each
// kind, the names are the kinds themselves (`key`, `fader`, `knob`, `dial`, `base`, `roller`).
// --json prints every message the Service sends, as it arrives, one JSON object per line, instead of the lines below; pipe
// it into `jq` to pick what you want (`bun watch.ts --json | jq -c 'select(.type == "fader")'`).
// Exit codes: 0 after Ctrl-C, 2 a wrong command line, 3 nothing answers at --to or the Service closed the connection.
import { parseArgs } from "node:util";

const HELP = `usage: bun watch.ts [--to <ws url>] [--json]
  --to    the Service's WebSocket (default ws://127.0.0.1:2516/ws)
  --json  print every message the Service sends, one JSON object per line`;

let args;
try {
  args = parseArgs({ options: { to: { type: "string", default: "ws://127.0.0.1:2516/ws" }, json: { type: "boolean", default: false }, help: { type: "boolean", short: "h" } } });
} catch (e) {
  console.error(`watch: ${(e as Error).message}\n${HELP}`);
  process.exit(2);
}
if (args.values.help) { console.log(HELP); process.exit(0); }
const { to, json } = args.values;

/** What each kind of Module is called; every entry of `hello.modules` says its `kind`. */
const KINDS: Record<string, string> = { base: "Base", key: "Key module", fader: "Fader module", knob: "Knob module", dial: "Dial module", roller: "Roller module" };
const turn = (clicks: number) => (clicks > 0 ? "Click clockwise" : "Click counter-clockwise");
const press = (down: boolean) => (down ? "down" : "up");

/** Which Modules are attached, by Module name: from the `hello`, then kept up by the `module` messages. */
const present = new Map<string, boolean>();

/**
 * The first block: a line for each Module in `hello.modules`, which is keyed by Module name. Its kind, the Base it is on (`hub`:
 * with several MasterHubs, that is what groups the Modules), whether it is attached, and what of its Controls is not at rest.
 */
function snapshot(hello: any): string[] {
  const wide = Math.max(...Object.keys(hello.modules).map((name) => name.length));
  const down = (list: { down: boolean }[], what: string) => list.flatMap((c, i) => (c.down ? [`${what} ${i} down`] : []));
  return Object.entries<any>(hello.modules).map(([name, m]) => {
    present.set(name, m.present);
    const rest = m.kind === "key" ? down(m.keys, "Key") : m.kind === "knob" ? down(m.knobs, "Knob") : m.kind === "dial" && m.down ? ["Dial down"]
      : m.kind === "fader" ? [`Faders at ${m.faders.map((f: { at: number }) => f.at).join(" ")}`] : [];
    return `${name.padEnd(wide)}  ${[KINDS[m.kind] + (m.hub && m.hub !== name ? ` on ${m.hub}` : ""), m.present ? "attached" : "not attached", ...rest].join(", ")}`;
  });
}

/** One line for a Control event or a Module joining or leaving; undefined for every other message (echoes, `shown`, ...). */
function line(m: any): string | undefined {
  switch (m.type) { // a Control event names its Module, and with its index that is the Control's Place: `key2:7`, `dial`
    case "key": return `${m.module}:${m.index} ${press(m.down)}`;
    case "fader": return `${m.module}:${m.index} at ${m.at}`;
    case "knob": return `${m.module}:${m.index} ${"clicks" in m ? turn(m.clicks) : press(m.down)}`;
    case "dial": return `${m.module} ${"clicks" in m ? turn(m.clicks) : press(m.down)}`;
    case "roller": return `${m.module}:${m.index} Click ${m.clicks > 0 ? "down" : "up"}`; // a roller steps down (+1) or up (-1); it has no press
    case "module": { // also sent when a Module's Base, pad or serial changes: then `present` is as it was, and nothing is said
      const was = present.get(m.module) ?? false; // a name not heard of before: a Module first seen while this runs
      if (m.forgotten) { present.delete(m.module); return `${m.module} forgotten`; }
      present.set(m.module, m.present);
      return was === m.present ? undefined : `${m.module} ${m.present ? "joined" : "left"}`;
    }
  }
}

let ws: WebSocket;
try { ws = new WebSocket(to); } catch (e) { console.error(`watch: ${(e as Error).message}`); process.exit(2); }
let opened = false;
ws.onopen = () => { opened = true; };
ws.onclose = () => {
  console.error(opened ? "watch: the Service closed the connection" : `watch: nothing answers at ${to}: is the Service running?`);
  process.exit(3);
};
ws.onmessage = (e) => {
  if (json) return console.log(String(e.data)); // the Service sends one compact JSON object per text frame
  const m = JSON.parse(String(e.data));
  if (m.type === "hello") console.log([`Service at ${to}, protocol ${m.protocol}`, ...snapshot(m)].join("\n"));
  else { const l = line(m); if (l !== undefined) console.log(l); }
};
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(0));
