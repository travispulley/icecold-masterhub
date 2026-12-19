// Applets working together, over the WebSocket and the fake MasterHub: which Placement holds the Key beside each of a
// Placement's own, messages on a named channel, and the Presets as an Applet sees and loads them. The `echo` fixture logs each
// of these; one Applet more, written into a temporary folder outside the repo, sends a message too big for a channel.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, FIXTURE_APPLETS, until, type Harness, type TestClient } from "./harness";

let h: Harness;
const dirs: string[] = [];
// Each harness is stopped and checked once, before its state directory is removed.
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined as unknown as Harness;
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  }
});

// Shout: on a Key down, two messages on channel echo, one exactly 64 KB once serialised and one a byte over.
let own: string;
beforeAll(() => {
  own = mkdtempSync(join(tmpdir(), "masterhub-applets-"));
  writeFileSync(join(own, "shout.ts"), `import { defineApplet } from "masterhub";
export default defineApplet({
  name: "Shout", places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    const echo = ctx.channel("echo");
    ctx.keys[0].on("down", () => {
      echo.send({ pad: "x".repeat(65536 - 10) }); // {"pad":""} is 10 bytes
      echo.send({ pad: "x".repeat(65536 - 9) });
    });
    ctx.log("started");
  },
});
`);
});
afterAll(() => rmSync(own, { recursive: true, force: true }));

/** A new state directory of the test's own, removed after the test. */
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}

/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;

/** A press and release of one Key. */
function press(index: number): void {
  h.fake.input("key", keysDown(index));
  h.fake.input("key", keysDown());
}

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], o: { settings?: object; pinned?: boolean } = {}): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...o, id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

/** Sends a write with an id and returns the writer's echo of it, of type `answer`. */
async function write(c: TestClient, m: object, answer: string): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ ...m, id });
  const r = await c.next((x) => (x.type === answer || x.type === "error") && x.id === id, 3000);
  if (r.type === "error") throw new Error(`refused: ${r.message}`);
  return r;
}

/** The next applet-log line from that Placement beginning `start`. */
const said = async (c: TestClient, placement: string, start: string, ms = 2000): Promise<string> =>
  (await c.next((m) => m.type === "applet-log" && m.placement === placement && m.line.startsWith(start), ms)).line;

/** The next `neighbours` line echo logs, as the object it logged. */
const neighbours = async (c: TestClient, p: { placement: string }) => JSON.parse((await said(c, p.placement, "neighbours ")).slice("neighbours ".length));

/** A Placement as an Applet is told of another: its id and its Applet. */
const other = (p: { placement: string; applet: string }) => ({ placement: p.placement, applet: p.applet });

test("echo on key:6 and key:8 is told of solid placed on key:7 between them, on its right and on its left, and of its removal", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const a = await place(c, "echo", ["key:6"]), b = await place(c, "echo", ["key:8"]);
  expect(await neighbours(c, a)).toEqual({ 6: {} });
  expect(await neighbours(c, b)).toEqual({ 8: {} }); // Key 8 is two along from Key 6
  const s = other(await place(c, "solid", ["key:7"]));
  expect(await neighbours(c, a)).toEqual({ 6: { right: s } });
  expect(await neighbours(c, b)).toEqual({ 8: { left: s } });
  expect((await write(c, { type: "placement", placement: s.placement, remove: true }, "placement")).removed).toBe(true);
  expect(await neighbours(c, a)).toEqual({ 6: {} });
  expect(await neighbours(c, b)).toEqual({ 8: {} });
  const rest = await c.collect(100);
  expect(rest.filter((m) => m.type === "applet-log" && m.line.startsWith("neighbours "))).toEqual([]); // told once of each change
});

test("left, right, up and down are the Keys beside one in its row and column; its own Keys, and the Key past the end of its row, are not neighbours", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const up = other(await place(c, "solid", ["key:1"])), left = other(await place(c, "count", ["key:5"]));
  const right = other(await place(c, "solid", ["key:7"])), down = other(await place(c, "solid", ["key:11"]));
  const e = await place(c, "echo", ["key:6"]);
  expect(await neighbours(c, e)).toEqual({ 6: { left, right, up, down } });
  // Keys 4 and 9 end rows 0 and 1, and Keys 5 and 10 begin the next ones; 4 and 9 lie one above the other.
  const before = other(await place(c, "solid", ["key:3"])), under = other(await place(c, "solid", ["key:14"]));
  await place(c, "count", ["key:10"]);
  const f = await place(c, "echo", ["key:4", "key:9"]);
  expect(await neighbours(c, f)).toEqual({ 4: { left: before }, 9: { down: under } });
});

test("a message on a channel reaches the other Placements listening, stamped by a clock they share, and never its sender", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  // Each on two Keys, so the press (on the first) sends and loads no Preset.
  const a = await place(c, "echo", ["key:6", "key:11"]), b = await place(c, "echo", ["key:8", "key:13"]);
  await said(c, a.placement, "presets ");
  await said(c, b.placement, "presets "); // both listen
  const heard = (p: { placement: string }) => c.inbox.filter((m) => m.type === "applet-log" && m.placement === p.placement && m.line.startsWith("heard"));
  const t6 = performance.now();
  press(6);
  const n = Number((await said(c, b.placement, "heard echo ")).split(" ")[2]);
  await Bun.sleep(150);
  expect(heard(a)).toEqual([]); // a sent it
  const t8 = performance.now();
  press(8);
  const m = Number((await said(c, a.placement, "heard echo ")).split(" ")[2]);
  await Bun.sleep(50);
  expect(heard(b)).toEqual([]); // b sent it
  // Each message is stamped with its sender's clock.now() at its press: they differ by the time between the presses.
  expect(Math.abs(m - n - (t8 - t6))).toBeLessThan(50);
  expect(n).toBeGreaterThan(0);
});

test("a channel message over 64 KB once serialised is dropped with one applet-log line; one of exactly 64 KB is relayed", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  const s = await place(c, "shout", ["key:0"]), e = await place(c, "echo", ["key:8"]);
  await said(c, s.placement, "started");
  await said(c, e.placement, "presets ");
  press(0);
  expect(await said(c, s.placement, "dropped")).toBe("dropped a message on channel echo: 65537 bytes, over 65536 (further messages with this fault are dropped without a word)");
  expect(await said(c, e.placement, "heard ")).toBe("heard shout undefined");
  const rest = await c.collect(100);
  expect(rest.filter((m) => m.type === "applet-log" && /^(heard|dropped)/.test(m.line))).toEqual([]);
});

test("an Applet follows the Presets: a save, a change since, and the load its last Key asks for, which puts the Light back", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const e = await place(c, "echo", ["key:6"]);
  await write(c, { type: "light", module: "base", colour: "#00ff00" }, "light");
  await write(c, { type: "preset", slot: 1, action: "save", name: "Green" }, "preset");
  expect(await said(c, e.placement, "presets 1")).toBe("presets 1 false");
  await write(c, { type: "light", module: "base", colour: "#0000ff" }, "light");
  expect(await said(c, e.placement, "presets 1")).toBe("presets 1 true");
  await until(() => h.fake.lights("base")[0].colour === "#0000ff");
  press(6); // its last Key: load(1)
  expect(await said(c, e.placement, "presets 1")).toBe("presets 1 false");
  expect(await c.next((m) => m.type === "light" && m.module === "base")).toMatchObject({ colour: "#00ff00" });
  await until(() => h.fake.lights("base")[0].colour === "#00ff00");
  const rest = await c.collect(100);
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === e.placement && m.line.includes("preset "))).toEqual([]); // no refusal
});

test("a Pinned Applet runs on across the load it asks for; an unpinned one the Preset does not hold is stopped by its own load, with no error", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  await write(c, { type: "preset", slot: 1, action: "save" }, "preset"); // nothing placed
  const p = await place(c, "echo", ["key:9"], { pinned: true });
  expect(await said(c, p.placement, "presets ")).toBe("presets 1 false");
  const x = await place(c, "echo", ["key:12"]);
  expect(await said(c, p.placement, "presets ")).toBe("presets 1 true"); // x is placed since
  await said(c, x.placement, "presets ");
  press(12); // x's last Key: load(1)
  expect(await c.next((m) => m.type === "placement" && m.placement === x.placement)).toEqual({ type: "placement", placement: x.placement, removed: true });
  expect(await said(c, p.placement, "presets ")).toBe("presets 1 false");
  const y = await place(c, "echo", ["key:13"]);
  expect(await said(c, p.placement, "presets ")).toBe("presets 1 true");
  press(9); // p's own Key: load(1)
  expect(await c.next((m) => m.type === "placement" && m.placement === y.placement)).toEqual({ type: "placement", placement: y.placement, removed: true });
  expect(await said(c, p.placement, "presets ")).toBe("presets 1 false"); // told after its own load: still running
  const rest = await c.collect(100);
  expect(rest.filter((m) => m.type === "placement")).toEqual([]); // p ran on untouched
  // x said nothing once it asked for the load that stopped it: its load never settled, nothing was said of it, and it was not
  // told the Presets the load changed (only its first line, its neighbours at its start, is still unread).
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === x.placement && !/^neighbours /.test(m.line))).toEqual([]);
  expect(h.logs.filter((l) => / crashed|failed|could not/.test(l))).toEqual([]);
});

test("a Placement that a Preset load starts knows from its start that this Preset is the one loaded", async () => {
  h = await boot();
  await h.joined();
  const c = await h.client();
  const e = await place(c, "echo", ["key:6"]);
  await write(c, { type: "preset", slot: 4, action: "save" }, "preset");
  expect(await said(c, e.placement, "presets 4")).toBe("presets 4 false"); // its first run has said all it will
  await write(c, { type: "placement", placement: e.placement, remove: true }, "placement");
  c.inbox.splice(0);
  await write(c, { type: "preset", slot: 4, action: "load" }, "history"); // from a Client
  expect(await said(c, e.placement, "presets ")).toBe("presets 4 false");
  const rest = await c.collect(100);
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === e.placement && m.line.startsWith("presets "))).toEqual([]);
});

test("a load of an empty slot is refused with the Service's sentence, and the slot last loaded is still the current one after a restart", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir });
  await h.joined();
  let c = await h.client();
  const e = await place(c, "echo", ["key:6"], { settings: { slot: 2 } });
  await write(c, { type: "preset", slot: 1, action: "save" }, "preset");
  expect(await said(c, e.placement, "presets 1")).toBe("presets 1 false");
  press(6); // load(2)
  expect(await said(c, e.placement, "preset 3")).toBe("preset 3 is empty");
  await h.stop();
  expect(h.fake.violations).toEqual([]);
  expect(JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8")).loaded).toEqual({ slot: 1, changed: false });
  h = await boot({ stateDir });
  await h.joined();
  c = await h.client();
  expect(c.hello.placements.map((p) => p.placement)).toEqual([e.placement]);
  await write(c, { type: "placement", placement: e.placement, restart: true }, "placement"); // its start logs current()
  expect(await said(c, e.placement, "presets ")).toBe("presets 1 false");
  expect(existsSync(join(stateDir, "state.json.bad"))).toBe(false);
});
