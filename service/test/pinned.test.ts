// Pinned Placements: kept outside every Snapshot, in pinned.json. A pin or unpin gives the Placement a new id and is no undo
// step; a Preset load, undo and redo leave the Pinned alone, and an older Snapshot that still lists the unpinned copy brings
// it back blocked. The Applets are the fixtures (`solid`, `count`, `flood`).
import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync, type PathLike } from "node:fs";
import * as fsp from "node:fs/promises";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULTS } from "../src/constants";
import { boot, until, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel } from "./jpeg-shape";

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

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0], BLUE: RGB = [0, 0, 255];
const counts = (undo: number, redo: number) => ({ type: "history" as const, undo, redo });
/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;

/** A new state directory of the test's own, removed after the test. */
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mh-"));
  dirs.push(d);
  return d;
}

/** A file in the state directory as parsed, or undefined while there is none. */
function stored(dir: string, file: string): any {
  const path = join(dir, file);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
}

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], o: { settings?: object; pinned?: boolean } = {}): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...o, id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

/** Sends a `placement` change with an id and returns the writer's first answer: its echo, or the error. */
async function change(c: TestClient, placement: string, what: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "placement", placement, ...what, id });
  return c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
}

/** Pins (or with `pinned: false` unpins) and returns the writer's two echoes: `removed` for the old id, then the Placement under its new one. */
async function pin(c: TestClient, placement: string, pinned = true): Promise<[any, any]> {
  const id = `w${Math.random()}`;
  c.send({ type: "placement", placement, pinned, id });
  const first = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (first.type === "error") throw new Error(`refused: ${first.message}`);
  return [first, await c.next((m) => m.type === "placement" && m.id === id)];
}

/** Sends a Preset save and waits for its echo. */
async function save(c: TestClient, slot: number): Promise<void> {
  c.send({ type: "preset", slot, action: "save" });
  await c.next((m) => m.type === "preset" && m.slot === slot);
}

/** A `history` as its counts alone (and its `id`), without the steps it lists; any other message as it is. */
const counted = (m: any) => { if (m.type !== "history") return m; const { at: _at, steps: _steps, ...rest } = m; return rest; };
/** The next n `placement` and `history` messages, in the order they came, each `history` as its counts. */
async function arranging(c: TestClient, n: number): Promise<any[]> {
  const got = [];
  for (let i = 0; i < n; i++) got.push(await c.next((m) => m.type === "placement" || m.type === "history", 3000));
  return got.map(counted);
}

/** Everything that reaches the Client until `ms` pass with nothing new, but `shown` messages and the lines Applets log. */
const quietFor = async (c: TestClient, ms: number) => (await c.collect(ms)).filter((m) => m.type !== "applet-log");

/** A Placement as Clients are told of it. */
const told = (placement: string, applet: string, places: string[], o: { settings?: object; pinned?: boolean; state?: string; error?: string | null } = {}) =>
  ({ type: "placement", placement, applet, places, settings: o.settings ?? {}, pinned: o.pinned ?? false, state: o.state ?? "running", error: o.error ?? null });
/** That Placement blocked by the pin `by` on the Dial. */
const blockedOnDial = (placement: string, by: string, settings: object = {}) =>
  told(placement, "solid", ["dial"], { settings, state: "blocked", error: `dial is held by the pinned solid (${by})` });
/** A `placement` message as `hello` lists it. */
const listed = ({ type: _, ...info }: ReturnType<typeof told>): any => info;

/** Until the newest picture the fake Dial received shows `rgb` at its centre. */
async function dialShows(rgb: RGB, ms = 2000): Promise<void> {
  const end = performance.now() + ms;
  let seen: Uint8Array | undefined;
  for (;;) {
    const last = h.fake.images("dial").at(-1);
    if (last && last !== seen) {
      seen = last;
      if (near(pixel(await decodeRgb(last), 120, 120), rgb)) return;
    }
    if (performance.now() > end) throw new Error(`the Dial does not show ${rgb} within ${ms} ms`);
    await Bun.sleep(5);
  }
}

/** The ids of the Placements a file in the state directory holds. */
const ids = (dir: string, file: string): string[] => stored(dir, file).placements.map((p: { id: string }) => p.id);

/**
 * Watches the Store's renames, by which every file it writes is put in place: `order` lists the files renamed into `dir`, and
 * one rename to each name in `refuse` fails (EIO), once. Restore it before the test ends.
 */
function watchRenames(dir: string, refuse: string[] = []): { order: string[]; restore(): void } {
  const order: string[] = [];
  const real = fsp.rename;
  const spy = spyOn(fsp, "rename").mockImplementation((async (from: PathLike, to: PathLike) => {
    const name = String(to).startsWith(`${dir}/`) ? String(to).slice(dir.length + 1) : undefined;
    if (name !== undefined && refuse.includes(name)) {
      refuse.splice(refuse.indexOf(name), 1);
      throw Object.assign(new Error(`EIO: i/o error, rename '${from}' -> '${to}'`), { code: "EIO" });
    }
    if (name !== undefined) order.push(name);
    return real(from, to);
  }) as typeof fsp.rename);
  return { order, restore: () => spy.mockRestore() };
}

/** Until that Placement has logged that line (the journal's copy, so no Client's inbox is taken from). */
const logged = (placement: string, applet: string, line: string) => until(() => h.logs.includes(`applet ${placement} (${applet}): ${line}`), 3000);

test("a pin gives the Placement a new id: `removed` for the old one and the pinned one under the new, both with the writer's id; it is no undo step", async () => {
  h = await boot(); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const p = await place(a, "solid", ["dial"]);
  expect(await a.next((m) => m.type === "history")).toMatchObject(counts(1, 0));
  await b.next((m) => m.type === "history");
  for (const c of [a, b]) c.inbox.splice(0);
  a.send({ type: "placement", placement: p.placement, pinned: true, id: "pin" });
  const mine = await quietFor(a, 80);
  const q = mine[1]?.placement;
  expect(q).toMatch(/^[0-9a-f]{8}$/);
  expect(q).not.toBe(p.placement);
  const pinned = told(q, "solid", ["dial"], { pinned: true });
  expect(mine).toEqual([{ type: "placement", placement: p.placement, removed: true, id: "pin" }, { ...pinned, id: "pin" }]); // no `history`
  expect(await quietFor(b, 30)).toEqual([{ type: "placement", placement: p.placement, removed: true }, pinned]);
  const { hello } = await h.client();
  expect(hello.history).toMatchObject({ undo: 1, redo: 0 });
  expect(hello.placements).toEqual([listed(pinned)]);
  await logged(q, "solid", "started"); // the pinned one runs in a Worker of its own
  await dialShows(RED);
});

test("an undo step that lists the unpinned copy brings it back blocked: the Dial still shows the pin, which holds the Dial; removing the pin frees it", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["dial"]);
  await change(c, p.placement, { settings: { colour: "#0000ff" } }); // an undo step whose state holds the red copy
  await dialShows(BLUE);
  const [, q] = await pin(c, p.placement);
  await logged(q.placement, "solid", "started");
  await h.quiet();
  const pictures = h.fake.images("dial").length;
  c.inbox.splice(0);

  c.send({ type: "undo", id: "u" });
  expect(await arranging(c, 2)).toEqual([{ ...blockedOnDial(p.placement, q.placement), id: "u" }, { ...counts(1, 1), id: "u" }]); // place, settings; the pin made none
  await h.quiet(80);
  for (const picture of h.fake.images("dial").slice(pictures)) expect(near(pixel(await decodeRgb(picture), 120, 120), BLUE)).toBe(true); // the red copy never shows
  await dialShows(BLUE);
  c.send({ type: "place", applet: "solid", places: ["dial"], id: "w" });
  expect(await c.next((m) => m.type === "error")).toEqual({ type: "error", code: "bad-value", message: `dial is held by solid (${q.placement})`, id: "w" });
  expect((await h.client()).hello.placements).toEqual([listed(told(q.placement, "solid", ["dial"], { pinned: true, settings: { colour: "#0000ff" } })), listed(blockedOnDial(p.placement, q.placement))]);

  // Removing the pin is no undo step either. The copy it frees runs again, echoed without the writer's id: the write did not name it.
  c.send({ type: "placement", placement: q.placement, remove: true, id: "r" });
  expect(await quietFor(c, 80)).toEqual([{ type: "placement", placement: q.placement, removed: true, id: "r" }, told(p.placement, "solid", ["dial"])]);
  await dialShows(RED);
  expect((await h.client()).hello.history).toMatchObject({ undo: 1, redo: 1 });
});

test("a Preset saved before the pin brings the copy back blocked; unpin is refused while it is there, naming it; once it is removed, unpin gives a new id and is no undo step", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["dial"]);
  await save(c, 0);
  const [, q] = await pin(c, p.placement);
  c.inbox.splice(0);
  c.send({ type: "preset", slot: 0, action: "load", id: "l" });
  expect(await arranging(c, 2)).toEqual([{ ...blockedOnDial(p.placement, q.placement), id: "l" }, { ...counts(2, 0), id: "l" }]); // the place, then the load

  const refused = { type: "error", code: "bad-value", id: expect.any(String) };
  expect(await change(c, q.placement, { pinned: false })).toEqual({ ...refused, message: `dial is held by solid (${p.placement})` });
  expect(await change(c, p.placement, { pinned: true })).toEqual({ ...refused, message: `dial is held by solid (${q.placement})` }); // a blocked one cannot be pinned
  await change(c, p.placement, { remove: true });
  expect(await c.next((m) => m.type === "history")).toMatchObject(counts(3, 0));

  c.send({ type: "placement", placement: q.placement, pinned: false, id: "un" });
  const mine = await quietFor(c, 80);
  const r = mine[1]?.placement;
  expect([p.placement, q.placement]).not.toContain(r);
  expect(mine).toEqual([{ type: "placement", placement: q.placement, removed: true, id: "un" }, { ...told(r, "solid", ["dial"]), id: "un" }]); // no `history`
  const { hello } = await h.client();
  expect(hello.history).toMatchObject({ undo: 3, redo: 0 });
  expect(hello.placements).toEqual([listed(told(r, "solid", ["dial"]))]);
});

test("placing, changing and removing a Pinned Placement are no undo steps, and pinned.json has each change before its echo", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  const n = await place(c, "count", ["key:1"]);
  const refused = { type: "error", code: "bad-value", id: expect.any(String) };
  c.send({ type: "place", applet: "solid", places: ["key:2", "key:1"], pinned: true, id: "e" }); // a new pin only goes where nothing is
  expect(await c.next((m) => m.type === "error")).toEqual({ ...refused, message: `key:1 is held by count (${n.placement})`, id: "e" });

  const s = await place(c, "solid", ["key:5"], { pinned: true });
  expect(s).toEqual({ ...told(s.placement, "solid", ["key:5"], { pinned: true }), id: expect.any(String) });
  const pins = () => stored(stateDir, "pinned.json");
  expect(pins()).toEqual({ version: 1, placements: [{ id: s.placement, applet: "solid", places: ["key:5"], settings: {}, pinned: true }] });
  expect(await change(c, s.placement, { settings: { colour: "#0000ff" } })).toMatchObject({ placement: s.placement, settings: { colour: "#0000ff" }, pinned: true });
  expect(pins().placements[0].settings).toEqual({ colour: "#0000ff" });
  expect(await change(c, s.placement, { places: ["key:5", "key:6"] })).toMatchObject({ placement: s.placement, places: ["key:5", "key:6"] });
  expect(pins().placements[0].places).toEqual(["key:5", "key:6"]);
  expect(await change(c, s.placement, { pinned: true })).toEqual({ ...refused, message: `solid (${s.placement}) is already pinned` });
  expect(await change(c, n.placement, { pinned: false })).toEqual({ ...refused, message: `count (${n.placement}) is not pinned` });
  expect(await change(c, s.placement, { remove: true })).toEqual({ type: "placement", placement: s.placement, removed: true, id: expect.any(String) });
  expect(pins()).toEqual({ version: 1, placements: [] });
  expect((await h.client()).hello.history).toMatchObject({ undo: 1, redo: 0 }); // the count's place only
  expect(c.inbox.filter((m) => m.type === "history")).toMatchObject([counts(1, 0)]);
});

test("a pinned count keeps running through an undo, a redo and a Preset load: its count goes on", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const n = await place(c, "count", ["key:1"], { pinned: true });
  const press = () => { h.fake.input("key", keysDown(1)); h.fake.input("key", keysDown()); };
  press();
  await logged(n.placement, "count", "count 1");
  const s = await place(c, "solid", ["key:7"]);
  await save(c, 0); // holds solid
  await change(c, s.placement, { remove: true });
  // Each brings solid back or takes it away, so each starts or stops a Worker beside the pinned one.
  for (const [i, write] of [{ type: "undo" }, { type: "redo" }, { type: "preset", slot: 0, action: "load" }].entries()) {
    const id = `step${i}`;
    c.send({ ...write, id });
    expect(await c.next((m) => m.type === "placement" && m.id === id)).toMatchObject({ placement: s.placement });
    await c.next((m) => m.type === "history" && m.id === id);
    press();
    await logged(n.placement, "count", `count ${i + 2}`);
  }
  expect(h.logs.filter((l) => l.startsWith(`applet ${n.placement} `))).toEqual([1, 2, 3, 4].map((i) => `applet ${n.placement} (count): count ${i}`)); // never stopped
});

test("the pin is back after a restart on the same state directory", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["dial"], { settings: { colour: "#0000ff" } });
  const [, q] = await pin(c, p.placement);
  await until(() => stored(stateDir, "state.json")?.placements.length === 0); // the pin took it out of the saved state
  await h.stop();
  expect(h.fake.violations).toEqual([]);

  h = await boot({ stateDir }); await h.joined();
  const { hello } = await h.client();
  expect(hello.placements).toEqual([listed(told(q.placement, "solid", ["dial"], { settings: { colour: "#0000ff" }, pinned: true }))]);
  await logged(q.placement, "solid", "started");
  await dialShows(BLUE);
});

test("a pin writes pinned.json and then the state, an unpin the state and then pinned.json: the file that gains it first, both before the echo", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir, timings: { saveDelayMs: 60_000 } }); await h.joined(); // only writes made at once reach the disk
  const c = await h.client();
  const p = await place(c, "solid", ["dial"]);
  expect(stored(stateDir, "state.json")).toBeUndefined();
  const renames = watchRenames(stateDir);
  try {
    const [, q] = await pin(c, p.placement);
    expect([renames.order, ids(stateDir, "pinned.json"), ids(stateDir, "state.json")]).toEqual([["pinned.json", "state.json"], [q.placement], []]);
    renames.order.length = 0;
    const [, r] = await pin(c, q.placement, false);
    expect([renames.order, ids(stateDir, "pinned.json"), ids(stateDir, "state.json")]).toEqual([["state.json", "pinned.json"], [], [r.placement]]);
  } finally {
    renames.restore();
  }
});

test("a stop that begins while a pin or an unpin is being written: the next start has the Placement, once", async () => {
  for (const pinning of [true, false]) {
    const stateDir = await tempDir();
    h = await boot({ stateDir }); await h.joined();
    const c = await h.client();
    let target = (await place(c, "solid", ["dial"])).placement;
    if (!pinning) target = (await pin(c, target))[1].placement;
    // The stop begins as pinned.json is put in place: a pin's first write, an unpin's second.
    let stopping: Promise<void> | undefined;
    const real = fsp.rename;
    const spy = spyOn(fsp, "rename").mockImplementation((async (from: PathLike, to: PathLike) => {
      if (String(to) === join(stateDir, "pinned.json") && !stopping) {
        stopping = h.service.stop();
        await Bun.sleep(20);
      }
      return real(from, to);
    }) as typeof fsp.rename);
    try {
      c.send({ type: "placement", placement: target, pinned: pinning });
      await until(() => stopping !== undefined);
      await stopping;
    } finally {
      spy.mockRestore();
    }
    await h.stop();
    expect(h.fake.violations).toEqual([]);

    h = await boot({ stateDir }); await h.joined();
    const { placements } = (await h.client()).hello;
    expect([pinning, placements]).toEqual([pinning, [listed(told(expect.any(String), "solid", ["dial"], { pinned: pinning }))]]); // no blocked copy beside it
    expect(placements[0].placement).not.toBe(target);
    await h.stop();
    expect(h.fake.violations).toEqual([]);
    h = undefined as unknown as Harness;
  }
});

test("a write refused half way: an unpin is refused and its state written back; a pin stands, and its state is saved later", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const p = await place(a, "solid", ["dial"]);
  const [, q] = await pin(a, p.placement);
  await b.next((m) => m.type === "placement" && m.placement === q.placement);
  for (const c of [a, b]) c.inbox.splice(0);

  let renames = watchRenames(stateDir, ["pinned.json"]); // the unpin's second write
  try {
    a.send({ type: "placement", placement: q.placement, pinned: false, id: "un" });
    expect(await quietFor(a, 80)).toEqual([{ type: "error", code: "bad-value", message: expect.stringMatching(/^could not save the Pinned Placements: EIO/), id: "un" }]);
    expect(await quietFor(b, 30)).toEqual([]);
    expect(renames.order).toEqual(["state.json", "state.json"]); // the unpin's state, then the state as it was
  } finally {
    renames.restore();
  }
  expect([ids(stateDir, "pinned.json"), ids(stateDir, "state.json")]).toEqual([[q.placement], []]);
  expect((await h.client()).hello.placements).toEqual([listed(told(q.placement, "solid", ["dial"], { pinned: true }))]);

  const s = await place(a, "solid", ["key:7"]);
  await until(() => ids(stateDir, "state.json").length === 1);
  renames = watchRenames(stateDir, ["state.json"]); // the pin's second write
  let pinned: any;
  try {
    [, pinned] = await pin(a, s.placement);
    expect(renames.order).toEqual(["pinned.json"]);
  } finally {
    renames.restore();
  }
  expect(h.logs.some((l) => /^could not save state: EIO/.test(l))).toBe(true);
  expect([ids(stateDir, "pinned.json"), ids(stateDir, "state.json")]).toEqual([[q.placement, pinned.placement], [s.placement]]); // blocked at worst
  await h.stop(); // the save is tried again at stop
  expect(ids(stateDir, "state.json")).toEqual([]);
});

test("an id a stored Preset holds is never given to a new Placement after a restart", async () => {
  // The Service's ids are drawn from crypto.getRandomValues, 4 bytes at a time: here the next draws are aa aa aa aa, then bb bb bb bb.
  const real = crypto.getRandomValues.bind(crypto);
  const draws: number[] = [];
  const spy = spyOn(crypto, "getRandomValues").mockImplementation(((a: ArrayBufferView) => {
    if (a instanceof Uint8Array && a.length === 4 && draws.length > 0) { a.fill(draws.shift()!); return a; }
    return real(a as Uint8Array);
  }) as typeof crypto.getRandomValues);
  try {
    const stateDir = await tempDir();
    h = await boot({ stateDir }); await h.joined();
    let c = await h.client();
    draws.push(0xaa);
    const p = await place(c, "solid", ["key:7"]);
    expect(p.placement).toBe("aaaaaaaa"); // the draws give the ids
    await save(c, 0);
    await change(c, p.placement, { remove: true });
    await until(() => stored(stateDir, "state.json")?.placements.length === 0); // only the Preset holds it now
    await h.stop();
    expect(h.fake.violations).toEqual([]);

    h = await boot({ stateDir }); await h.joined();
    c = await h.client();
    draws.splice(0, draws.length, 0xaa, 0xbb);
    expect((await place(c, "solid", ["key:8"])).placement).toBe("bbbbbbbb");
  } finally {
    spy.mockRestore();
  }
});

test("a Preset that holds the id of a pin is refused with a sentence, and the undo and redo steps stay as they were", async () => {
  // Written by hand: the Service gives a pin a new id, so it never writes this.
  const stateDir = await tempDir();
  const placement = (places: string[], pinned: boolean) => ({ id: "aaaaaaaa", applet: "solid", places, settings: {}, pinned });
  await writeFile(join(stateDir, "pinned.json"), JSON.stringify({ version: 1, placements: [placement(["key:1"], true)] }));
  const lights = { base: [DEFAULTS.base], fader: Array(5).fill(DEFAULTS.fader), knob: Array(3).fill(DEFAULTS.knob) };
  const snapshot = { version: 1, lights, brightness: { key: 40, dial: 40 }, keys: Array(15).fill(null), panel: null, dial: null, placements: [placement(["key:7"], false)] };
  await mkdir(join(stateDir, "presets"));
  await writeFile(join(stateDir, "presets", "0.json"), JSON.stringify({ name: "Old", savedAt: "2026-12-09T20:14:00Z", snapshot }));
  h = await boot({ stateDir }); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  expect(a.hello.placements).toEqual([listed(told("aaaaaaaa", "solid", ["key:1"], { pinned: true }))]);
  a.send({ type: "light", module: "base", colour: "#ff2200" });
  for (const c of [a, b]) { await c.next((m) => m.type === "history"); c.inbox.splice(0); }

  a.send({ type: "preset", slot: 0, action: "load", id: "l" });
  expect(await quietFor(a, 80)).toEqual([{ type: "error", code: "bad-value", message: "could not load preset 1: unpinned Placement solid (aaaaaaaa) has the id of a pinned Placement", id: "l" }]);
  expect(await quietFor(b, 30)).toEqual([]);
  expect((await h.client()).hello.history).toMatchObject({ undo: 1, redo: 0 });
  a.send({ type: "undo", id: "u" });
  expect(await a.next((m) => m.type === "light")).toMatchObject({ module: "base", colour: DEFAULTS.base.colour, id: "u" });
  expect(await a.next((m) => m.type === "history")).toMatchObject({ ...counts(0, 1), id: "u" });
});

test("a pin or an unpin the disk refuses at its first write is refused with a sentence, and nothing changes", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const [a, b] = [await h.client(), await h.client()];
  const p = await place(a, "solid", ["dial"]);
  for (const c of [a, b]) { await c.next((m) => m.type === "history"); c.inbox.splice(0); }
  await chmod(stateDir, 0o500);
  try {
    a.send({ type: "placement", placement: p.placement, pinned: true, id: "pin" });
    const [error] = await quietFor(a, 80);
    expect(error).toEqual({ type: "error", code: "bad-value", message: expect.stringMatching(/^could not save the Pinned Placements: .*pinned\.json/), id: "pin" });
    expect(h.logs).toContain(error.message);
    expect(await quietFor(b, 30)).toEqual([]);
    expect((await h.client()).hello.placements).toEqual([listed(told(p.placement, "solid", ["dial"]))]);
  } finally {
    await chmod(stateDir, 0o700);
  }
  const [, q] = await pin(a, p.placement); // the disk takes it now
  expect(ids(stateDir, "pinned.json")).toEqual([q.placement]);
  await b.next((m) => m.type === "placement" && m.placement === q.placement);
  for (const c of [a, b]) c.inbox.splice(0);

  // An unpin writes the state first: refused there, nothing changes either.
  await chmod(stateDir, 0o500);
  try {
    a.send({ type: "placement", placement: q.placement, pinned: false, id: "un" });
    expect(await quietFor(a, 80)).toEqual([{ type: "error", code: "bad-value", message: expect.stringMatching(/^could not save state: .*state\.json/), id: "un" }]);
    expect(await quietFor(b, 30)).toEqual([]);
    expect((await h.client()).hello.placements).toEqual([listed(told(q.placement, "solid", ["dial"], { pinned: true }))]);
  } finally {
    await chmod(stateDir, 0o700);
  }
  expect([ids(stateDir, "pinned.json"), ids(stateDir, "state.json")]).toEqual([[q.placement], []]);
});
