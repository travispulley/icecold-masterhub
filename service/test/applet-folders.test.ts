// The three Applet folders, over the WebSocket and the fake MasterHub: the built-ins, the worked examples (fixtures of their
// own here, not the real examples) and the person's own. Which is listed when two share an id, the `example` flag, an example
// placed and running, the examples copied into the run folder, and watched with watchBuiltin.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, FIXTURE_APPLETS, until, type Harness, type TestClient } from "./harness";

/** The fixture examples: `wave` (its own id), `solid` (a built-in's id) and `replaced` (which the own folder below replaces). */
const FIXTURE_EXAMPLES = join(import.meta.dir, "fixtures/examples");

let h: Harness | undefined, root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "masterhub-folders-")); });
afterEach(async () => {
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined;
    rmSync(root, { recursive: true, force: true });
  }
});

/** An own folder holding `replaced.ts` (an example's id) and `stuck.ts` (a built-in's id). */
function ownFolder(): string {
  const own = join(root, "own");
  mkdirSync(own);
  const applet = (name: string) => `import { defineApplet } from "masterhub";
export default defineApplet({ name: "${name}", description: "Of the person's own.", places: { keys: { min: 1, max: 15 } }, settings: {}, start(ctx) { ctx.log("own ${name}"); } });
`;
  writeFileSync(join(own, "replaced.ts"), applet("Replaced"));
  writeFileSync(join(own, "stuck.ts"), applet("Not stuck"));
  return own;
}

async function place(c: TestClient, applet: string, places: string[]): Promise<any> {
  const id = `p${Math.random()}`;
  c.send({ type: "place", applet, places, id });
  const m = await c.next((x) => x.id === id, 2000);
  if (m.type !== "placement") throw new Error(`refused: ${m.message}`);
  return m;
}
const said = (c: TestClient, placement: string, start: string) => c.next((m) => m.type === "applet-log" && m.placement === placement && m.line.startsWith(start), 3000);

test("the examples are listed after the built-ins and before the person's own: an example never replaces a built-in, and one of the person's own replaces either", async () => {
  const own = ownFolder();
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, examples: FIXTURE_EXAMPLES, own } });
  const { hello } = await h.client();
  const flags = Object.fromEntries(hello.applets.map((a) => [a.applet, [a.builtin, a.example]]));
  expect(flags).toEqual({
    count: [true, false], crash: [true, false], echo: [true, false], flood: [true, false], solid: [true, false],
    stuck: [false, false], // the person's own, in the built-in's place
    wave: [false, true],
    replaced: [false, false], // the person's own, in the example's place
  });
  expect(hello.applets.find((a) => a.applet === "solid")?.name).toBe("Solid");
  expect(hello.applets.find((a) => a.applet === "replaced")?.name).toBe("Replaced");
  expect(hello.applets.find((a) => a.applet === "wave")).toMatchObject({ name: "Wave", builtin: false, example: true });
  const lines = h.logs.filter((l) => l.startsWith("applets: "));
  expect(lines).toContain(`applets: ${join(FIXTURE_EXAMPLES, "solid.ts")} left out: ${join(FIXTURE_APPLETS, "solid.ts")} has the same name`);
  expect(lines).toContain(`applets: ${join(own, "replaced.ts")} replaces the example replaced`);
  expect(lines).toContain(`applets: ${join(own, "stuck.ts")} replaces the built-in stuck`);
  expect(h.logs.filter((l) => l.startsWith("applets listed: "))).toEqual(["applets listed: count, crash, echo, flood, replaced, solid, stuck, wave"]);
});

test("without a person's folder the examples are listed with the built-ins; with no examples folder there are none, and nothing is said", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, examples: FIXTURE_EXAMPLES } });
  expect((await h.client()).hello.applets.filter((a) => a.example).map((a) => a.applet)).toEqual(["replaced", "wave"]);
  await h.stop();
  const missing = join(root, "no-examples");
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, examples: missing } });
  const { hello } = await h.client();
  expect(hello.applets.map((a) => a.applet)).toEqual(["count", "crash", "echo", "flood", "solid", "stuck"]);
  expect(hello.applets.some((a) => a.example)).toBe(false);
  expect(h.logs.filter((l) => l.includes(missing))).toEqual([]);
});

test("an example is placed and runs as any Applet does: it hears its Keys", async () => {
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, examples: FIXTURE_EXAMPLES } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "wave", ["key:2", "key:3"]);
  expect(p).toMatchObject({ applet: "wave", state: "running", error: null });
  expect((await said(c, p.placement, "wave started from ")).line).toBe(`wave started from ${FIXTURE_EXAMPLES}`); // no run folder: from where it lies
  h.hand.key(3, true);
  expect((await said(c, p.placement, "wave down")).line).toBe("wave down 3");
});

test("with a run folder the examples are copied into it at start and load from the copy; an edit to them changes nothing, and the copy goes at stop", async () => {
  const examples = join(root, "examples"), stage = join(root, "run/1");
  cpSync(FIXTURE_EXAMPLES, examples, { recursive: true });
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, examples, stage } });
  await h.joined();
  const c = await h.client();
  expect(readFileSync(join(stage, "examples/wave.ts"), "utf8")).toBe(readFileSync(join(examples, "wave.ts"), "utf8"));
  const p = await place(c, "wave", ["key:4"]);
  expect((await said(c, p.placement, "wave started from ")).line).toBe(`wave started from ${join(stage, "examples")}`);
  writeFileSync(join(examples, "wave.ts"), readFileSync(join(examples, "wave.ts"), "utf8").replace("wave started from", "edited, from"));
  const id = `r${Math.random()}`;
  c.send({ type: "placement", placement: p.placement, restart: true, id });
  await c.next((m) => m.id === id);
  expect((await said(c, p.placement, "wave started from ")).line).toBe(`wave started from ${join(stage, "examples")}`);
  expect(c.inbox.filter((m) => m.type === "applet-log" && m.line.startsWith("edited"))).toEqual([]);
  await h.stop();
  expect(existsSync(stage)).toBe(false);
  expect(existsSync(join(examples, "wave.ts"))).toBe(true);
});

test("with watchBuiltin the examples load from their own folder and are watched: an edit restarts the example's Placements", async () => {
  const examples = join(root, "examples");
  cpSync(FIXTURE_EXAMPLES, examples, { recursive: true });
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, examples, watchBuiltin: true } });
  await h.joined();
  const c = await h.client();
  const p = await place(c, "wave", ["key:4"]);
  await said(c, p.placement, "wave started from ");
  writeFileSync(join(examples, "wave.ts"), readFileSync(join(examples, "wave.ts"), "utf8").replace("wave started from", "wave edited, from"));
  await said(c, p.placement, "restarted: its files changed");
  expect((await said(c, p.placement, "wave edited, from ")).line).toBe(`wave edited, from ${examples}`);
});

test("an example added to a watched examples folder is listed, with its flag", async () => {
  const examples = join(root, "examples");
  mkdirSync(examples);
  h = await boot({ applets: { builtin: FIXTURE_APPLETS, examples, watchBuiltin: true } });
  const c = await h.client();
  cpSync(join(FIXTURE_EXAMPLES, "wave.ts"), join(examples, "wave.ts"));
  const listed = await c.next((m) => m.type === "applets", 3000);
  expect(listed.applets.find((a: any) => a.applet === "wave")).toMatchObject({ builtin: false, example: true });
  await until(() => h!.logs.includes("applets listed: count, crash, echo, flood, solid, stuck, wave"));
});
