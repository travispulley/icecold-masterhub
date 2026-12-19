// The combination src/main.ts starts on the real MasterHub, which no other test runs (main.ts itself is never run): the real built-ins, a run
// folder made as main.ts makes it, Travis's own Applets folder and the configuration folder, all from serviceFolders, over a
// state folder as the Service before Applets left it (an old-format state.json naming a Key picture, and a Preset). On the
// fake MasterHub. The first start of this version must change nothing in that folder.
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareRunFolders, serviceFolders } from "../src/store";
import { boot, type Harness } from "./harness";
import { solidPng } from "./jpeg-shape";

/** state.json as the Service wrote it before Applets. */
const BEFORE_APPLETS = join(import.meta.dir, "fixtures/state-before-applets.json");

let h: Harness | undefined;
let root: string | undefined;
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined;
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  }
});

/** Every file and folder under `dir`, by path: a folder as `path/`, a file as `path size mtime`. */
function listing(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n), s = statSync(p);
      if (s.isDirectory()) { out.push(`${rel}${n}/`); walk(p, `${rel}${n}/`); } else out.push(`${rel}${n} ${s.size} ${s.mtimeMs}`);
    }
  };
  walk(dir, "");
  return out;
}

test("the start main.ts makes, over a state folder from before Applets: nothing in it changes, the five built-ins are listed, nothing is placed, and the run folder is gone after the stop", async () => {
  root = mkdtempSync(join(tmpdir(), "masterhub-production-"));
  const env = { HOME: root, XDG_STATE_HOME: join(root, "state"), XDG_CONFIG_HOME: join(root, "config"), XDG_RUNTIME_DIR: join(root, "runtime") };
  mkdirSync(env.XDG_RUNTIME_DIR, { mode: 0o700 });
  const folders = serviceFolders(env, process.pid), stateDir = folders.stateDir;

  // The state folder as the Service before Applets left it: state.json naming a picture in images/, and a Preset of it.
  const text = readFileSync(BEFORE_APPLETS, "utf8"), state = JSON.parse(text);
  const pictures = state.keys.filter((k: string | null) => k !== null);
  expect(pictures).toHaveLength(1);
  mkdirSync(join(stateDir, "images"), { recursive: true });
  mkdirSync(join(stateDir, "presets"));
  writeFileSync(join(stateDir, "images", pictures[0]), await solidPng(72, 72, [220, 0, 0]));
  writeFileSync(join(stateDir, "state.json"), text);
  writeFileSync(join(stateDir, "presets", "0.json"), `${JSON.stringify({ name: "Work", savedAt: "2026-12-01T10:00:00.000Z", snapshot: state }, null, 2)}\n`);
  const before = listing(stateDir);

  // As main.ts starts it: the run folders prepared, then no built-in folder named (the Service's own), Travis's folder, the
  // run folder, and the configuration folder.
  const logs: string[] = [];
  expect(await prepareRunFolders(folders.runs, process.pid, (l) => logs.push(l))).toBe(true);
  h = await boot({ stateDir, applets: { own: folders.applets, stage: folders.stage }, configDir: folders.configDir });
  await h.joined();
  const c = await h.client();
  await h.quiet();

  // Nothing written, removed or moved by the start and the joins, but the one new file: the Module names, each bound to the
  // serial of the Module first seen under it.
  const butNames = () => listing(stateDir).filter((l) => !l.startsWith("modules.json "));
  expect(butNames()).toEqual(before);
  expect(Object.keys(JSON.parse(readFileSync(join(stateDir, "modules.json"), "utf8")).modules)).toEqual(["base", "key", "fader", "knob", "dial"]);
  expect(h.logs).toContain(`state: ${stateDir}: restored, 1 picture, 0 Placements`);
  expect(c.hello.applets.map((a) => a.applet)).toEqual(["drift", "picture", "preset-dial", "ripple", "signal"]);
  expect(c.hello.placements).toEqual([]);
  expect(c.hello.presets[0]).toMatchObject({ name: "Work" });
  expect(readdirSync(folders.stage).sort()).toEqual(["applets", "node_modules", "worker.js"]); // every Applet loads from here
  expect(readdirSync(folders.applets).sort()).toEqual(["masterhub.d.ts", "tsconfig.json"]); // made for an editor
  expect([...logs, ...h.logs].filter((l) => l.startsWith("applets: ") || l.includes("crashed") || l.includes("could not"))).toEqual([]);

  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = undefined;
  expect(existsSync(folders.stage)).toBe(false);
  expect(butNames()).toEqual(before); // nor by the stop
});
