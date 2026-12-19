// `display`: the MasterHubs are dark while the computer's displays are off. The kernel says each display connector's power
// state in a folder (/sys/class/drm), which the Service only ever reads. Here it is a folder of the test's own; the real one
// is never touched.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, type Harness, type TestClient } from "./harness";
import { readDisplays } from "../src/displays";

let h: Harness;
const dirs: string[] = [];
afterEach(async () => {
  if (h) { try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; } }
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** A folder as the kernel's: one folder per connector, each with `status` and `dpms`, and the other entries found there. */
async function drm(connectors: Record<string, [status: string, dpms: string]>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "masterhub-drm-"));
  dirs.push(dir);
  mkdirSync(join(dir, "card1")); mkdirSync(join(dir, "renderD128")); writeFileSync(join(dir, "version"), "drm 1.1.0\n");
  for (const [name, [status, dpms]] of Object.entries(connectors)) connector(dir, name, status, dpms);
  return dir;
}
function connector(dir: string, name: string, status: string, dpms: string): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "status"), `${status}\n`);
  writeFileSync(join(dir, name, "dpms"), `${dpms}\n`);
}

const MINUTE = 150, READ = 10;
const isDark = (m: any) => m.type === "dark";
const darkened = (c: TestClient, ms = 3000) => c.next((m) => isDark(m) && m.dark === true, ms);
const woken = (c: TestClient) => c.next((m) => isDark(m) && m.dark === false, 1000);
async function start(displays: string | undefined): Promise<TestClient> {
  h = await boot({ displays, timings: { minuteMs: MINUTE, displayReadMs: READ, touchQuietMs: 30 } }); await h.joined();
  return h.client();
}
async function set(c: TestClient, dark: object): Promise<any> {
  c.send({ type: "settings", dark });
  return c.next((m) => m.type === "settings");
}

// ---------- reading the folder ----------

test("the displays are off when at least one connector is connected and none of the connected ones has dpms On", async () => {
  expect(readDisplays(await drm({ "card1-DP-1": ["connected", "On"] }))).toBe("on");
  expect(readDisplays(await drm({ "card1-DP-1": ["connected", "Off"] }))).toBe("off");
  expect(readDisplays(await drm({ "card1-DP-1": ["connected", "Off"], "card2-HDMI-A-3": ["connected", "On"] }))).toBe("on");
  expect(readDisplays(await drm({ "card1-DP-1": ["connected", "Off"], "card2-HDMI-A-3": ["connected", "Off"] }))).toBe("off");
  // A connector with nothing plugged in says nothing, whatever its dpms: the kernel leaves On on some of them.
  expect(readDisplays(await drm({ "card1-DP-1": ["disconnected", "On"], "card2-DP-4": ["disconnected", "On"], "card2-HDMI-A-3": ["connected", "Off"] }))).toBe("off");
  expect(readDisplays(await drm({ "card1-DP-1": ["connected", "Standby"] }))).toBe("off");
});

test("with no folder, a folder that is not there, or no connected connector, the displays' state is unknown", async () => {
  expect(readDisplays(undefined)).toBe("unknown");
  expect(readDisplays(join(tmpdir(), "masterhub-no-such-folder-here"))).toBe("unknown");
  expect(readDisplays(await drm({}))).toBe("unknown");
  expect(readDisplays(await drm({ "card1-DP-1": ["disconnected", "Off"], "card1-DP-2": ["unknown", "On"] }))).toBe("unknown");
  // A connected connector whose power state cannot be read says nothing either.
  const dir = await drm({});
  mkdirSync(join(dir, "card1-DP-1")); writeFileSync(join(dir, "card1-DP-1", "status"), "connected\n");
  expect(readDisplays(dir)).toBe("unknown");
});

// ---------- the Service ----------

test("display: dark while the displays are off and awake when one is on, read every displayReadMs; hello and the settings echo say the state; the folder is only read", async () => {
  const dir = await drm({ "card1-DP-1": ["disconnected", "Off"], "card2-HDMI-A-3": ["connected", "On"] });
  const c = await start(dir);
  expect((c.hello as any).display).toBe("on");
  expect((await set(c, { when: "display", minutes: 100 })).display).toBe("on");
  await Bun.sleep(MINUTE);
  expect(c.inbox.filter(isDark)).toEqual([]);
  const listing = () => readdirSync(dir, { recursive: true }).sort().join();
  const before = listing();

  connector(dir, "card2-HDMI-A-3", "connected", "Off");
  const t0 = performance.now();
  const m = await darkened(c);
  expect(c.when(m) - t0).toBeLessThan(READ + 150);
  expect(h.logs).toContain("dark: the MasterHubs go dark (the displays are off)");
  const late = await h.client();
  expect((late.hello as any).display).toBe("off");
  expect((late.hello as any).dark).toBe(true);

  connector(dir, "card2-HDMI-A-3", "connected", "On");
  await woken(c);
  expect(h.logs).toContain("dark: awake again (the displays are on)");
  expect(listing()).toBe(before);
  expect(readFileSync(join(dir, "card2-HDMI-A-3", "dpms"), "utf8")).toBe("On\n");
});

test("display: a touch wakes even while the displays sleep, and it goes dark again after one minute untouched while they are still off", async () => {
  const dir = await drm({ "card1-DP-1": ["connected", "On"] });
  const c = await start(dir);
  await set(c, { when: "display", minutes: 100 }); // the minutes set are not what brings it back to dark
  connector(dir, "card1-DP-1", "connected", "Off");
  await darkened(c);
  h.hand.key(4, true); h.hand.key(4, false);
  const up = await woken(c);
  const again = await darkened(c);
  expect(c.when(again) - c.when(up)).toBeGreaterThanOrEqual(MINUTE - 10);
  expect(c.when(again) - c.when(up)).toBeLessThan(MINUTE + 250);
  expect(h.logs).toContain("dark: the MasterHubs go dark (the displays are still off, and no Control touched for 1 minute)");
  // A touch in that minute starts it again; a Client's write wakes too, and a Client's dark false.
  c.send({ type: "light", module: "base", colour: "#ff0000" });
  await woken(c);
  await Bun.sleep(MINUTE * 0.6);
  h.hand.turnKnob(0, 1);
  await Bun.sleep(MINUTE * 0.6);
  expect(c.inbox.filter(isDark)).toEqual([]);
  await darkened(c);
  c.send({ type: "dark", dark: false });
  await woken(c);
  await darkened(c);
});

test("display: displays that are off when the setting is chosen, or when the Service starts, make it dark at once", async () => {
  const dir = await drm({ "card1-DP-1": ["connected", "Off"] });
  const stateDir = await mkdtemp(join(tmpdir(), "masterhub-drm-state-")); dirs.push(stateDir);
  h = await boot({ displays: dir, stateDir, timings: { minuteMs: MINUTE, displayReadMs: READ } }); await h.joined();
  const c = await h.client();
  expect((await set(c, { when: "display" })).display).toBe("off");
  await darkened(c, 500);
  await h.stop();
  h = await boot({ displays: dir, stateDir, timings: { minuteMs: MINUTE, displayReadMs: READ } }); await h.joined();
  await h.quiet();
  expect(((await h.client()).hello as any).dark).toBe(true);
  expect(h.fake.brightness("key")).toBe(1);
});

test("display with no folder to read: hello says the displays are unknown, the log says so, and it behaves as idle", async () => {
  const c = await start(undefined);
  expect((c.hello as any).display).toBe("unknown");
  expect(h.logs.filter((l) => l.startsWith("dark: the displays"))).toEqual([]); // nothing is said until it is asked to follow them
  const t0 = performance.now();
  expect((await set(c, { when: "display", minutes: 2 })).display).toBe("unknown");
  expect(h.logs).toContain("dark: the displays' power state cannot be read (there is no folder to read it from, or no display is connected): dark after 2 minutes with no Control touched, as idle is");
  const m = await darkened(c);
  expect(c.when(m) - t0).toBeGreaterThanOrEqual(MINUTE * 2 - 10);
  h.hand.pressDial(true);
  const up = await woken(c);
  const again = await darkened(c);
  expect(c.when(again) - c.when(up)).toBeGreaterThanOrEqual(MINUTE * 2 - 10); // the minutes set, not one
});

test("display with no connected connector behaves as idle too, and follows the displays once one is connected", async () => {
  const dir = await drm({ "card1-DP-1": ["disconnected", "Off"] });
  const c = await start(dir);
  expect((await set(c, { when: "display", minutes: 1 })).display).toBe("unknown");
  await darkened(c);
  connector(dir, "card1-DP-1", "connected", "On");
  await woken(c);
  await Bun.sleep(MINUTE * 2);
  expect(c.inbox.filter(isDark)).toEqual([]); // a display is on: no minutes count
  expect(((await h.client()).hello as any).display).toBe("on");
});

test("idle and never do not follow the displays", async () => {
  const dir = await drm({ "card1-DP-1": ["connected", "Off"] });
  const c = await start(dir);
  expect((c.hello as any).display).toBe("off");
  await Bun.sleep(MINUTE);
  await set(c, { when: "idle", minutes: 100 });
  await Bun.sleep(MINUTE);
  expect(c.inbox.filter(isDark)).toEqual([]);
});

test("display chosen while dark that a Client asked for, with the displays on: it stays dark, as that dark is held; the displays going off and coming on again wake it", async () => {
  const dir = await drm({ "card1-DP-1": ["connected", "On"] });
  const c = await start(dir);
  c.send({ type: "dark", dark: true });
  await c.next(isDark);
  await set(c, { when: "display" });
  await Bun.sleep(READ * 6);
  expect(c.inbox.filter(isDark)).toEqual([]);
  expect(((await h.client()).hello as any).dark).toBe(true);
  connector(dir, "card1-DP-1", "connected", "Off");
  await Bun.sleep(READ * 4);
  connector(dir, "card1-DP-1", "connected", "On");
  expect(await woken(c)).toEqual({ type: "dark", dark: false });
});
