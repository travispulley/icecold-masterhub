// The example Clients in examples/clients, each run as a child process against a Service over the fake MasterHub, with
// --to, as you would run them. What they changed is read from the fake Modules; what they said, from their output.
// Each is run on one MasterHub, and again on two, where it must act on the Module it was told and on no other.
// light.py runs only where `uv` is on the PATH, and its first run fetches its library, so it needs the network once.
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { keyWindow } from "../src/places";
import type { Kind } from "../src/messages";
import { boot, until, type Harness } from "./harness";

const CLIENTS = join(import.meta.dir, "../examples/clients");
const UV = Bun.which("uv");

interface Child { proc: Bun.Subprocess<"ignore", "pipe", "pipe">; out: string; err: string; exited: Promise<number> }

let h: Harness | undefined;
const children: Child[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const c of children.splice(0)) c.proc.kill();
  try {
    if (h) { await h.stop(); expect(h.fake.violations).toEqual([]); }
  } finally {
    h = undefined;
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  }
});

/** Starts an example as you would: `bun <file>`, or `uv run <file>` for Python. Its output is gathered as it comes; `exited` resolves once all of it is in. */
function start(file: string, ...args: string[]): Child {
  const cmd = file.endsWith(".py") ? [UV!, "run", "--quiet", join(CLIENTS, file)] : [process.execPath, join(CLIENTS, file)];
  const proc = Bun.spawn([...cmd, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const c: Child = { proc, out: "", err: "", exited: proc.exited };
  const gather = async (stream: ReadableStream<Uint8Array>, into: "out" | "err") => {
    const text = new TextDecoder();
    for await (const chunk of stream) c[into] += text.decode(chunk, { stream: true });
  };
  c.exited = Promise.all([gather(proc.stdout, "out"), gather(proc.stderr, "err")]).then(() => proc.exited);
  children.push(c);
  return c;
}

/** Runs an example to its end. */
async function run(file: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const c = start(file, ...args);
  const code = await c.exited;
  return { code, out: c.out, err: c.err };
}

const to = () => `ws://127.0.0.1:${h!.service.port}/ws`;
/** A Key module report with these Keys down and the rest up. */
const keysDown = (...down: number[]) => `01 34 11 00 02 0f ${Array.from({ length: 15 }, (_, i) => (down.includes(i) ? "01" : "00")).join(" ")}`;
/** A Fader module report with the five Faders at these positions. */
const fadersAt = (...at: number[]) => `01 2a 07 00 02 05 ${at.map((v) => v.toString(16).padStart(2, "0")).join(" ")}`;
/** A Knob module report of one Click clockwise on that Knob. */
const knobClick = (index: number) => `01 2a 05 00 00 03 ${[0, 1, 2].map((i) => (i === index ? "01" : "ff")).join(" ")}`;
const base = (which = "base") => h!.fake.lights(which)[0];
/** Two MasterHubs, each with a Module of each kind: the second one's Modules are `base2`, `key2` and so on, with these serials. */
const ONE: Kind[] = ["base", "key", "fader", "knob", "dial"];
const TWO = { fake: { hubs: [ONE, ONE] } };
const SECOND = (kind: Kind) => `FAKE-${kind}-2`;

type RGB = [number, number, number];
/** The colour at the centre of a Key's window in the newest picture the fake Key module received. */
async function keyColour(index: number, which = "panel"): Promise<RGB | undefined> {
  const last = h!.fake.images(which).at(-1);
  if (last === undefined) return undefined;
  const { data, info } = await sharp(last).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = keyWindow(index), o = ((w.y + Math.floor(w.height / 2)) * info.width + w.x + Math.floor(w.width / 2)) * 3;
  return [data[o], data[o + 1], data[o + 2]];
}
const near = (a: RGB | undefined, b: RGB) => a !== undefined && a.every((v, i) => Math.abs(v - b[i]) <= 48);
/** Until the newest Key Screen picture (of the first Key module, or the one of that serial) shows that colour in that Key's window. */
async function keyShows(index: number, rgb: RGB, which = "panel"): Promise<void> {
  const end = performance.now() + 3000;
  while (!near(await keyColour(index, which), rgb)) {
    if (performance.now() > end) throw new Error(`Key ${index} never showed ${rgb}; it shows ${await keyColour(index, which)}`);
    await Bun.sleep(5);
  }
}

test("watch.ts lists the Modules and where the Faders stand, then a line per Control event and Module leaving, each by its Place or Module name", async () => {
  h = await boot({ fake: { faderPositions: [3, 50, 100, 0, 7] } });
  await h.joined();
  const w = start("watch.ts", "--to", to());
  await until(() => w.out.includes("Dial module"), 5000);
  expect(w.out.split("\n").slice(0, 7)).toEqual([
    `Service at ${to()}, protocol 1`,
    "base    Base, attached",
    "key     Key module on base, attached",
    "fader   Fader module on base, attached, Faders at 3 50 100 0 7",
    "knob    Knob module on base, attached",
    "dial    Dial module on base, attached",
    "roller  Roller module, not attached", // the kind name nothing is bound to
  ]);
  h.fake.input("key", keysDown(7));
  h.fake.input("fader", fadersAt(3, 63, 100, 0, 7));
  h.fake.input("knob", knobClick(1));
  h.fake.unplug("dial");
  await until(() => w.out.includes("dial left"), 3000);
  expect(w.out.split("\n").slice(7, 11)).toEqual(["key:7 down", "fader:1 at 63", "knob:1 Click clockwise", "dial left"]);
  w.proc.kill("SIGINT");
  expect(await w.exited).toBe(0);
  expect(w.err).toBe("");
});

test("watch.ts says a roller's step: its Place, and down for +1 or up for -1", async () => {
  h = await boot({ fake: { modules: [...ONE, "roller"] } });
  await h.joined(6);
  const w = start("watch.ts", "--to", to());
  await until(() => w.out.includes("roller  Roller module on base, attached"), 5000);
  h.fake.input("roller", "01 2a 04 00 01 02 01 ff"); // index 0, +1
  h.fake.input("roller", "01 2a 04 00 01 02 ff 00"); // index 1, -1
  await until(() => w.out.includes("roller:1 Click up"), 3000);
  expect(w.out).toContain("roller:0 Click down\nroller:1 Click up\n");
  w.proc.kill("SIGINT");
  expect(await w.exited).toBe(0);
  expect(w.err).toBe("");
});

test("watch.ts on two MasterHubs lists every Module with the Base it is on, names the Module of each event, and says a Module first seen while it runs", async () => {
  h = await boot({ fake: { hubs: [ONE, ["base", "key", "dial"]] } });
  await h.joined(8);
  const w = start("watch.ts", "--to", to());
  await until(() => w.out.includes("dial2"), 5000);
  expect(w.out.split("\n").slice(1, 10)).toEqual([
    "base    Base, attached",
    "base2   Base, attached",
    "key     Key module on base, attached",
    "key2    Key module on base2, attached",
    "fader   Fader module on base, attached, Faders at 0 0 0 0 0",
    "knob    Knob module on base, attached",
    "dial    Dial module on base, attached",
    "dial2   Dial module on base2, attached",
    "roller  Roller module, not attached",
  ]);
  h.fake.input(SECOND("key"), keysDown(7));
  h.fake.input("key", keysDown(2));
  h.fake.add("fader", 1); // a second Fader module, never seen, on the second MasterHub
  await until(() => w.out.includes("fader2 joined"), 3000);
  h.fake.input(SECOND("fader"), fadersAt(0, 0, 0, 41, 0));
  h.fake.unplug(SECOND("dial"));
  await until(() => w.out.includes("dial2 left"), 3000);
  expect(w.out.split("\n").slice(10, 15)).toEqual(["key2:7 down", "key:2 down", "fader2 joined", "fader2:3 at 41", "dial2 left"]);
  w.proc.kill("SIGINT");
  expect(await w.exited).toBe(0);
  expect(w.err).toBe("");
});

test("watch.ts --json prints the hello and then each message as the Service sent it, one per line", async () => {
  h = await boot();
  await h.joined();
  const w = start("watch.ts", "--to", to(), "--json");
  await until(() => w.out.includes("\n"), 5000);
  expect(JSON.parse(w.out.split("\n")[0]).type).toBe("hello");
  h.fake.input("key", keysDown(2));
  await until(() => w.out.includes(`{"type":"key","module":"key","index":2,"down":true}\n`), 3000);
});

test.skipIf(!UV)("light.py sets a Light and prints the echo; a whole Module gets one line per Light; a bad value prints the Service's error and exits 1", async () => {
  h = await boot();
  await h.joined();
  const set = await run("light.py", "--to", to(), "knob:1", "--colour", "#FF2200", "--effect", "breathing");
  expect(set).toEqual({ code: 0, out: "knob:1: #ff2200, brightness 4, breathing\n", err: "" });
  await until(() => h!.fake.lights("knob")[1].colour === "#ff2200" && h!.fake.lights("knob")[1].effect === "breathing");

  const all = await run("light.py", "--to", to(), "fader", "--brightness", "20");
  expect(all.code).toBe(0);
  expect(all.out.trim().split("\n")).toEqual([0, 1, 2, 3, 4].map((i) => `fader:${i}: #ffffff, brightness 20, static`));

  const bad = await run("light.py", "--to", to(), "base", "--brightness", "150");
  expect(bad).toEqual({ code: 1, out: "", err: "light: the Service refused it: brightness must be an integer 1 to 100 (bad-value)\n" });
  expect(base().brightness).toBe(10);
}, 60_000); // the first run of uv may fetch the library

test.skipIf(!UV)("light.py --module sets a Light on that Module and on no other; a Module of another kind is a wrong command line, and one the Service has no name for is its refusal", async () => {
  h = await boot(TWO);
  await h.joined(10);
  const set = await run("light.py", "--to", to(), "fader:1", "--module", "fader2", "--colour", "#00ff00");
  expect(set).toEqual({ code: 0, out: "fader2:1: #00ff00, brightness 10, static\n", err: "" });
  await until(() => h!.fake.lights(SECOND("fader"))[1].colour === "#00ff00");
  expect(h.fake.lights("fader").map((l) => l.colour)).toEqual(Array(5).fill("#ffffff"));

  const asIs = await run("light.py", "--to", to(), "base", "--module", "base2");
  expect(asIs).toEqual({ code: 0, out: "base2: #ffffff, brightness 10, static\n", err: "" });

  const wrongKind = await run("light.py", "--to", to(), "knob:1", "--module", "fader2", "--colour", "#00ff00");
  expect(wrongKind.code).toBe(2);
  expect(wrongKind.err).toContain("fader2 is not a Knob module");
  for (const args of [["--colour", "#00ff00"], []]) { // a write, which the Service refuses, and a read, which finds no such Module in the hello
    const none = await run("light.py", "--to", to(), "fader:0", "--module", "fader9", ...args);
    expect({ code: none.code, out: none.out }).toEqual({ code: 1, out: "" });
    expect(none.err).toContain("there is no Module fader9");
  }
}, 60_000);

test("picture.ts puts a picture on a Key, prints its URL, and clears it; a file that is not a picture gets the Service's error", async () => {
  h = await boot();
  await h.joined();
  const dir = await mkdtemp(join(tmpdir(), "mh-clients-"));
  dirs.push(dir);
  const png = join(dir, "red.png"), text = join(dir, "not.png");
  await writeFile(png, await sharp({ create: { width: 100, height: 50, channels: 3, background: "#ff0000" } }).png().toBuffer());
  await writeFile(text, "not a picture");

  const set = await run("picture.ts", "--to", to(), "key:7", png);
  expect(set.code).toBe(0);
  expect(set.out).toMatch(new RegExp(`^key:7: http://127\\.0\\.0\\.1:${h.service.port}/image/key/7\\?r=\\d+\\n$`));
  await keyShows(7, [255, 0, 0]);

  const clear = await run("picture.ts", "--to", to(), "key:7", "--clear");
  expect(clear).toEqual({ code: 0, out: "key:7: cleared\n", err: "" });
  await keyShows(7, [0, 0, 0]);

  const bad = await run("picture.ts", "--to", to(), "dial", text);
  expect(bad).toEqual({ code: 1, out: "", err: "picture: the Service refused it: not a PNG or JPEG (bad-image)\n" });
}, 20_000);

test("picture.ts --module puts the picture on that Key module or Dial module and on no other", async () => {
  h = await boot(TWO);
  await h.joined(10);
  const dir = await mkdtemp(join(tmpdir(), "mh-clients-"));
  dirs.push(dir);
  const png = join(dir, "red.png");
  await writeFile(png, await sharp({ create: { width: 100, height: 50, channels: 3, background: "#ff0000" } }).png().toBuffer());

  const set = await run("picture.ts", "--to", to(), "key:7", png, "--module", "key2");
  expect(set.code).toBe(0);
  expect(set.out).toMatch(new RegExp(`^key2:7: http://127\\.0\\.0\\.1:${h.service.port}/image/key2/7\\?r=\\d+\\n$`));
  await keyShows(7, [255, 0, 0], SECOND("key"));
  expect(near(await keyColour(7), [255, 0, 0])).toBe(false); // the first Key module shows nothing of it

  const panel = await run("picture.ts", "--to", to(), "panel", png, "--module", "key2");
  expect(panel.out).toMatch(new RegExp(`^key2 panel: http://127\\.0\\.0\\.1:${h.service.port}/image/key2/panel\\?r=\\d+\\n$`));
  const dial = await run("picture.ts", "--to", to(), "dial", png, "--module", "dial2");
  expect(dial.out).toMatch(new RegExp(`^dial2: http://127\\.0\\.0\\.1:${h.service.port}/image/dial2\\?r=\\d+\\n$`));
  await until(() => h!.fake.images(SECOND("dial")).length > 0, 3000);

  const wrongKind = await run("picture.ts", "--to", to(), "key:7", png, "--module", "dial2");
  expect({ code: wrongKind.code, out: wrongKind.out }).toEqual({ code: 2, out: "" });
  expect(wrongKind.err).toContain("dial2 is not a Key module");
  expect(await run("picture.ts", "--to", to(), "key:7", "--clear", "--module", "key5")).toEqual({ code: 1, out: "", err: "picture: the Service refused it: there is no Module key5 (bad-value)\n" });
}, 20_000);

test("arrange.ts lists the Applets, places one with typed settings, pins it, removes it, and prints a refusal", async () => {
  h = await boot();
  await h.joined();
  const list = await run("arrange.ts", "--to", to(), "list");
  expect(list.code).toBe(0);
  expect(list.out).toStartWith("Modules: base, key, fader, knob, dial, roller (not attached)\n");
  expect(list.out).toContain("  solid: Solid. One colour on every Key");
  expect(list.out).toContain("    settings: slot (number, default 1)");
  expect(list.out).toEndWith("No Placements in force.\n");

  const placed = await run("arrange.ts", "--to", to(), "place", "solid", "key:4", "key:3", "colour=#00ff00");
  expect(placed.code).toBe(0);
  const id = /^placed solid \(([0-9a-f]{8})\) on key:3 key:4, running\n$/.exec(placed.out)?.[1];
  expect(id).toBeDefined();
  await keyShows(3, [0, 255, 0]);
  const echo = await run("arrange.ts", "--to", to(), "place", "echo", "key:9", "slot=3");
  expect(echo.code).toBe(0);
  expect((await run("arrange.ts", "--to", to(), "list")).out).toContain(`  echo (${/\(([0-9a-f]{8})\)/.exec(echo.out)![1]}) on key:9, running, {"slot":3}\n`);

  const pinned = await run("arrange.ts", "--to", to(), "pin", id!);
  expect(pinned.code).toBe(0);
  const now = new RegExp(`^pinned ${id}, now solid \\(([0-9a-f]{8})\\) on key:3 key:4, pinned, running\\n$`).exec(pinned.out)?.[1];
  expect(now).toBeDefined();
  expect(now).not.toBe(id);
  expect(await run("arrange.ts", "--to", to(), "remove", now!)).toEqual({ code: 0, out: `removed ${now}\n`, err: "" });
  await keyShows(3, [0, 0, 0]);

  expect(await run("arrange.ts", "--to", to(), "place", "nothing", "key:1")).toEqual({ code: 1, out: "", err: "arrange: the Service refused it: there is no Applet nothing\n" });
  expect((await run("arrange.ts", "--to", to(), "remove", now!)).code).toBe(1);
}, 30_000);

test("arrange.ts lists every Module by name, places on a second Key module, and prints the refusal of Keys on two", async () => {
  h = await boot(TWO);
  await h.joined(10);
  h.fake.unplug(SECOND("knob"));
  await until(() => h!.logs.some((l) => l.startsWith("left knob2")));
  expect((await run("arrange.ts", "--to", to(), "list")).out).toStartWith("Modules: base, base2, key, key2, fader, fader2, knob, knob2 (not attached), dial, dial2, roller (not attached)\n");

  const placed = await run("arrange.ts", "--to", to(), "place", "solid", "key2:4", "key2:3", "colour=#00ff00");
  expect(placed.out).toMatch(/^placed solid \([0-9a-f]{8}\) on key2:3 key2:4, running\n$/);
  await keyShows(3, [0, 255, 0], SECOND("key"));
  expect(near(await keyColour(3), [0, 255, 0])).toBe(false);
  expect(await run("arrange.ts", "--to", to(), "place", "solid", "key:0", "key2:1")).toEqual({ code: 1, out: "", err: "arrange: the Service refused it: solid cannot go on key:0, key2:1: its Keys must all be on one Key module, not on key and key2\n" });
}, 30_000);

test("follow.ts sets the Base's Light from a Fader sweep (one undo step) and a Knob Click, and puts it back on SIGINT", async () => {
  h = await boot();
  await h.joined();
  const undoBefore = (await h.client()).hello.history.undo;
  expect(base()).toEqual({ colour: "#ffffff", brightness: 10, effect: "static" });
  const f = start("follow.ts", "--to", to());
  await until(() => f.out.includes("following"), 5000);

  for (const at of [20, 40, 60]) h.fake.input("fader", fadersAt(at, 0, 0, 0, 0));
  await until(() => base().brightness === 60);
  expect((await h.client()).hello.history.undo).toBe(undoBefore + 1); // three writes, one gesture, one step
  h.fake.input("knob", knobClick(0));
  await until(() => base().colour === "#ff4000"); // white has no hue: 0 + 15 degrees, at full colour
  expect((await h.client()).hello.history.undo).toBe(undoBefore + 2);

  f.proc.kill("SIGINT");
  expect(await f.exited).toBe(0);
  await until(() => base().colour === "#ffffff" && base().brightness === 10);
  expect(base()).toEqual({ colour: "#ffffff", brightness: 10, effect: "static" });
  expect(f.out).toContain("following fader:0 (brightness) and knob:0 (hue) on the Light of base;");
  expect(f.out).toContain("put the Light of base back: #ffffff, brightness 10, static\n");
}, 20_000);

test("follow.ts --module follows the Fader module and sets the Base it names, deaf to the same Controls on the others", async () => {
  h = await boot(TWO);
  await h.joined(10);
  const f = start("follow.ts", "--to", to(), "--module", "fader2", "--module", "base2");
  await until(() => f.out.includes("following"), 5000);
  expect(f.out).toContain("following fader2:0 (brightness) and knob:0 (hue) on the Light of base2;");

  h.fake.input(SECOND("fader"), fadersAt(60, 0, 0, 0, 0));
  await until(() => base(SECOND("base")).brightness === 60);
  h.fake.input("fader", fadersAt(80, 0, 0, 0, 0)); // the first Fader module's Fader 0: not the one followed
  h.fake.input(SECOND("knob"), knobClick(0)); // nor is the second Knob module's Knob 0
  h.fake.input("knob", knobClick(0));
  await until(() => base(SECOND("base")).colour !== "#ffffff");
  expect(base(SECOND("base"))).toEqual({ colour: "#ff4000", brightness: 60, effect: "static" }); // one Click of hue, and the brightness as it was
  expect(base()).toEqual({ colour: "#ffffff", brightness: 10, effect: "static" }); // the first Base was never written to

  f.proc.kill("SIGINT");
  expect(await f.exited).toBe(0);
  expect(f.out).toContain("put the Light of base2 back: #ffffff, brightness 10, static\n");
  await until(() => base(SECOND("base")).colour === "#ffffff" && base(SECOND("base")).brightness === 10); // echoed, then sent to the Module
  expect(base(SECOND("base"))).toEqual({ colour: "#ffffff", brightness: 10, effect: "static" });

  const none = await run("follow.ts", "--to", to(), "--module", "base7");
  expect(none).toEqual({ code: 1, out: "", err: "follow: there is no Module base7\n" });
  expect((await run("follow.ts", "--to", to(), "--module", "key2")).code).toBe(2); // no Key module has a part in it
}, 20_000);

test("each example exits 3 with one line when nothing listens at --to, and 2 on a wrong command line", async () => {
  const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const nowhere = `ws://127.0.0.1:${l.port}/ws`;
  l.stop(true);
  const runs: [string, ...string[]][] = [["watch.ts"], ["picture.ts", "key:0", "--clear"], ["arrange.ts", "list"], ["follow.ts"], ...(UV ? [["light.py", "base"] as [string, string]] : [])];
  const results = await Promise.all(runs.map(([file, ...args]) => run(file, "--to", nowhere, ...args)));
  for (const [i, r] of results.entries()) {
    expect({ file: runs[i][0], code: r.code, out: r.out }).toEqual({ file: runs[i][0], code: 3, out: "" });
    expect(r.err).toBe(`${runs[i][0].replace(/\.\w+$/, "")}: nothing answers at ${nowhere}: is the Service running?\n`);
  }
  // With --to at the closed port: a check that stopped refusing one of these must not find a real Service on the default port.
  const wrong = await Promise.all([run("watch.ts", "--to", nowhere, "--nonsense"), run("picture.ts", "--to", nowhere, "key:0"), run("arrange.ts", "--to", nowhere, "frobnicate"), run("follow.ts", "--to", nowhere, "--fader", "9")]);
  expect(wrong.map((r) => r.code)).toEqual([2, 2, 2, 2]);
}, 60_000);
