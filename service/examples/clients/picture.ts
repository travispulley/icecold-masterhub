#!/usr/bin/env bun
// picture: puts a picture file on a Key, across the whole Key Screen (the Whole-panel image), or on the Dial Screen, or
// clears one, and prints the URL of the picture the Service made from it.
//
//   bun picture.ts [--to ws://127.0.0.1:2516/ws] [--module <name>] <where> <file>
//   bun picture.ts [--to ws://127.0.0.1:2516/ws] [--module <name>] <where> --clear
//
// <where> is key:0 to key:14 (row by row from the top left), panel (the Whole-panel image) or dial. <file> is a PNG or JPEG
// of any size: the Service fits it, scaling it to cover and cropping about the centre, so send it as it is. It goes to the
// first Key module or Dial module, whose Module name is its kind; --module names another (--module key2: the second Key
// module the Service saw).
//
// How an image is sent: one binary WebSocket frame holding a JSON header, one newline byte, then the file's bytes. A header
// with no bytes after the newline clears the picture. The echo is an `image` message with the URL of the fitted JPEG, which
// any Client can fetch from the same port (`url` is null once cleared).
//
// What it changes: the hand-set picture you name, and it does not put it back. Each run is one undo step, so the Bench's
// undo puts it back. A Key image lies over the Whole-panel image; clearing it lets the Whole-panel image show there again.
// Where a Placement shows on a Key or the Dial, its picture shows over yours.
// Exit codes: 0 done, 1 the Service refused the picture (its message is printed), 2 a wrong command line or a file that
// cannot be read, 3 nothing answers at --to or the Service closed the connection.
import { parseArgs } from "node:util";

const HELP = `usage: bun picture.ts [--to <ws url>] [--module <name>] <key:N | panel | dial> (<file> | --clear)
  --to      the Service's WebSocket (default ws://127.0.0.1:2516/ws)
  --module  the Module name, when it is not the first of its kind: key2, dial2
  --clear   clear that picture instead of setting one`;

function fail(code: number, line: string): never {
  console.error(`picture: ${line}`);
  process.exit(code);
}

let args;
try {
  args = parseArgs({ allowPositionals: true, options: { to: { type: "string", default: "ws://127.0.0.1:2516/ws" }, module: { type: "string" }, clear: { type: "boolean", default: false }, help: { type: "boolean", short: "h" } } });
} catch (e) {
  fail(2, `${(e as Error).message}\n${HELP}`);
}
if (args.values.help) { console.log(HELP); process.exit(0); }
const { to, clear } = args.values, [where, file] = args.positionals;
if (where === undefined || (file === undefined) !== clear || args.positionals.length > 2) fail(2, `give where, then a file or --clear\n${HELP}`);

// The header names where the picture goes, as the `image` message does: a Module by its name, and on a Key module a Key by
// index or the Whole-panel image. A Module name is its kind, or the kind and a number from 2 up; whether there is such a
// Module is the Service's to say.
const key = /^key:(\d+)$/.exec(where)?.[1];
const kind = key !== undefined || where === "panel" ? "key" : where === "dial" ? "dial" : fail(2, `${where} is not key:0 to key:14, panel or dial`);
const module = args.values.module ?? kind;
if (!new RegExp(`^${kind}\\d*$`).test(module)) fail(2, `${module} is not a ${kind === "key" ? "Key" : "Dial"} module: its names are ${kind}, ${kind}2, ${kind}3 and so on`);
const header = key !== undefined ? { type: "image", module, index: Number(key) } : kind === "key" ? { type: "image", module, panel: true } : { type: "image", module };
const said = key !== undefined ? `${module}:${key}` : kind === "key" ? `${module} panel` : module; // a Key and a Dial by their Place
const id = `picture-${crypto.randomUUID().slice(0, 8)}`; // copied into our copy of the echo, and into an error

let bytes = new Uint8Array(0); // nothing after the newline: clear
if (file !== undefined) {
  try { bytes = await Bun.file(file).bytes(); } catch (e) { fail(2, `cannot read ${file}: ${(e as Error).message}`); }
}
const head = new TextEncoder().encode(JSON.stringify({ ...header, id }) + "\n");
const frame = new Uint8Array(head.length + bytes.length);
frame.set(head);
frame.set(bytes, head.length);

let ws: WebSocket;
try { ws = new WebSocket(to); } catch (e) { fail(2, (e as Error).message); }
let opened = false;
ws.onopen = () => { opened = true; ws.send(frame); }; // the Service takes writes as soon as the connection is open
ws.onclose = () => fail(3, opened ? "the Service closed the connection" : `nothing answers at ${to}: is the Service running?`);
setTimeout(() => fail(3, "no answer from the Service within 20 s"), 20_000); // fitting a very large picture takes a moment
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id !== id) return; // the hello, other Clients' echoes, Control events
  if (m.type === "error") fail(1, `the Service refused it: ${m.message} (${m.code})`);
  // The URL is relative to the Service's own address: http on the same host and port.
  console.log(m.url === null ? `${said}: cleared` : `${said}: ${new URL(m.url, to.replace(/^ws/, "http"))}`);
  ws.onclose = null;
  ws.close();
  process.exit(0);
};
