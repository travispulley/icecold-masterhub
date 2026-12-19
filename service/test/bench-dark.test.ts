// The Bench's Settings panel and its mark while the MasterHub is dark: what the Mirror keeps of the settings, the dark and the
// displays, and the panel's sums and words (bench/dark.ts). Pure, so tested without a browser.
import { afterEach, expect, test } from "bun:test";
import { DARK_BAR, darkNote, darkNowLabel, minutesApply, minutesWrite, SETTINGS_PANEL_KEY, settingsOpen } from "../bench/dark";
import { apply, initial } from "../bench/mirror";
import type { Hello } from "../src/messages";
import { boot as bootHarness, type Harness } from "./harness";

const booted: Harness[] = [];
afterEach(async () => { for (const h of booted.splice(0)) { await h.stop(); expect(h.fake.violations).toEqual([]); } });
const hello = async () => { const h = await bootHarness(); booted.push(h); await h.joined(); const c = await h.client(); await h.stop(); return c.hello; };

test("the Mirror keeps the settings, the dark and the displays from hello, and follows the settings and dark messages", async () => {
  expect(initial().settings).toBeNull();
  expect(initial().dark).toBe(false);
  let m = apply(initial(), await hello());
  expect(m.settings).toEqual({ dark: { when: "never", minutes: 10, firstTouch: "wake" } });
  expect(m.dark).toBe(false);
  expect(m.display).toBe("unknown");
  m = apply(m, { type: "settings", dark: { when: "display", minutes: 3, firstTouch: "act" }, display: "on" });
  expect(m.settings).toEqual({ dark: { when: "display", minutes: 3, firstTouch: "act" } });
  expect(m.display).toBe("on");
  m = apply(m, { type: "dark", dark: true });
  expect(m.dark).toBe(true);
  m = apply(m, { type: "key", module: "key", index: 1, down: true }); // anything else keeps it
  expect(m.dark).toBe(true);
  m = apply(m, { type: "dark", dark: false, id: "x" });
  expect(m.dark).toBe(false);
});

test("a Service from before the settings says none: the Mirror holds null, and is not dark", async () => {
  const { settings: _s, dark: _d, display: _p, ...old } = await hello();
  const m = apply(apply(initial(), { type: "dark", dark: true }), old as Hello);
  expect(m.settings).toBeNull();
  expect(m.dark).toBe(false);
  expect(m.display).toBeNull();
});

test("the note under the settings says what will happen, in each mode, and when the displays cannot be read", () => {
  const dark = { when: "never", minutes: 10, firstTouch: "wake" } as const;
  expect(darkNote({ ...dark }, "on")).toBe("The MasterHub stays on. Dark now makes it dark until a Control is touched or it is woken here.");
  expect(darkNote({ ...dark, when: "idle" }, "unknown")).toBe("Dark after 10 minutes in which no Control is touched and nothing is changed from a page like this one.");
  expect(darkNote({ ...dark, when: "idle", minutes: 1 }, "on")).toBe("Dark after 1 minute in which no Control is touched and nothing is changed from a page like this one.");
  expect(darkNote({ ...dark, when: "display" }, "on")).toBe("Dark while the computer's displays are off. A touch wakes it even then, and it goes dark again after one minute untouched. A locked computer with its display on leaves it on.");
  expect(darkNote({ ...dark, when: "display" }, "off")).toBe(darkNote({ ...dark, when: "display" }, "on"));
  expect(darkNote({ ...dark, when: "display", minutes: 25 }, "unknown")).toBe("The displays' power state cannot be read on this computer, or no display is connected, so it goes dark after 25 minutes with no Control touched, as when idle.");
  expect(darkNote({ ...dark, when: "display" }, null)).toBe(darkNote({ ...dark, when: "display" }, "on"));
});

test("the minutes apply when idle, and with the displays only while their state cannot be read", () => {
  const dark = { when: "never", minutes: 10, firstTouch: "wake" } as const;
  expect(minutesApply({ ...dark }, "on")).toBe(false);
  expect(minutesApply({ ...dark, when: "idle" }, "on")).toBe(true);
  expect(minutesApply({ ...dark, when: "display" }, "on")).toBe(false);
  expect(minutesApply({ ...dark, when: "display" }, "off")).toBe(false);
  expect(minutesApply({ ...dark, when: "display" }, "unknown")).toBe(true);
});

test("minutes typed are a whole number 1 to 240, or the page says why not and sends nothing", () => {
  expect(minutesWrite("25")).toEqual({ type: "settings", dark: { minutes: 25 } });
  expect(minutesWrite(" 1 ")).toEqual({ type: "settings", dark: { minutes: 1 } });
  expect(minutesWrite("240")).toEqual({ type: "settings", dark: { minutes: 240 } });
  for (const bad of ["0", "241", "2.5", "", "ten", "-3"]) expect(minutesWrite(bad)).toBe("Minutes are a whole number from 1 to 240");
});

test("the button says Dark now, and Wake while it is dark; the mark says the MasterHub is dark, or the MasterHubs", () => {
  expect(darkNowLabel(false)).toBe("Dark now");
  expect(darkNowLabel(true)).toBe("Wake");
  expect(DARK_BAR(1)).toBe("The MasterHub is dark: its Screens are black and its Lights are off. The page shows, dimmed, what it would show. Touch any Control to wake it.");
  expect(DARK_BAR(2)).toBe("The MasterHubs are dark: their Screens are black and their Lights are off. The page shows, dimmed, what they would show. Touch any Control to wake them.");
});

test("the panel is closed until a person opens it, and stays as they left it", () => {
  expect(SETTINGS_PANEL_KEY).toBe("masterhub.bench.settings");
  expect(settingsOpen(null)).toBe(false);
  expect(settingsOpen("open")).toBe(true);
  expect(settingsOpen("closed")).toBe(false);
});

test("while dark the page dims what a Module would show, its Screens' pictures and its Lights, and none of its words: no tile is dimmed whole", async () => {
  const css = (await Bun.file(new URL("../bench/bench.css", import.meta.url)).text()).replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! })).filter((r) => r.selector.includes(".desk.dark"));
  const dimming = rules.filter((r) => /filter|opacity/.test(r.body));
  expect(dimming.length).toBeGreaterThan(0);
  // What holds words: a tile and its title, the counts, the labels, a Place's holder, the row of a Fader with its number.
  for (const r of dimming) expect(r.selector).not.toMatch(/\.(tile|title|count|label|holder|faders|knobs|keys|rollers)\s*(,|$)/);
  const all = dimming.map((r) => r.selector).join(" ");
  for (const part of ["canvas", ".knob", ".fbar", ".basebar"]) expect(all).toContain(part);
});

test("the note says both reasons the displays' state may be unknown: it cannot be read, or no display is connected", () => {
  const note = darkNote({ when: "display", minutes: 10, firstTouch: "wake" }, "unknown");
  expect(note).toContain("cannot be read on this computer, or no display is connected");
  expect(note).toContain("10 minutes");
});

test("a dark rule matches something the page makes: each class it names is one the page gives an element, and one named with an Effect's class is an element the page gives Effects", async () => {
  const css = (await Bun.file(new URL("../bench/bench.css", import.meta.url)).text()).replace(/\/\*[\s\S]*?\*\//g, "");
  const page = (await Bun.file(new URL("../bench/main.ts", import.meta.url)).text()) + (await Bun.file(new URL("../bench/index.html", import.meta.url)).text());
  const selectors = [...css.matchAll(/([^{}]*)\{[^{}]*\}/g)].map((m) => m[1]!.trim()).filter((s) => s.includes(".desk.dark"));
  expect(selectors.length).toBeGreaterThan(1);
  // every class of a dark rule is written in the page's code as a class: one renamed or gone leaves its rule matching nothing
  const classes = new Set(selectors.flatMap((s) => [...s.matchAll(/\.([a-z][\w-]*)/g)].map((m) => m[1]!)));
  for (const c of classes) expect([c, new RegExp(`["'\`\\s]${c}["'\`\\s]`).test(page)]).toEqual([c, true]);
  // the elements the page hands to setEffect, by the class each is made with (`const bar = el("div", { class: "basebar" })`);
  // a name used for two elements (a roller's bar) counts for both, which only makes this check the weaker
  const takers = new Set<string>();
  for (const [, name] of page.matchAll(/\bsetEffect\((\w+)[,.]/g)) {
    for (const made of page.matchAll(new RegExp(`\\b${name} = (?:selectable\\()?el\\("\\w+", \\{ class: "([\\w-]+)`, "g"))) takers.add(made[1]!);
  }
  expect(takers.size).toBeGreaterThan(0);
  // and a dark rule for an Effect names only those: `.knob.fx-other` is dead once the Effect's class goes on another element
  const withEffect = selectors.flatMap((s) => [...s.matchAll(/(?::is\(([^)]*)\)|((?:\.[\w-]+)+?))\.fx-[\w-]+/g)].map((m) => m[1] ?? m[2]!));
  expect(withEffect.length).toBeGreaterThan(0);
  for (const compound of withEffect) for (const [, c] of compound.matchAll(/\.([\w-]+)/g)) expect([c, takers.has(c!)]).toEqual([c, true]);
});
