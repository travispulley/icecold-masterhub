// `bun run sim` (src/simulate.ts): its options, and the program itself, started as a child process on a free port, driven
// over its WebSocket as any Client would, and stopped with SIGINT as Ctrl-C does.
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SIM_PORT } from "../src/constants";
import { simOptions } from "../src/simulated/options";
import { until } from "./harness";
import type { Kind } from "../src/messages";

const SIMULATE = join(import.meta.dir, "../src/simulate.ts");

test("the options: the defaults, each option, and what is wrong with a bad one", () => {
  const ALL: Kind[] = ["base", "key", "fader", "knob", "dial"];
  expect(simOptions([])).toEqual({ port: SIM_PORT, hubs: [ALL], firmware: "open" });
  expect(simOptions(["--port", "0", "--state", "s", "--own", "o", "--modules", "dial,key"])).toEqual({ port: 0, state: "s", own: "o", hubs: [["dial", "key"]], firmware: "open" });
  expect(simOptions(["--modules", "none"])).toEqual({ port: SIM_PORT, hubs: [[]], firmware: "open" });
  // Several MasterHubs: so many of the usual one, or each listed, where a kind may come twice on one Base.
  expect(simOptions(["--hubs", "3"])).toEqual({ port: SIM_PORT, hubs: [ALL, ALL, ALL], firmware: "open" });
  expect(simOptions(["--hub", "base,key,fader,fader", "--hub", "base,dial"])).toEqual({ port: SIM_PORT, hubs: [["base", "key", "fader", "fader"], ["base", "dial"]], firmware: "open" });
  expect(simOptions(["--hubs", "0"])).toBe("--hubs must be a number of MasterHubs, 1 to 100");
  expect(simOptions(["--hubs", "101"])).toBe("--hubs must be a number of MasterHubs, 1 to 100");
  expect(simOptions(["--hubs", "two"])).toBe("--hubs must be a number of MasterHubs, 1 to 100");
  expect(simOptions(["--hubs", "2", "--hubs", "3"])).toBe("--hubs is given twice");
  expect(simOptions(["--hub", "base,roller"])).toEqual({ port: SIM_PORT, hubs: [["base", "roller"]], firmware: "open" });
  expect(simOptions(["--hub", "base,wheel"])).toBe("--hub takes base, key, fader, knob, dial, roller, joined by commas: wheel is not one");
  expect(simOptions(["--hub", "base,base,key"])).toBe("--hub names one MasterHub, which has one Base: give --hub again for another");
  // A Base has 27 pads, and a simulated Module is always put on one.
  expect(simOptions(["--hub", ["base", ...Array(27).fill("knob")].join(",")])).toMatchObject({ hubs: [["base", ...Array(27).fill("knob")]] });
  expect(simOptions(["--hub", Array(28).fill("knob").join(",")])).toBe("--hub names one MasterHub, whose Base has 27 pads: 28 Modules are more than it holds");
  expect(simOptions(["--hubs", "2", "--hub", "base,key"])).toBe("--modules, --hubs and --hub each say which MasterHubs there are: give only one of them");
  expect(simOptions(["--modules", "key", "--hubs", "2"])).toBe("--modules, --hubs and --hub each say which MasterHubs there are: give only one of them");
  expect(simOptions(["--help"])).toEqual({ help: true });
  expect(simOptions(["--port", "70000"])).toBe("--port must be a port number, 0 to 65535 (0: any free port)");
  expect(simOptions(["--port", "-1"])).toBe("--port must be a port number, 0 to 65535 (0: any free port)");
  expect(simOptions(["--port"])).toBe("--port needs a value");
  expect(simOptions(["--port", "--own", "x"])).toBe("--port needs a value");
  expect(simOptions(["--colour", "red"])).toBe("--colour is not an option");
  expect(simOptions(["--own", "a", "--own", "b"])).toBe("--own is given twice");
  expect(simOptions(["--modules", "key,roller"])).toEqual({ port: SIM_PORT, hubs: [["key", "roller"]], firmware: "open" });
  expect(simOptions(["--modules", "key,wheel"])).toBe("--modules takes base, key, fader, knob, dial, roller or none, joined by commas: wheel is not one");
  expect(simOptions(["--modules", "key,,dial"])).toBe("--modules takes base, key, fader, knob, dial, roller or none, joined by commas: an empty name is not one");
  expect(simOptions(["--modules", "key,key"])).toBe("--modules names key twice");
  // How many seconds a minute of dark when idle lasts, so it can be tried without waiting.
  expect(simOptions(["--minute", "2"])).toEqual({ port: SIM_PORT, hubs: [ALL], firmware: "open", minuteMs: 2000 });
  expect(simOptions(["--minute", "0.5"])).toEqual({ port: SIM_PORT, hubs: [ALL], firmware: "open", minuteMs: 500 });
  for (const bad of ["0", "-1", "soon", "61"]) expect(simOptions(["--minute", bad])).toBe("--minute must be how many seconds a minute lasts, more than 0 and at most 60");
  // Which firmware the simulated Base, Fader and Knob modules run: the open one unless the vendor's is asked for.
  expect((simOptions([]) as { firmware: string }).firmware).toBe("open");
  expect(simOptions(["--firmware", "vendor"])).toEqual({ port: SIM_PORT, hubs: [ALL], firmware: "vendor" });
  expect(simOptions(["--firmware", "open"])).toEqual({ port: SIM_PORT, hubs: [ALL], firmware: "open" });
  expect(simOptions(["--firmware", "both"])).toBe("--firmware must be open or vendor: which firmware the simulated Base, Fader and Knob modules run");
  expect(simOptions(["--firmware"])).toBe("--firmware needs a value");
});

test("it reads the displays from a folder of its own in its state folder, made with one display that is on; with --minute a minute is that many seconds", async () => {
  const sim = await launch(["--port", "0", "--minute", "0.2"]);
  const drm = join(sim.stateDir, "displays");
  expect(readFileSync(join(drm, "card0-SIM-1", "status"), "utf8")).toBe("connected\n");
  expect(readFileSync(join(drm, "card0-SIM-1", "dpms"), "utf8")).toBe("On\n");
  const { ws, seen } = await clientOf(sim.port);
  expect(seen[0].display).toBe("on");
  expect(seen[0].dark).toBe(false);
  await present(seen, "key");
  ws.send(JSON.stringify({ type: "settings", dark: { when: "display" } }));
  await until(() => seen.some((m) => m.type === "settings"), 2000);
  writeFileSync(join(drm, "card0-SIM-1", "dpms"), "Off\n");
  await until(() => seen.some((m) => m.type === "dark" && m.dark === true), 5000); // read every 2 s
  ws.send(JSON.stringify({ type: "simulate", control: "dial", down: true }));
  await until(() => seen.filter((m) => m.type === "dark").at(-1)?.dark === false, 2000);
  await until(() => seen.filter((m) => m.type === "dark").at(-1)?.dark === true, 3000); // one such minute later: 0.2 s
  ws.close();
  expect(await interrupt(sim)).toBe(0);
  expect(sim.out()).not.toContain("broke a rule");
}, 20_000);

interface Sim { p: ReturnType<typeof Bun.spawn>; out(): string; port: number; stateDir: string }
const running: Sim["p"][] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const p of running.splice(0)) { p.kill("SIGKILL"); await p.exited; }
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** Starts `bun run sim` with these options and resolves once it has said where the Bench is. */
async function launch(args: string[]): Promise<Sim> {
  const p = Bun.spawn([process.execPath, SIMULATE, ...args], { stdout: "pipe", stderr: "pipe" });
  running.push(p);
  let text = "";
  void (async () => { const d = new TextDecoder(); for await (const chunk of p.stdout as ReadableStream<Uint8Array>) text += d.decode(chunk, { stream: true }); })();
  await until(() => /the Bench is at /.test(text), 10_000);
  const m = /^Simulated MasterHubs?(?: \(\d+\))?, no device attached: the Bench is at http:\/\/127\.0\.0\.1:(\d+)\/ \(state in (.+?)(, removed on quit)?\)$/m.exec(text);
  if (!m) throw new Error(`no Bench line in: ${text}`);
  return { p, out: () => text, port: Number(m[1]), stateDir: m[2] };
}

/** A Client of it: every message but `shown`, kept as it comes. */
async function clientOf(port: number): Promise<{ ws: WebSocket; seen: any[] }> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const seen: any[] = [];
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.type !== "shown") seen.push(m); };
  await until(() => seen.some((m) => m.type === "hello"), 5000);
  return { ws, seen };
}

/** Until the Module of that kind is present, by the hello or a `module` message. */
const present = (seen: any[], kind: string) => until(() => {
  const told = seen.filter((m) => m.type === "module" && m.module === kind).at(-1);
  return told ? told.present : seen[0].modules[kind].present;
}, 5000);

/** SIGINT, as Ctrl-C sends: resolves to the exit code. */
async function interrupt(sim: Sim): Promise<number> {
  sim.p.kill("SIGINT");
  const code = await sim.p.exited;
  running.splice(running.indexOf(sim.p), 1);
  return code;
}

test("it serves a simulated MasterHub: its hello says so, a Key is pressed through simulate, and Ctrl-C stops it and removes its state folder", async () => {
  const sim = await launch(["--port", "0"]);
  expect(sim.out()).toContain(", removed on quit)");
  expect(existsSync(join(sim.stateDir, "config"))).toBe(true); // ctx.configDir
  const { ws, seen } = await clientOf(sim.port);
  expect(seen[0].simulated).toBe(true);
  await present(seen, "key");
  ws.send(JSON.stringify({ type: "simulate", control: "key", index: 3, down: true }));
  await until(() => seen.some((m) => m.type === "key"), 2000);
  expect(seen.filter((m) => m.type === "key")).toEqual([{ type: "key", module: "key", index: 3, down: true }]);
  expect((await fetch(`http://127.0.0.1:${sim.port}/`)).status).toBe(200); // the Bench
  ws.close();
  expect(await interrupt(sim)).toBe(0);
  expect(sim.out()).toContain("handed back");
  expect(sim.out()).not.toContain("broke a rule");
  expect(existsSync(sim.stateDir)).toBe(false);
}, 20_000);

test("with --state the folder is made, kept on quit, and a second run restores from it; --modules attaches only those named", async () => {
  const parent = await mkdtemp(join(tmpdir(), "mh-sim-"));
  dirs.push(parent);
  const state = join(parent, "kept");
  const first = await launch(["--port", "0", "--state", state, "--modules", "base"]);
  expect(first.stateDir).toBe(state);
  expect(first.out()).not.toContain("removed on quit");
  const a = await clientOf(first.port);
  await present(a.seen, "base");
  expect(a.seen[0].modules.dial.present).toBe(false);
  a.ws.send(JSON.stringify({ type: "light", module: "base", colour: "#123456", id: "w" }));
  await until(() => a.seen.some((m) => m.type === "light" && m.id === "w"), 2000);
  a.ws.close();
  expect(await interrupt(first)).toBe(0);
  expect(existsSync(join(state, "state.json"))).toBe(true);

  const second = await launch(["--port", "0", "--state", state]);
  expect(second.out()).toContain(`state: ${state}: restored`);
  const b = await clientOf(second.port);
  expect(b.seen[0].modules.base.light.colour).toBe("#123456");
  b.ws.close();
  expect(await interrupt(second)).toBe(0);
  expect(existsSync(join(state, "state.json"))).toBe(true);
}, 30_000);

test("a port in use is said in one line, and nothing is left behind", async () => {
  const taken = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  try {
    const p = Bun.spawn([process.execPath, SIMULATE, "--port", String(taken.port)], { stdout: "pipe", stderr: "pipe" });
    running.push(p);
    expect(await p.exited).toBe(1);
    running.splice(running.indexOf(p), 1);
    const out = await new Response(p.stdout as ReadableStream).text();
    expect(out).toContain(`port ${taken.port} is in use: is a Service or another simulation running there? Choose another with --port.\n`);
    expect(out).not.toContain("the Bench is at");
    const folder = /^state: (\S+): none saved/m.exec(out)?.[1];
    if (folder) expect(existsSync(folder)).toBe(false);
  } finally {
    taken.stop(true);
  }
}, 20_000);

test("a bad option is said with the usage, and nothing starts", async () => {
  const p = Bun.spawn([process.execPath, SIMULATE, "--modules", "wheel"], { stdout: "pipe", stderr: "pipe" });
  running.push(p);
  expect(await p.exited).toBe(2);
  running.splice(running.indexOf(p), 1);
  expect(await new Response(p.stderr as ReadableStream).text()).toBe(
    "--modules takes base, key, fader, knob, dial, roller or none, joined by commas: wheel is not one\nusage: bun run sim [--port 2517] [--state <dir>] [--own <folder>] [--minute <seconds>] [--firmware open|vendor] [--hubs <n> | --hub base,key,fader,knob,dial,roller ... | --modules base,key,fader,knob,dial,roller]\n");
});

test("--state refuses the real Service's own state folder, and one inside it, and writes nothing there", async () => {
  const home = mkdtempSync(join(tmpdir(), "mh-sim-home-"));
  try {
    const real = join(home, "masterhub"); // what a real Service would use under this XDG_STATE_HOME
    mkdirSync(real);
    for (const state of [real, join(real, "inside"), join(home, ".", "masterhub")]) {
      const p = Bun.spawn([process.execPath, SIMULATE, "--port", "0", "--state", state], { stdout: "pipe", stderr: "pipe", env: { ...process.env, XDG_STATE_HOME: home } });
      running.push(p);
      expect(await p.exited).toBe(2);
      running.splice(running.indexOf(p), 1);
      expect(await new Response(p.stderr as ReadableStream).text()).toContain("is the real Service's state folder");
    }
    expect(readdirSync(real)).toEqual([]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

test("bun run sim --hubs 2: two MasterHubs, ten Modules joined and listed; a simulate add plugs in a third, and one more Fader module on the second", async () => {
  const sim = await launch(["--port", "0", "--hubs", "2"]);
  expect(sim.out()).toContain("Simulated MasterHubs (2), no device attached");
  await until(() => sim.out().split("\n").filter((l) => l.startsWith("joined ")).length === 10, 10_000);
  const { ws, seen } = await clientOf(sim.port);
  expect(Object.keys(seen[0].modules)).toEqual(["base", "base2", "key", "key2", "fader", "fader2", "knob", "knob2", "dial", "dial2", "roller"]);
  expect(Object.values(seen[0].modules as Record<string, { hub: string | null }>).map((m) => m.hub)).toEqual(["base", "base2", "base", "base2", "base", "base2", "base", "base2", "base", "base2", null]); // the Roller module nothing is bound to is on no Base
  ws.send(JSON.stringify({ type: "simulate", add: "masterhub" }));
  await until(() => ["base3", "key3", "fader3", "knob3", "dial3"].every((n) => seen.some((m) => m.type === "module" && m.module === n && m.present && m.hub === "base3")), 10_000);
  ws.send(JSON.stringify({ type: "simulate", add: "fader", hub: "base2" }));
  await until(() => seen.some((m) => m.type === "module" && m.module === "fader4" && m.present && m.hub === "base2"), 10_000);
  ws.send(JSON.stringify({ type: "simulate", control: "fader", module: "fader4", index: 2, at: 40 }));
  await until(() => seen.some((m) => m.type === "fader" && m.module === "fader4" && m.index === 2 && m.at === 40), 5000);
  expect(sim.out()).not.toContain("broke a rule of the hardware");
  ws.close();
  sim.p.kill("SIGINT");
  expect(await sim.p.exited).toBe(0);
}, 30_000);
