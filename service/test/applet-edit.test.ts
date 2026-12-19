// Following edits, over the WebSocket and the fake MasterHub: Travis's own folder (a temporary one here) is watched, and a
// change to an Applet's files restarts its Placements with no Client action. And the run folder: with `stage`, the built-ins
// run from a copy made at start, so an edit to the checkout changes nothing until the next start.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyWindow } from "../src/places";
import { boot, FIXTURE_APPLETS, type Harness, type TestClient } from "./harness";
import { decodeRgb, near, pixel } from "./jpeg-shape";

let h: Harness, root: string, own: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "masterhub-edit-"));
  own = join(root, "applets"); // not there yet: the Service makes it
});
afterEach(async () => {
  await h?.stop();
  expect(h.fake.violations).toEqual([]);
  rmSync(root, { recursive: true, force: true });
});

type RGB = [number, number, number];
const RED: RGB = [255, 0, 0], GREEN: RGB = [0, 255, 0], BLUE: RGB = [0, 0, 255], BLACK: RGB = [0, 0, 0];
const centre = (index: number): [number, number] => { const w = keyWindow(index); return [w.x + Math.floor(w.width / 2), w.y + Math.floor(w.height / 2)]; };
/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;

/** An Applet on one Key: `colour`, and green from a press until the release; logs `started <colour>` and `press <n>`. */
const blink = (colour: string) => `import { defineApplet, draw } from "masterhub";

export default defineApplet({
  name: "Blink",
  places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    const key = ctx.keys[0];
    let presses = 0;
    key.show(draw.solid("${colour}", 72, 72));
    key.on("down", () => {
      ctx.log(\`press \${++presses}\`);
      key.show(draw.solid("#00ff00", 72, 72));
    });
    key.on("up", () => key.show(draw.solid("${colour}", 72, 72)));
    ctx.log("started ${colour}");
  },
});
`;

/** An Applet on one Key showing the colour `_shared.ts` exports. */
const sharing = (name: string) => `import { defineApplet, draw } from "masterhub";
import { colour } from "./_shared.ts";

export default defineApplet({
  name: "${name}",
  places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    ctx.keys[0].show(draw.solid(colour, 72, 72));
    ctx.log(\`started \${colour}\`);
  },
});
`;

const write = (file: string, text: string) => writeFileSync(join(own, file), text);

/** Sends a `place` with an id and returns the writer's echo of it (an error fails the test). */
async function place(c: TestClient, applet: string, places: string[], settings?: object): Promise<any> {
  const id = `w${Math.random()}`;
  c.send({ type: "place", applet, places, ...(settings ? { settings } : {}), id });
  const m = await c.next((m) => (m.type === "placement" || m.type === "error") && m.id === id, 3000);
  if (m.type === "error") throw new Error(`place refused: ${m.message}`);
  return m;
}

const at = async (jpeg: Uint8Array, [x, y]: [number, number]) => pixel(await decodeRgb(jpeg), x, y);

/** Until a picture the fake Key module received, from the `from`th on, shows `rgb` in Key `index`'s window. */
async function keyShows(index: number, rgb: RGB, { from = 0, ms = 2000 } = {}): Promise<void> {
  const end = performance.now() + ms;
  let next = from;
  for (;;) {
    const images = h.fake.images("panel");
    // The newest first: a test waits for what the Key shows now, not for what it showed on the way.
    if (images.length > next) {
      next = images.length;
      if (near(await at(images.at(-1)!, centre(index)), rgb)) return;
    }
    if (performance.now() > end) throw new Error(`Key ${index} does not show ${rgb} within ${ms} ms`);
    await Bun.sleep(5);
  }
}

/** Whether any picture the fake Key module received, from the `from`th on, shows `rgb` in Key `index`'s window. */
async function everShows(index: number, rgb: RGB, from: number): Promise<boolean> {
  for (const j of h.fake.images("panel").slice(from)) if (near(await at(j, centre(index)), rgb)) return true;
  return false;
}

const said = (c: TestClient, placement: string, line: string, ms = 2000) =>
  c.next((m) => m.type === "applet-log" && m.placement === placement && m.line === line, ms);
/** The next `applets` message: the list of Applets as it is now. */
const applets = async (c: TestClient): Promise<string[]> => (await c.next((m) => m.type === "applets", 2000)).applets.map((a: any) => a.applet);

test("the Service makes Travis's folder and writes masterhub.d.ts and tsconfig.json, and an editor's typecheck of an Applet there passes", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  expect(existsSync(join(own, "masterhub.d.ts"))).toBe(true);
  expect(existsSync(join(own, "tsconfig.json"))).toBe(true);
  write("blink.ts", blink("#ff0000"));
  write("_shared.ts", `export const colour = "#ff0000";\n`);
  write("left.ts", sharing("Left"));
  const tsc = Bun.spawn([join(import.meta.dir, "../node_modules/.bin/tsc"), "-p", own], { stdout: "pipe", stderr: "pipe" });
  const said = (await new Response(tsc.stdout).text()) + (await new Response(tsc.stderr).text());
  expect(said).toBe("");
  expect(await tsc.exited).toBe(0);
});

test("a masterhub.d.ts or tsconfig.json already in Travis's folder is left as it is", async () => {
  mkdirSync(own);
  write("masterhub.d.ts", "// mine\n");
  write("tsconfig.json", "{}\n");
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  expect(readFileSync(join(own, "masterhub.d.ts"), "utf8")).toBe("// mine\n");
  expect(readFileSync(join(own, "tsconfig.json"), "utf8")).toBe("{}\n");
});

test("a new Applet file is listed; rewritten, its Placement shows the new colour with no Client action", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  write("blink.ts", blink("#ff0000"));
  expect(await applets(c)).toEqual(["blink", "count", "crash", "echo", "flood", "solid", "stuck"]);
  const p = await place(c, "blink", ["key:3"]);
  await said(c, p.placement, "started #ff0000");
  await keyShows(3, RED);
  for (const colour of ["#00ff00", "#ffff00", "#0000ff"]) write("blink.ts", blink(colour)); // within appletWatchMs: one change
  await said(c, p.placement, "started #0000ff");
  await keyShows(3, BLUE);
  const rest = await c.collect(100);
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === p.placement).map((m) => m.line)).toEqual(["restarted: its files changed"]); // once
  expect(rest.filter((m) => m.type === "applets")).toEqual([]); // its definition is as it was
  expect(h.logs.filter((l) => l.startsWith(`applet ${p.placement} (blink): restarted`))).toEqual([`applet ${p.placement} (blink): restarted: its files changed`]);
});

test("a change to any file in an Applet's own folder restarts its Placements", async () => {
  mkdirSync(join(own, "tile/parts"), { recursive: true });
  write("tile/parts/colour.ts", `export const colour = "#ff0000";\n`);
  write("tile/index.ts", sharing("Tile").replace('"./_shared.ts"', '"./parts/colour.ts"'));
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "tile", ["key:3"]);
  await said(c, p.placement, "started #ff0000");
  write("tile/parts/colour.ts", `export const colour = "#0000ff";\n`);
  await said(c, p.placement, "restarted: its files changed");
  await said(c, p.placement, "started #0000ff");
  await keyShows(3, BLUE);
});

test("a change to _shared.ts restarts every Placement from Travis's folder, and none of the built-ins'", async () => {
  mkdirSync(own);
  write("_shared.ts", `export const colour = "#ff0000";\n`);
  write("left.ts", sharing("Left"));
  write("right.ts", sharing("Right"));
  write("blink.ts", blink("#ff0000"));
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  const [l, r, b, s] = [await place(c, "left", ["key:4"]), await place(c, "right", ["key:5"]), await place(c, "blink", ["key:6"]), await place(c, "solid", ["key:7"])];
  for (const p of [l, r]) await said(c, p.placement, "started #ff0000");
  await said(c, s.placement, "started");
  await keyShows(5, RED);
  write("_shared.ts", `export const colour = "#0000ff";\n`);
  for (const p of [l, r]) await said(c, p.placement, "started #0000ff");
  await said(c, b.placement, "restarted: its files changed"); // it does not import it, but it is from that folder
  await said(c, b.placement, "started #ff0000");
  await keyShows(4, BLUE);
  await keyShows(5, BLUE);
  const rest = await c.collect(100);
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === s.placement)).toEqual([]); // solid ran on
});

test("a deleted Applet file is no longer listed and its Placement is missing; written back, it runs", async () => {
  mkdirSync(own);
  write("blink.ts", blink("#ff0000"));
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "blink", ["key:3"]);
  await keyShows(3, RED);
  rmSync(join(own, "blink.ts"));
  expect(await applets(c)).toEqual(["count", "crash", "echo", "flood", "solid", "stuck"]);
  expect(await c.next((m) => m.type === "placement" && m.placement === p.placement)).toMatchObject({ state: "missing", error: "there is no Applet blink" });
  await keyShows(3, BLACK);
  write("blink.ts", blink("#0000ff"));
  expect(await applets(c)).toContain("blink");
  expect(await c.next((m) => m.type === "placement" && m.placement === p.placement)).toMatchObject({ state: "running", error: null });
  await keyShows(3, BLUE);
});

test("a failed Placement runs again once its file changes", async () => {
  mkdirSync(own);
  write("broken.ts", `import { defineApplet } from "masterhub";
export default defineApplet({ name: "Broken", places: { keys: { min: 1, max: 1 } }, start() { throw new Error("not yet"); } });
`);
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "broken", ["key:3"]);
  expect(await c.next((m) => m.type === "placement" && m.placement === p.placement && m.state === "failed", 3000)).toMatchObject({ error: "not yet" });
  c.inbox.splice(0); // the echoes on its way to failed
  write("broken.ts", blink("#0000ff").replace('"Blink"', '"Broken"'));
  expect(await c.next((m) => m.type === "placement" && m.placement === p.placement)).toMatchObject({ state: "running", error: null });
  await keyShows(3, BLUE);
});

test("Review Focus 3: a Key held down across a rewrite: the pressed picture goes at once, and the next press is counted once", async () => {
  mkdirSync(own);
  write("blink.ts", blink("#ff0000"));
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "blink", ["key:3"]);
  await keyShows(3, RED);
  h.fake.input("key", keysDown(3));
  await said(c, p.placement, "press 1");
  await keyShows(3, GREEN);
  const from = h.fake.images("panel").length;
  write("blink.ts", blink("#0000ff"));
  await said(c, p.placement, "restarted: its files changed");
  await said(c, p.placement, "started #0000ff");
  await keyShows(3, BLUE, { from }); // the Key still held
  expect(await everShows(3, GREEN, from)).toBe(false);
  // The pressed picture went at once: the hand-set look (black) showed before the new Worker's first picture.
  const shown = await Promise.all(h.fake.images("panel").slice(from).map((j) => at(j, centre(3))));
  const firstBlue = shown.findIndex((rgb) => near(rgb, BLUE));
  expect(shown.slice(0, firstBlue).some((rgb) => near(rgb, BLACK))).toBe(true);
  h.fake.input("key", keysDown());
  h.fake.input("key", keysDown(3));
  await said(c, p.placement, "press 1");
  const after = await c.collect(100);
  expect(after.filter((m) => m.type === "applet-log" && m.line.startsWith("press"))).toEqual([]);
});

test("with a run folder, a built-in edited in its own folder changes nothing, even on a restart; the run folder is gone after stop", async () => {
  const builtin = join(root, "builtin"), stage = join(root, "run/1"); // the host makes it, parents and all
  cpSync(FIXTURE_APPLETS, builtin, { recursive: true });
  h = await boot({ applets: { builtin, stage } });
  await h.joined();
  const c = await h.client();
  expect(existsSync(join(stage, "worker.js"))).toBe(true);
  expect(statSync(stage).mode & 0o777).toBe(0o700); // private, as the parent it made
  expect(statSync(join(root, "run")).mode & 0o777).toBe(0o700);
  const p = await place(c, "solid", ["key:7"]);
  await said(c, p.placement, "started");
  await keyShows(7, RED);
  const solid = join(builtin, "solid.ts");
  writeFileSync(solid, readFileSync(solid, "utf8").replace('default: "#ff0000"', 'default: "#0000ff"'));
  await Bun.sleep(50);
  const id = `w${Math.random()}`;
  c.send({ type: "placement", placement: p.placement, restart: true, id });
  expect(await c.next((m) => m.id === id)).toMatchObject({ placement: p.placement, state: "running" });
  const from = h.fake.images("panel").length;
  await said(c, p.placement, "started");
  await keyShows(7, RED, { from });
  expect(await everShows(7, BLUE, from)).toBe(false);
  await h.stop();
  expect(existsSync(stage)).toBe(false);
});

test("a run folder that is already there and not empty is not the host's: it is left as it was, with a line, and every Applet loads from where it lies", async () => {
  const stage = join(root, "mine");
  mkdirSync(join(stage, "applets"), { recursive: true });
  writeFileSync(join(stage, "notes.txt"), "Travis's\n");
  writeFileSync(join(stage, "applets/solid.ts"), "// not an Applet the host put here\n");
  const before = () => ({ notes: readFileSync(join(stage, "notes.txt"), "utf8"), solid: readFileSync(join(stage, "applets/solid.ts"), "utf8"), names: readdirSync(stage).sort() });
  const was = before();
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, stage } });
  await h.joined();
  expect(h.logs.filter((l) => l.includes(stage))).toEqual([`applets: the run folder ${stage} is already there and is not an empty folder: it is left as it is, and every Applet loads from where it lies`]);
  expect(before()).toEqual(was); // no worker.js, no node_modules, its applets/ untouched
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"]);
  await said(c, p.placement, "started");
  await keyShows(7, RED); // the fixtures' own solid, from where it lies
  await h.stop();
  expect(before()).toEqual(was);
});

test("an empty run folder that is a link, or that others can write in, is not the host's: nothing is put in it, with a line, and every Applet loads from where it lies", async () => {
  const real = join(root, "real"), link = join(root, "link"), open = join(root, "open");
  mkdirSync(real);
  symlinkSync(real, link);
  mkdirSync(open);
  chmodSync(open, 0o777);
  for (const [stage, inside, problem] of [[link, real, "is a link"], [open, open, "can be written by others than its owner (mode 777)"]]) {
    h = await boot({ applets: { builtin: FIXTURE_APPLETS, stage } });
    await h.joined();
    expect(h.logs.filter((l) => l.includes(stage))).toEqual([`applets: the run folder ${stage} is already there and ${problem}: it is left as it is, and every Applet loads from where it lies`]);
    expect(readdirSync(inside)).toEqual([]);
    const c = await h.client();
    const p = await place(c, "solid", ["key:7"]);
    await said(c, p.placement, "started"); // the fixtures' own solid, from where it lies
    await keyShows(7, RED);
    await h.stop();
    expect(h.fake.violations).toEqual([]);
    expect(readdirSync(inside)).toEqual([]);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  }
});

test("a run folder that is already there and empty is filled, and emptied again at stop; the folder stays", async () => {
  const stage = join(root, "empty");
  mkdirSync(stage);
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, stage } });
  await h.joined();
  expect(readdirSync(stage).sort()).toEqual(["applets", "node_modules", "worker.js"]);
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"]);
  await said(c, p.placement, "started");
  await h.stop();
  expect(readdirSync(stage)).toEqual([]);
  expect(existsSync(join(import.meta.dir, "../node_modules/sharp"))).toBe(true); // the link went, not what it named
});

test("what an Applet writes into its own folder, under node_modules or a name beginning with a dot, is not an edit: it starts once", async () => {
  mkdirSync(join(own, "diary"), { recursive: true });
  write("diary/index.ts", `import { defineApplet } from "masterhub";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default defineApplet({
  name: "Diary",
  places: { keys: { min: 1, max: 1 } },
  start(ctx) {
    mkdirSync(join(import.meta.dir, "node_modules/cache"), { recursive: true });
    writeFileSync(join(import.meta.dir, "node_modules/cache/day.txt"), String(Date.now()));
    mkdirSync(join(import.meta.dir, ".state"), { recursive: true });
    writeFileSync(join(import.meta.dir, ".state/day.txt"), String(Date.now()));
    writeFileSync(join(import.meta.dir, ".last"), String(Date.now()));
    ctx.log("started");
  },
});
`);
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, own } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "diary", ["key:3"]);
  await said(c, p.placement, "started");
  const rest = await c.collect(300); // 30 times appletWatchMs
  expect(rest.filter((m) => m.type === "applet-log" && m.placement === p.placement)).toEqual([]);
  writeFileSync(join(own, "diary/index.ts"), readFileSync(join(own, "diary/index.ts"), "utf8").replace('"started"', '"started again"'));
  await said(c, p.placement, "restarted: its files changed"); // its own files are still followed
  await said(c, p.placement, "started again");
});

test("with watchBuiltin, a built-in edited in its own folder restarts its Placements, even with a run folder", async () => {
  const builtin = join(root, "builtin"), stage = join(root, "run");
  cpSync(FIXTURE_APPLETS, builtin, { recursive: true });
  h = await boot({ applets: { builtin, stage, watchBuiltin: true } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "solid", ["key:7"]);
  await keyShows(7, RED);
  const solid = join(builtin, "solid.ts");
  writeFileSync(solid, readFileSync(solid, "utf8").replace('default: "#ff0000"', 'default: "#0000ff"'));
  await said(c, p.placement, "restarted: its files changed");
  await keyShows(7, BLUE);
});
