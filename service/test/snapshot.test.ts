import { expect, test } from "bun:test";
import { MasterHub } from "../src/masterhub";
import type { ImageEcho } from "../src/messages";
import { black } from "../src/pictures";

test("restore puts back only what differs and says what to send", async () => {
  const fitted = await black(72, 72);
  const hub = new MasterHub();
  const before = hub.snapshot();
  hub.applyLight({ type: "light", module: "knob", index: 1, colour: "#ff2200", effect: "static" });
  hub.applyScreen({ type: "screen", module: "dial", brightness: 70 });
  hub.applyImage({ type: "image", module: "key", index: 3 }, fitted);
  const r = hub.restore(before);
  expect(r.echoes).toEqual([
    { type: "light", module: "knob", index: 1, colour: "#ffffff", brightness: 4, effect: "off" },
    { type: "screen", module: "dial", brightness: 40 },
    { type: "image", module: "key", index: 3, url: null },
  ]);
  expect(r.lights).toEqual([{ module: "knob", index: 1, prop: "effect", value: "off" }, { module: "knob", index: 1, prop: "colour", value: "#ffffff" }]);
  expect(r.brightness).toEqual(["dial"]);
  expect(r.pictures).toEqual(["key"]);
  expect(hub.restore(before).echoes).toEqual([]); // nothing differs now
});

test("restore echoes Lights, then Screen brightness, then pictures", async () => {
  const hub = new MasterHub();
  const before = hub.snapshot();
  const [key, panel, dial] = [await black(72, 72), await black(480, 272), await black(240, 240)];
  // written in the reverse of the order restore keeps
  hub.applyImage({ type: "image", module: "dial" }, dial);
  hub.applyImage({ type: "image", module: "key", panel: true }, panel);
  hub.applyImage({ type: "image", module: "key", index: 14 }, key);
  hub.applyImage({ type: "image", module: "key", index: 0 }, key);
  hub.applyScreen({ type: "screen", module: "dial", brightness: 70 });
  hub.applyScreen({ type: "screen", module: "key", brightness: 70 });
  hub.applyLight({ type: "light", module: "knob", index: 2, brightness: 50 });
  hub.applyLight({ type: "light", module: "fader", index: 0, brightness: 50 });
  hub.applyLight({ type: "light", module: "base", brightness: 50 });
  const r = hub.restore(before);
  expect(r.echoes).toMatchObject([
    { type: "light", module: "base" }, { type: "light", module: "fader", index: 0 }, { type: "light", module: "knob", index: 2 },
    { type: "screen", module: "key" }, { type: "screen", module: "dial" },
    { type: "image", module: "key", index: 0 }, { type: "image", module: "key", index: 14 }, { type: "image", module: "key", panel: true }, { type: "image", module: "dial" },
  ]);
  expect(r.brightness).toEqual(["key", "dial"]);
  expect(r.pictures).toEqual(["key", "dial"]);
});

test("a snapshot is not changed by later writes", () => {
  const hub = new MasterHub();
  const s = hub.snapshot();
  hub.applyLight({ type: "light", module: "fader", colour: "#00ff00", brightness: 70 });
  hub.applyScreen({ type: "screen", module: "key", brightness: 90 });
  expect(hub.lights("fader")[0].colour).toBe("#00ff00");
  expect(s.lights.fader).toEqual(Array(5).fill({ colour: "#ffffff", brightness: 10, effect: "static" }));
  expect(s.brightness).toEqual({ key: 40, dial: 40 });
});

test("a restored picture gets a new URL", async () => {
  const hub = new MasterHub();
  const a = hub.applyImage({ type: "image", module: "key", index: 3 }, await black(72, 72));
  const s = hub.snapshot();
  hub.applyImage({ type: "image", module: "key", index: 3 }, null);
  const [echo] = hub.restore(s).echoes as ImageEcho[];
  expect(echo).toMatchObject({ type: "image", module: "key", index: 3 });
  expect(echo.url).toMatch(/^\/image\/key\/3\?r=\d+$/);
  expect(echo.url).not.toBe(a.url);
  expect(hub.hello().modules.key.keys[3].image).toBe(echo.url);
});

test("same and sameImage are true only for a write that would leave the held state as it is", async () => {
  const hub = new MasterHub();
  expect(hub.same({ type: "light", module: "fader", brightness: 10, colour: "#ffffff" })).toBe(true); // every Fader's Light
  hub.applyLight({ type: "light", module: "fader", index: 4, brightness: 60 });
  expect(hub.same({ type: "light", module: "fader", brightness: 10 })).toBe(false); // Fader 4's Light is at 60
  expect(hub.same({ type: "light", module: "fader", index: 4, brightness: 60 })).toBe(true);
  expect(hub.same({ type: "light", module: "base", effect: "off" })).toBe(false);
  expect(hub.same({ type: "screen", module: "dial", brightness: 40 })).toBe(true);
  expect(hub.same({ type: "screen", module: "dial", brightness: 41 })).toBe(false);
  const key3 = { type: "image", module: "key", index: 3 } as const;
  const fitted = await black(72, 72);
  expect(hub.sameImage(key3, null)).toBe(true); // clearing a black Key
  expect(hub.sameImage({ type: "image", module: "key", panel: true }, null)).toBe(true);
  expect(hub.sameImage(key3, fitted)).toBe(false);
  hub.applyImage(key3, fitted);
  expect(hub.sameImage(key3, fitted)).toBe(false); // the same picture again still makes a new URL
  expect(hub.sameImage(key3, null)).toBe(false);
});

test("a snapshot holds each Key module's 15 nudges, and is not changed by a later nudge", () => {
  const hub = new MasterHub();
  const s = hub.snapshot();
  expect(Object.keys(s.nudge)).toEqual(["key"]);
  expect(s.nudge.key).toEqual(Array(15).fill({ x: 0, y: 0 }));
  expect(hub.applyNudge({ type: "nudge", module: "key", index: 7, x: 2, y: -1, id: "n", gesture: "g" })).toEqual({ type: "nudge", module: "key", index: 7, x: 2, y: -1 });
  expect(s.nudge.key[7]).toEqual({ x: 0, y: 0 });
  const later = hub.snapshot();
  expect(later.nudge.key[7]).toEqual({ x: 2, y: -1 });
  later.nudge.key[7].x = 5; // a copy: the held nudge is not the snapshot's
  expect(hub.keyLayers("key").nudges[7]).toEqual({ x: 2, y: -1 });
  expect(hub.hello().modules.key.keys[7].nudge).toEqual({ x: 2, y: -1 });
});

test("restore echoes one nudge for each Key whose nudge differs, after that Module's pictures, and lists the Module in pictures", async () => {
  const hub = new MasterHub();
  const before = hub.snapshot();
  hub.applyNudge({ type: "nudge", module: "key", index: 2, x: 1, y: 0 });
  hub.applyNudge({ type: "nudge", module: "key", index: 7, x: 0, y: -5 });
  const r = hub.restore(before);
  expect(r.echoes).toEqual([{ type: "nudge", module: "key", index: 2, x: 0, y: 0 }, { type: "nudge", module: "key", index: 7, x: 0, y: 0 }]);
  expect(r.pictures).toEqual(["key"]);
  expect(hub.restore(before).echoes).toEqual([]);

  hub.applyNudge({ type: "nudge", module: "key", index: 0, x: 3, y: 3 });
  hub.applyImage({ type: "image", module: "key", index: 14 }, await black(72, 72));
  hub.applyImage({ type: "image", module: "key", panel: true }, await black(480, 272));
  hub.applyImage({ type: "image", module: "dial" }, await black(240, 240));
  const both = hub.restore(before);
  expect(both.echoes).toMatchObject([
    { type: "image", module: "key", index: 14 }, { type: "image", module: "key", panel: true },
    { type: "nudge", module: "key", index: 0, x: 0, y: 0 },
    { type: "image", module: "dial" },
  ]);
  expect(both.pictures).toEqual(["key", "dial"]);
});

test("restore leaves the nudges of a Module the look holds none for, and same says whether a nudge would change anything", () => {
  const hub = new MasterHub();
  hub.applyNudge({ type: "nudge", module: "key", index: 4, x: 1, y: 1 });
  const { nudge: _none, ...rest } = hub.snapshot();
  expect(hub.restore({ ...rest, nudge: {} }).echoes).toEqual([]);
  expect(hub.keyLayers("key").nudges[4]).toEqual({ x: 1, y: 1 });
  expect(hub.same({ type: "nudge", module: "key", index: 4, x: 1, y: 1 })).toBe(true);
  expect(hub.same({ type: "nudge", module: "key", index: 4, x: 1, y: 0 })).toBe(false);
  expect(hub.same({ type: "nudge", module: "key", index: 5, x: 1, y: 1 })).toBe(false);
});
