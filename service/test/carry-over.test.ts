import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, type Harness } from "./harness";
import { decodeRgb, makeTestJpeg, near, pixel, solidPng } from "./jpeg-shape";
import { carryOver } from "../tools/carry-over";
import { openStore } from "../src/store";

let h: Harness;
const dirs: string[] = [];
const stubs: { stop(force?: boolean): unknown }[] = [];
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined as unknown as Harness;
    for (const s of stubs.splice(0)) await s.stop(true);
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  }
});

const RED: [number, number, number] = [220, 0, 0], BLUE: [number, number, number] = [0, 0, 220];

/** A new state directory of the test's own, removed after the test. */
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}

test("carryOver copies a running Service's state into a state directory", async () => {
  const dir = await tempDir();
  h = await boot();
  const c = await h.client();
  c.send({ type: "light", module: "knob", index: 1, colour: "#ff2200", brightness: 60, effect: "breathing" });
  c.send({ type: "light", module: "base", colour: "#00ff66" });
  c.send({ type: "light", module: "fader", index: 2, effect: "wave" });
  c.send({ type: "screen", module: "dial", brightness: 70 });
  c.send({ type: "screen", module: "key", brightness: 25 });
  c.send({ type: "nudge", module: "key", index: 3, x: -2, y: 5 });
  c.image({ type: "image", module: "key", index: 3 }, await solidPng(72, 72, RED));
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, BLUE));
  await c.next((m) => m.type === "image" && m.module === "dial");
  await c.next((m) => m.type === "image" && m.module === "key");
  const before = (await h.client()).hello;
  expect(before.modules.dial.screen.brightness).toBe(70);

  const lines: string[] = [];
  expect(await carryOver(`http://127.0.0.1:${h.service.port}`, dir, { say: (l) => lines.push(l) })).toEqual({ pictures: 2 });
  expect(existsSync(join(dir, "state.json"))).toBe(true);
  expect(lines.at(-1)).toBe(`verified the saved state in ${dir}`);

  await h.stop();
  expect(h.fake.violations).toEqual([]);
  h = await boot({ stateDir: dir });
  const { modules } = (await h.client()).hello;
  expect(modules.base.light).toEqual(before.modules.base.light);
  expect(modules.fader.faders.map((f) => f.light)).toEqual(before.modules.fader.faders.map((f) => f.light));
  expect(modules.knob.knobs.map((k) => k.light)).toEqual(before.modules.knob.knobs.map((k) => k.light));
  expect(modules.knob.knobs[1].light).toEqual({ colour: "#ff2200", brightness: 60, effect: "breathing" });
  expect(modules.key.screen.brightness).toBe(25);
  expect(modules.dial.screen.brightness).toBe(70);
  expect(modules.key.keys.filter((k) => k.image !== null)).toHaveLength(1);
  expect(modules.key.keys.map((k) => k.nudge)).toEqual(before.modules.key.keys.map((k) => k.nudge)); // each Key's nudge, carried too
  expect(modules.key.keys[3].nudge).toEqual({ x: -2, y: 5 });
  const key3 = await decodeRgb(await (await h.http(modules.key.keys[3].image!)).bytes());
  expect(near(pixel(key3, 36, 36), RED)).toBe(true);
  const dial = await decodeRgb(await (await h.http(modules.dial.screen.image!)).bytes());
  expect(near(pixel(dial, 120, 120), BLUE)).toBe(true);
});

test("carryOver refuses to overwrite a state.json without force", async () => {
  const dir = await tempDir();
  await writeFile(join(dir, "state.json"), "mine\n");
  h = await boot();
  const from = `http://127.0.0.1:${h.service.port}`;
  await expect(carryOver(from, dir)).rejects.toThrow(join(dir, "state.json"));
  expect(await readFile(join(dir, "state.json"), "utf8")).toBe("mine\n");
  expect(h.logs.filter((l) => l.startsWith("client connected"))).toEqual([]); // refused before it connected

  expect(await carryOver(from, dir, { force: true })).toEqual({ pictures: 0 });
  expect(JSON.parse(await readFile(join(dir, "state.json"), "utf8")).version).toBe(2);
});

test("carryOver works from a hello with no presets and no history, as an older Service sends", async () => {
  const dir = await tempDir();
  h = await boot();
  const old: any = structuredClone((await h.client()).hello);
  delete old.presets;
  delete old.history;
  for (const k of old.modules.key.keys) { delete k.nudge; delete k.window; } // nor any nudge: each is carried as 0, 0
  old.modules.key.screen.brightness = 55;
  old.modules.key.keys[3].image = "/image/key/3?r=9";
  old.modules.base.light = { colour: "#123456", brightness: 33, effect: "static" };
  const jpeg = await makeTestJpeg(72, 72, { rgb: RED });
  const received: unknown[] = [];
  const stub = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (pathname === "/ws") return srv.upgrade(req) ? undefined : new Response("no", { status: 400 });
      if (pathname === "/image/key/3") return new Response(jpeg as Uint8Array<ArrayBuffer>, { headers: { "content-type": "image/jpeg" } });
      return new Response("not found", { status: 404 });
    },
    websocket: { open(ws) { ws.send(JSON.stringify(old)); }, message(_ws, m) { received.push(m); } },
  });
  stubs.push(stub);
  await mkdir(join(dir, "images"));
  await writeFile(join(dir, "images", "keep.txt"), "not mine to remove\n"); // carryOver never deletes anything

  expect(await carryOver(`http://127.0.0.1:${stub.port}`, dir)).toEqual({ pictures: 1 });
  expect(received).toEqual([]); // it sent the Service nothing
  expect(await readFile(join(dir, "images", "keep.txt"), "utf8")).toBe("not mine to remove\n");
  const store = await openStore(dir, { saveDelayMs: 0, log: () => {} });
  const s = (await store.load())!;
  expect(s.brightness).toEqual({ key: 55, dial: old.modules.dial.screen.brightness });
  expect(s.lights.base).toEqual([{ colour: "#123456", brightness: 33, effect: "static" }]);
  expect(near(pixel(await decodeRgb(s.keys.key[3]!.jpeg), 36, 36), RED)).toBe(true);
  expect(s.keys.key.filter((k) => k !== null)).toHaveLength(1);
  expect(s.panel.key).toBeNull();
});

test("carryOver gives up when no hello comes, and when a picture is not the Screen's size", async () => {
  const dir = await tempDir();
  h = await boot();
  const old: any = structuredClone((await h.client()).hello);
  old.modules.dial.screen.image = "/image/dial?r=1";
  const silent = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no", { status: 400 })), websocket: { message() {} } });
  const wrong = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch: async (req, srv) => (new URL(req.url).pathname === "/ws" ? (srv.upgrade(req) ? undefined : new Response("no", { status: 400 })) : new Response((await makeTestJpeg(100, 100)) as Uint8Array<ArrayBuffer>)),
    websocket: { open(ws) { ws.send(JSON.stringify(old)); }, message() {} },
  });
  stubs.push(silent, wrong);

  await expect(carryOver(`http://127.0.0.1:${silent.port}`, dir, { helloMs: 100 })).rejects.toThrow(/no hello/);
  await expect(carryOver(`http://127.0.0.1:${wrong.port}`, dir)).rejects.toThrow(/240x240/);
  expect(existsSync(join(dir, "state.json"))).toBe(false);
});

test("carryOver gives up on a picture that does not arrive, and on a hello without the picture fields", async () => {
  const dir = await tempDir();
  h = await boot();
  const old: any = structuredClone((await h.client()).hello);
  old.modules.dial.screen.image = "/image/dial?r=1";
  const slow = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch: async (req, srv) => { if (new URL(req.url).pathname === "/ws") return srv.upgrade(req) ? undefined : new Response("no", { status: 400 }); await Bun.sleep(2000); return new Response("late"); },
    websocket: { open(ws) { ws.send(JSON.stringify(old)); }, message() {} },
  });
  const headless: any = structuredClone(old);
  delete headless.modules.key.screen.panel; // not null, not a string: absent
  const noPanel = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no", { status: 400 })), websocket: { open(ws) { ws.send(JSON.stringify(headless)); }, message() {} } });
  stubs.push(slow, noPanel);

  await expect(carryOver(`http://127.0.0.1:${slow.port}`, dir, { pictureMs: 100 })).rejects.toThrow(/the Dial image.*image\/dial/);
  await expect(carryOver(`http://127.0.0.1:${noPanel.port}`, dir)).rejects.toThrow(/not the shape/);
  expect(existsSync(join(dir, "state.json"))).toBe(false);
});

/** What the CLI does with `dir`, against the Service the harness booted. */
async function runCli(port: number, dir: string): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "../tools/carry-over.ts"), "--from", `http://127.0.0.1:${port}`, "--dir", dir], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

test("carryOver fails, and the CLI exits non-zero without a success line, when the state cannot be saved", async () => {
  const parent = await tempDir();
  await writeFile(join(parent, "plain-file"), "a file, not a directory\n");
  const dir = join(parent, "plain-file", "state"); // a path whose parent is a regular file
  h = await boot();
  const from = `http://127.0.0.1:${h.service.port}`;

  await expect(carryOver(from, dir)).rejects.toThrow(new RegExp(`${dir}.*Nothing was verified`));
  const cli = await runCli(h.service.port, dir);
  expect(cli.code).not.toBe(0);
  expect(cli.out).not.toContain("carried over");
  expect(cli.err).toContain(dir);
});

test("carryOver fails when the state directory is read-only", async () => {
  if (process.getuid?.() === 0) return; // root writes anywhere
  const dir = await tempDir();
  await chmod(dir, 0o500);
  try {
    h = await boot();
    await expect(carryOver(`http://127.0.0.1:${h.service.port}`, dir)).rejects.toThrow(/Nothing was verified/);
    expect(readdirSync(dir)).toEqual([]);

    // With force over an older state.json the read-back succeeds, but it is not what was read from the Service.
    await chmod(dir, 0o700);
    const from = `http://127.0.0.1:${h.service.port}`;
    await carryOver(from, dir);
    const c = await h.client();
    c.send({ type: "light", module: "base", colour: "#0000ff" });
    await c.next((m) => m.type === "light");
    await chmod(dir, 0o500);
    await expect(carryOver(from, dir, { force: true })).rejects.toThrow(/Lights read back differ.*Nothing was verified/);
  } finally {
    await chmod(dir, 0o700);
  }
});
