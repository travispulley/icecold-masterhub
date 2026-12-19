// How the version 1 fixture beside this file was made: by the Service as it was at commit a830f62, the last before a state
// file was keyed by Module name. It is kept so the fixture can be made again, and is not run by the tests. To run it, unpack
// that commit beside a node_modules and name the folder, whose test harness and built-in Applets it then uses:
//   git archive a830f62 service | tar -x -C <dir>
//   ln -s <this checkout>/service/node_modules <dir>/service/node_modules
//   bun test/fixtures/state-v1/make.ts <out> <dir>/service
// It boots that Service on a fresh state folder over its simulated MasterHub, sets every kind of thing a state file holds
// (Lights, Screen brightness, a Key image, a Whole-panel image, a Dial image, Placements with settings and an uploaded
// picture, a Pinned Placement), saves a Preset, changes more, and stops. Then it starts that Service again on the same
// folder and writes down what it says it holds (`expected.json`: its hello, and the SHA-256 of every picture it serves), so
// a later Service reading the same files can be held to it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [out, old] = process.argv.slice(2);
if (!out || !old) throw new Error("usage: bun make.ts <out folder> <the service folder of commit a830f62>");
// That commit's own harness, which boots that commit's Service: nothing of this checkout's Service runs here.
const { boot } = await import(join(old, "test/harness.ts"));
const { solidPng } = await import(join(old, "test/jpeg-shape.ts"));
mkdirSync(out, { recursive: true });
const applets = { builtin: join(old, "applets") };
const sha = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

let h = await boot({ stateDir: out, applets });
await h.joined();
let c = await h.client();
const echo = (type: string) => c.next((m: any) => m.type === type, 5000);

// A first start on a fresh state folder places Drift on the Keys and the Dial: those go, so the fixture holds only what is set here.
for (const p of c.hello.placements) { c.send({ type: "placement", placement: p.placement, remove: true }); await c.next((m: any) => m.type === "placement" && m.removed, 5000); }

c.send({ type: "light", module: "base", colour: "#102030", brightness: 33, effect: "breathing" }); await echo("light");
c.send({ type: "light", module: "fader", colour: "#00ff88", brightness: 20 }); for (let i = 0; i < 5; i++) await echo("light");
c.send({ type: "light", module: "fader", index: 3, colour: "#ff0000", effect: "strobe" }); await echo("light");
c.send({ type: "light", module: "knob", index: 0, colour: "#abcdef", brightness: 9, effect: "static" }); await echo("light");
c.send({ type: "light", module: "knob", index: 2, effect: "rainbow" }); await echo("light");
c.send({ type: "screen", module: "key", brightness: 61 }); await echo("screen");
c.send({ type: "screen", module: "dial", brightness: 17 }); await echo("screen");
c.image({ type: "image", module: "key", index: 3 }, await solidPng(90, 90, [220, 0, 0])); await echo("image");
c.image({ type: "image", module: "key", index: 14 }, await solidPng(72, 72, [0, 0, 220])); await echo("image");
c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, [10, 90, 10])); await echo("image");
c.image({ type: "image", module: "dial" }, await solidPng(300, 240, [200, 200, 0])); await echo("image");
const { file } = await c.file(await solidPng(72, 72, [255, 0, 255]));

// The Placements of the Preset: Picture on two Keys with the uploaded file, Ripple on a row, Drift on the Dial.
c.send({ type: "place", applet: "picture", places: ["key:0", "key:1"], settings: { picture: { file } } }); await echo("placement");
c.send({ type: "place", applet: "ripple", places: ["key:5", "key:6", "key:7"], settings: {} }); await echo("placement");
c.send({ type: "place", applet: "drift", places: ["dial"], settings: {} }); await echo("placement");
c.send({ type: "preset", slot: 2, action: "save", name: "Before many" }); await echo("preset");

// After the Preset: a Pinned Placement, one more Placement, one removed, and a look that differs from the Preset's.
c.send({ type: "place", applet: "signal", places: ["base"], settings: {}, pinned: true }); await echo("placement");
c.send({ type: "place", applet: "drift", places: ["key:10", "key:11"], settings: {} }); await echo("placement");
c.send({ type: "light", module: "knob", index: 1, colour: "#ffaa00", brightness: 50, effect: "static" }); await echo("light");
c.send({ type: "screen", module: "key", brightness: 62 }); await echo("screen");
c.image({ type: "image", module: "key", index: 14 }, new Uint8Array()); await echo("image");
await h.stop();
if (h.fake.violations.length > 0) throw new Error(h.fake.violations.join("; "));

// What that Service says it holds when it starts on those files.
h = await boot({ stateDir: out, applets });
await h.joined();
c = await h.client();
const urls: string[] = [c.hello.modules.key.screen.panel, c.hello.modules.dial.screen.image, ...c.hello.modules.key.keys.map((k: any) => k.image)].filter((u: string | null): u is string => u !== null);
const pictures: Record<string, string> = {};
for (const url of urls) pictures[url.split("?")[0]] = sha(new Uint8Array(await (await h.http(url)).arrayBuffer()));
const strip = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === "string" && x.startsWith("/image/") ? x.split("?")[0] : x)));
c.send({ type: "preset", slot: 2, action: "load" }); await c.next((m: any) => m.type === "history", 5000);
const preset = (await h.client()).hello;
const presetPictures: Record<string, string> = {};
for (const url of [preset.modules.key.screen.panel, preset.modules.dial.screen.image, ...preset.modules.key.keys.map((k: any) => k.image)].filter((u: string | null): u is string => u !== null)) {
  presetPictures[url.split("?")[0]] = sha(new Uint8Array(await (await h.http(url)).arrayBuffer()));
}
const placements = (list: any[]) => list.map(({ placement, applet, places, settings, pinned }) => ({ placement, applet, places, settings, pinned }));
writeFileSync(join(out, "expected.json"), `${JSON.stringify({
  state: { modules: strip(c.hello.modules), placements: placements(c.hello.placements), presets: c.hello.presets, pictures },
  preset2: { modules: strip(preset.modules), placements: placements(preset.placements), pictures: presetPictures },
}, null, 2)}\n`);
// Stopped without saving the load: the files stay as the first run left them.
process.exit(0);
