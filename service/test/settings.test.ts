// The settings: when the MasterHubs go dark, after how many minutes, and what the first touch in the dark does. Kept in
// settings.json in the state folder, outside every state; written and echoed as `settings`, and told in `hello`.
import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, until, type Harness } from "./harness";
import { DEFAULT_SETTINGS, settingsPatch } from "../src/settings";
import { openStore } from "../src/store";

let h: Harness;
const dirs: string[] = [];
afterEach(async () => {
  if (h) { try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; } }
  for (const d of dirs.splice(0)) { await chmod(d, 0o700).catch(() => {}); await rm(d, { recursive: true, force: true }); }
});
const tempDir = async () => { const d = await mkdtemp(join(tmpdir(), "masterhub-settings-")); dirs.push(d); return d; };
const isSettings = (m: any) => m.type === "settings";
const isError = (m: any) => m.type === "error";
const settingsFile = (dir: string) => JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));

// ---------- the values ----------

test("the defaults: never dark, 10 minutes, the first touch wakes", () => {
  expect(DEFAULT_SETTINGS).toEqual({ dark: { when: "never", minutes: 10, firstTouch: "wake" } });
});

test("a patch is checked whole, each rule with its sentence", () => {
  expect(settingsPatch({ dark: { when: "idle" } })).toEqual({ dark: { when: "idle" } });
  expect(settingsPatch({ dark: { when: "display", minutes: 1, firstTouch: "act" } })).toEqual({ dark: { when: "display", minutes: 1, firstTouch: "act" } });
  expect(settingsPatch({ dark: { minutes: 240 } })).toEqual({ dark: { minutes: 240 } });
  expect(settingsPatch({})).toBe("nothing to set: give dark with when, minutes or firstTouch");
  expect(settingsPatch({ dark: 3 })).toBe("nothing to set: give dark with when, minutes or firstTouch");
  expect(settingsPatch({ dark: {} })).toBe("nothing to set: give dark with when, minutes or firstTouch");
  expect(settingsPatch({ dark: { when: "always" } })).toBe("dark.when is display, idle or never");
  for (const minutes of [0, 241, 1.5, "10", null, -1]) expect(settingsPatch({ dark: { minutes } })).toBe("dark.minutes must be a whole number 1 to 240");
  expect(settingsPatch({ dark: { firstTouch: "ignore" } })).toBe("dark.firstTouch is wake or act");
  expect(settingsPatch({ dark: { when: "idle", minutes: 0 } })).toBe("dark.minutes must be a whole number 1 to 240");
});

// ---------- the Store ----------

test("the Store keeps the settings in settings.json, at once, and reads them back at the next open", async () => {
  const dir = await tempDir();
  const logs: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
  expect(store.settings()).toEqual(DEFAULT_SETTINGS);
  expect(existsSync(join(dir, "settings.json"))).toBe(false);
  expect(await store.saveSettings({ dark: { when: "idle", minutes: 3, firstTouch: "act" } })).toBeUndefined();
  expect(settingsFile(dir)).toEqual({ version: 1, dark: { when: "idle", minutes: 3, firstTouch: "act" } });
  expect(store.settings()).toEqual({ dark: { when: "idle", minutes: 3, firstTouch: "act" } });
  await store.close();
  const again = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
  expect(again.settings()).toEqual({ dark: { when: "idle", minutes: 3, firstTouch: "act" } });
  await again.close();
  expect(logs).toEqual([]);
});

test("a settings.json that leaves a setting out reads it as the default", async () => {
  const dir = await tempDir();
  await writeFile(join(dir, "settings.json"), JSON.stringify({ version: 1, dark: { when: "display" } }));
  const store = await openStore(dir, { saveDelayMs: 5, log: () => {} });
  expect(store.settings()).toEqual({ dark: { when: "display", minutes: 10, firstTouch: "wake" } });
  await store.close();
});

test("a settings.json that cannot be used is logged at open and set aside by tidy, and the defaults are used", async () => {
  for (const [text, why] of [
    ["{ nope", "not JSON"],
    [JSON.stringify({ version: 2, dark: {} }), "version is not 1"],
    [JSON.stringify({ version: 1, dark: { when: "sometimes" } }), "dark.when is display, idle or never"],
    [JSON.stringify({ version: 1, dark: { minutes: 0 } }), "dark.minutes must be a whole number 1 to 240"],
    [JSON.stringify({ version: 1, dark: [] }), "dark is not an object"],
  ] as const) {
    const dir = await tempDir();
    await writeFile(join(dir, "settings.json"), text);
    const logs: string[] = [];
    const store = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
    expect(logs).toEqual([`settings.json is unusable (${why}): the default settings are used`]);
    expect(store.settings()).toEqual(DEFAULT_SETTINGS);
    expect(existsSync(join(dir, "settings.json"))).toBe(true); // opening only reads
    await store.tidy();
    expect(logs[1]).toBe("settings.json set aside as settings.json.bad");
    expect(readFileSync(join(dir, "settings.json.bad"), "utf8")).toBe(text);
    expect(existsSync(join(dir, "settings.json"))).toBe(false);
    await store.close();
  }
});

test("a write of the settings the disk refuses is logged and resolves to why, and what the Store holds is as it was", async () => {
  const dir = await tempDir();
  const logs: string[] = [];
  const store = await openStore(dir, { saveDelayMs: 5, log: (l) => logs.push(l) });
  await chmod(dir, 0o500);
  try {
    const why = await store.saveSettings({ dark: { when: "idle", minutes: 3, firstTouch: "act" } });
    expect(typeof why).toBe("string");
    expect(logs).toEqual([`could not save the settings: ${why}`]);
    expect(store.settings()).toEqual(DEFAULT_SETTINGS);
  } finally { await chmod(dir, 0o700); }
  expect(await store.saveSettings({ dark: { when: "idle", minutes: 3, firstTouch: "act" } })).toBeUndefined();
  await store.close();
});

test("a Store in memory keeps the settings for as long as it lives", async () => {
  const store = await openStore(undefined, { saveDelayMs: 5, log: () => {} });
  expect(store.settings()).toEqual(DEFAULT_SETTINGS);
  await store.saveSettings({ dark: { when: "display", minutes: 240, firstTouch: "wake" } });
  expect(store.settings()).toEqual({ dark: { when: "display", minutes: 240, firstTouch: "wake" } });
  await store.close();
});

// ---------- the Service ----------

test("hello says the settings, the defaults at first, that it is not dark, and that the displays' state is unknown with no folder to read", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  expect((c.hello as any).settings).toEqual({ dark: { when: "never", minutes: 10, firstTouch: "wake" } });
  expect((c.hello as any).dark).toBe(false);
  expect((c.hello as any).display).toBe("unknown");
  expect(c.hello.protocol).toBe(1);
});

test("a settings write changes any of the three: echoed full to every Client, the id on the writer's copy only; hello holds it; the file is written before the echo", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const a = await h.client(), b = await h.client();
  a.send({ type: "settings", dark: { minutes: 25 }, id: "s1" });
  const mine = await a.next(isSettings);
  expect(mine).toEqual({ type: "settings", dark: { when: "never", minutes: 25, firstTouch: "wake" }, display: "unknown", id: "s1" });
  expect(settingsFile(stateDir)).toEqual({ version: 1, dark: { when: "never", minutes: 25, firstTouch: "wake" } });
  expect(await b.next(isSettings)).toEqual({ type: "settings", dark: { when: "never", minutes: 25, firstTouch: "wake" }, display: "unknown" });
  b.send({ type: "settings", dark: { when: "idle", firstTouch: "act" } });
  expect(await a.next(isSettings)).toEqual({ type: "settings", dark: { when: "idle", minutes: 25, firstTouch: "act" }, display: "unknown" });
  expect(((await h.client()).hello as any).settings).toEqual({ dark: { when: "idle", minutes: 25, firstTouch: "act" } });
  // One that changes nothing is echoed all the same.
  a.send({ type: "settings", dark: { when: "idle" }, id: "s2" });
  expect((await a.next(isSettings)).id).toBe("s2");
});

test("a settings write out of range is refused with its sentence, to the sender only, and nothing changes", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const a = await h.client(), b = await h.client();
  for (const [dark, message] of [
    [{ minutes: 0 }, "dark.minutes must be a whole number 1 to 240"],
    [{ minutes: 241 }, "dark.minutes must be a whole number 1 to 240"],
    [{ minutes: 2.5 }, "dark.minutes must be a whole number 1 to 240"],
    [{ when: "sometimes" }, "dark.when is display, idle or never"],
    [{ firstTouch: "both" }, "dark.firstTouch is wake or act"],
    [{}, "nothing to set: give dark with when, minutes or firstTouch"],
    [{ when: "idle", minutes: 999 }, "dark.minutes must be a whole number 1 to 240"],
  ] as const) {
    a.send({ type: "settings", dark, id: "bad" });
    expect(await a.next(isError)).toEqual({ type: "error", code: "bad-value", message, id: "bad" });
  }
  expect(await b.collect(60)).toEqual([]);
  expect(((await h.client()).hello as any).settings).toEqual(DEFAULT_SETTINGS);
  expect(existsSync(join(stateDir, "settings.json"))).toBe(false);
});

test("a settings write the disk refuses is refused with a sentence and nothing changes; the same write again is tried again, and kept", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const a = await h.client();
  await chmod(stateDir, 0o500);
  try {
    a.send({ type: "settings", dark: { when: "idle" }, id: "x" });
    const e = await a.next(isError);
    expect(e.code).toBe("bad-value");
    expect(e.message).toStartWith("could not save the settings: ");
    expect(e.id).toBe("x");
    expect(((await h.client()).hello as any).settings).toEqual(DEFAULT_SETTINGS);
  } finally { await chmod(stateDir, 0o700); }
  a.send({ type: "settings", dark: { when: "idle" }, id: "y" });
  expect((await a.next(isSettings)).dark.when).toBe("idle");
  expect(settingsFile(stateDir).dark.when).toBe("idle");
});

test("the settings are kept across a Service stop and start", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const a = await h.client();
  a.send({ type: "settings", dark: { when: "idle", minutes: 7, firstTouch: "act" } });
  await a.next(isSettings);
  await h.stop();
  h = await boot({ stateDir }); await h.joined();
  expect(((await h.client()).hello as any).settings).toEqual({ dark: { when: "idle", minutes: 7, firstTouch: "act" } });
});

test("an unusable settings.json is set aside at start, as the other files are, and the defaults are used", async () => {
  const stateDir = await tempDir();
  await writeFile(join(stateDir, "settings.json"), "not json at all");
  h = await boot({ stateDir }); await h.joined();
  expect(((await h.client()).hello as any).settings).toEqual(DEFAULT_SETTINGS);
  expect(h.logs).toContain("settings.json is unusable (not JSON): the default settings are used");
  expect(h.logs).toContain("settings.json set aside as settings.json.bad");
  expect(readdirSync(stateDir)).toContain("settings.json.bad");
  expect(readdirSync(stateDir)).not.toContain("settings.json");
});

test("a settings write is no undo step, sends no history and is in no saved state and no Preset", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir }); await h.joined();
  const a = await h.client();
  a.send({ type: "light", module: "base", colour: "#112233" });
  await a.next((m) => m.type === "history");
  a.send({ type: "settings", dark: { when: "idle", minutes: 9 } });
  await a.next(isSettings);
  a.send({ type: "preset", slot: 0, action: "save", name: "One" });
  await a.next((m) => m.type === "preset");
  expect((await a.collect(60)).filter((m) => m.type === "history")).toEqual([]);
  a.send({ type: "undo" });
  await a.next((m) => m.type === "history");
  expect(((await h.client()).hello as any).settings.dark).toEqual({ when: "idle", minutes: 9, firstTouch: "wake" });
  await h.stop();
  expect(readFileSync(join(stateDir, "state.json"), "utf8")).not.toContain("minutes");
  expect(readFileSync(join(stateDir, "presets", "0.json"), "utf8")).not.toContain("minutes");
  h = undefined as unknown as Harness;
});

test("an older Client that never sends settings or dark sees nothing change: no settings or dark message, no settings.json, nothing dark", async () => {
  const stateDir = await tempDir();
  h = await boot({ stateDir, timings: { minuteMs: 1, displayReadMs: 5 } }); await h.joined();
  const c = await h.client();
  c.send({ type: "light", module: "base", colour: "#ff0000" });
  h.hand.key(3, true); h.hand.key(3, false);
  const got = await c.collect(150); // far longer than ten of these minutes
  expect(got.filter((m) => m.type === "settings" || m.type === "dark")).toEqual([]);
  expect(got.filter((m) => m.type === "key")).toHaveLength(2);
  expect(existsSync(join(stateDir, "settings.json"))).toBe(false);
  expect(h.fake.lights("base")[0]).toEqual({ colour: "#ff0000", brightness: 10, effect: "static" });
  expect(h.fake.brightness("key")).toBe(40);
  await until(() => h.fake.lights("base")[0].colour === "#ff0000");
});
