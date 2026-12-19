// The words of every undo step, made from the write that caused it: pure functions, no Service.
import { expect, test } from "bun:test";
import type { SettingSpec } from "../src/applets/definitions";
import type { Light } from "../src/messages";
import { imageWords, lightWords, nudgeWords, placementWords, placeWords, presetWords, screenWords } from "../src/steps";

const W: Light = { colour: "#ffffff", brightness: 10, effect: "static" };
const copies = (n: number) => (l: Light): Light[] => Array.from({ length: n }, () => ({ ...l }));
const five = copies(5), three = copies(3);
/** A copy of those Lights with one of them changed. */
const put = (ls: Light[], i: number, patch: Partial<Light>): Light[] => ls.map((l, j) => (j === i ? { ...l, ...patch } : { ...l }));

test("a light step says the Light and the fields that differ, and carries the colour before and after when the colour is one", () => {
  expect(lightWords({ type: "light", module: "fader", index: 2, colour: "#ff8800" }, five(W), put(five(W), 2, { colour: "#ff8800" })))
    .toEqual({ text: "Fader 2 Light: colour", from: "#ffffff", to: "#ff8800" });
  expect(lightWords({ type: "light", module: "knob", index: 0, effect: "breathing" }, three(W), put(three(W), 0, { effect: "breathing" })))
    .toEqual({ text: "Knob 0 Light: effect breathing" });
  expect(lightWords({ type: "light", module: "base", brightness: 6 }, [W], [{ ...W, brightness: 6 }])).toEqual({ text: "Base Light: brightness 6" });
});

test("a gesture's light step names every field that differs from where it began; back where it began, the fields of its last write", () => {
  expect(lightWords({ type: "light", module: "fader", index: 2, brightness: 6 }, five(W), put(five(W), 2, { colour: "#ff8800", brightness: 6 })))
    .toEqual({ text: "Fader 2 Light: colour, brightness", from: "#ffffff", to: "#ff8800" }); // a gesture: colour first, brightness last
  expect(lightWords({ type: "light", module: "fader", index: 2, colour: "#ffffff" }, five(W), five(W))).toEqual({ text: "Fader 2 Light: colour" }); // back where it began
  expect(lightWords({ type: "light", module: "fader", index: 2, brightness: 10 }, five(W), five(W))).toEqual({ text: "Fader 2 Light: brightness 10" });
  expect(lightWords({ type: "light", module: "fader", index: 2, colour: "#ffffff", effect: "static" }, five(W), five(W))).toEqual({ text: "Fader 2 Light: colour, effect" });
});

test("a light step on every Light of a Module says so; its colours are those of the lowest Light whose colour changed", () => {
  expect(lightWords({ type: "light", module: "fader", colour: "#00ff00" }, put(five(W), 0, { colour: "#00ff00" }), five({ ...W, colour: "#00ff00" })))
    .toEqual({ text: "Fader module Lights: colour", from: "#ffffff", to: "#00ff00" }); // Fader 1 is the lowest that changed
  expect(lightWords({ type: "light", module: "knob", effect: "wave" }, three(W), three({ ...W, effect: "wave" }))).toEqual({ text: "Knob module Lights: effect wave" });
});

test("a light step on a later Module begins with its Module name", () => {
  expect(lightWords({ type: "light", module: "base2", effect: "off" }, [W], [{ ...W, effect: "off" }]).text).toBe("base2 Base Light: effect off");
  expect(lightWords({ type: "light", module: "knob2", brightness: 6 }, three(W), three({ ...W, brightness: 6 })).text).toBe("knob2 Knob module Lights: brightness 6");
  expect(lightWords({ type: "light", module: "fader2", index: 2, colour: "#ff8800" }, five(W), put(five(W), 2, { colour: "#ff8800" })).text).toBe("fader2 Fader 2 Light: colour");
});

test("a screen step says the Module and what differs from where the step began, each with its value: the brightness, a Key module's void, or both", () => {
  const was = { brightness: 40, void: "black" as const };
  expect(screenWords({ type: "screen", module: "key", brightness: 60 }, was, { ...was, brightness: 60 })).toEqual({ text: "Key module Screen: brightness 60" });
  expect(screenWords({ type: "screen", module: "dial", brightness: 60 }, { brightness: 40 }, { brightness: 60 }).text).toBe("Dial module Screen: brightness 60");
  expect(screenWords({ type: "screen", module: "key2", brightness: 60 }, was, { ...was, brightness: 60 }).text).toBe("key2 Key module Screen: brightness 60");
  expect(screenWords({ type: "screen", module: "key", void: "shown" }, was, { ...was, void: "shown" })).toEqual({ text: "Key module Screen: void shown" });
  expect(screenWords({ type: "screen", module: "key", void: "black" }, { ...was, void: "shown" }, was).text).toBe("Key module Screen: void black");
  expect(screenWords({ type: "screen", module: "key2", void: "shown" }, was, { ...was, void: "shown" }).text).toBe("key2 Key module Screen: void shown");
  // both in one write, or one after the other in a gesture: brightness first, each with its value as it is now
  expect(screenWords({ type: "screen", module: "key", brightness: 60, void: "shown" }, was, { brightness: 60, void: "shown" }).text).toBe("Key module Screen: brightness 60, void shown");
  expect(screenWords({ type: "screen", module: "key", void: "shown" }, was, { brightness: 60, void: "shown" }).text).toBe("Key module Screen: brightness 60, void shown");
  // a write of both that changes one names the one that changed
  expect(screenWords({ type: "screen", module: "key", brightness: 40, void: "shown" }, was, { ...was, void: "shown" }).text).toBe("Key module Screen: void shown");
  // a gesture back where it began: what its last write carries
  expect(screenWords({ type: "screen", module: "key", brightness: 40 }, was, was).text).toBe("Key module Screen: brightness 40");
  expect(screenWords({ type: "screen", module: "key", brightness: 40, void: "black" }, was, was).text).toBe("Key module Screen: brightness 40, void black");
});

test("an image step says which picture, and whether it was set or cleared", () => {
  expect(imageWords({ type: "image", module: "key", index: 7 }, false)).toEqual({ text: "Key 7: image set" });
  expect(imageWords({ type: "image", module: "key", index: 7 }, true).text).toBe("Key 7: image cleared");
  expect(imageWords({ type: "image", module: "key", panel: true }, false).text).toBe("Whole-panel image set");
  expect(imageWords({ type: "image", module: "key", panel: true }, true).text).toBe("Whole-panel image cleared");
  expect(imageWords({ type: "image", module: "dial" }, false).text).toBe("Dial image set");
  expect(imageWords({ type: "image", module: "dial" }, true).text).toBe("Dial image cleared");
  expect(imageWords({ type: "image", module: "key2", index: 7 }, false).text).toBe("key2 Key 7: image set");
  expect(imageWords({ type: "image", module: "key2", panel: true }, true).text).toBe("key2 Whole-panel image cleared");
  expect(imageWords({ type: "image", module: "dial2" }, false).text).toBe("dial2 Dial image set");
});

test("a nudge step says the Key and where its image is now", () => {
  expect(nudgeWords({ type: "nudge", module: "key", index: 7, x: 2, y: -1 })).toEqual({ text: "Key 7: nudged to 2, -1" });
  expect(nudgeWords({ type: "nudge", module: "key2", index: 7, x: 0, y: 0 }).text).toBe("key2 Key 7: nudged to 0, 0");
});

test("a Place in words", () => {
  expect(["key:3", "fader:2", "knob:0", "dial", "base", "key2:3", "dial2", "base2"].map(placeWords))
    .toEqual(["Key 3", "Fader 2", "Knob 0", "Dial", "Base", "key2 Key 3", "dial2 Dial", "base2 Base"]);
  expect(["roller:1", "roller2:0"].map(placeWords)).toEqual(["Roller 1", "roller2 Roller 0"]); // a roller is a Place too
  expect(["knob:0.2", "base.14", "fader2:3.7", "base2.0"].map(placeWords)).toEqual(["Knob 0 LED 2", "Base LED 14", "fader2 Fader 3 LED 7", "base2 Base LED 0"]); // and so is an LED
});

test("a Placement placed, moved, removed, or given new settings, with a colour setting's before and after", () => {
  const p = (places: string[], settings = {}) => ({ id: "p1", applet: "clock", places, settings, pinned: false });
  expect(placementWords("Clock", undefined, p(["key:3"]))).toEqual({ text: "Placed Clock on Key 3" });
  expect(placementWords("Solid", undefined, p(["fader:0", "key:8", "key:3"])).text).toBe("Placed Solid on Key 3 +2");
  expect(placementWords("Clock", undefined, p(["key2:3"])).text).toBe("Placed Clock on key2 Key 3");
  expect(placementWords("Clock", p(["key:3"]), p(["key:4"]))).toEqual({ text: "Clock on Key 4: moved" }); // where it now is
  expect(placementWords("Clock", p(["key:3"]), p(["key:5", "key:3", "key:4"])).text).toBe("Clock on Key 3 +2: moved"); // grown from one Key to three
  expect(placementWords("Clock", p(["key:3"]), p(["dial2"])).text).toBe("Clock on dial2 Dial: moved");
  expect(placementWords("Clock", p(["key:3"]), undefined)).toEqual({ text: "Removed Clock from Key 3" });
  expect(placementWords("Drift", p(["key:1", "key:0", "key:2"]), undefined).text).toBe("Removed Drift from Key 0 +2");
  expect(placementWords("Drift", p(["dial"]), undefined).text).toBe("Removed Drift from Dial"); // two Drifts removed read as two
  const spec: Record<string, SettingSpec> = { size: { type: "number", label: "Size" }, colour: { type: "colour", label: "Colour" }, pressed: { type: "colour", label: "While pressed" } };
  expect(placementWords("Solid", p(["key:3"], { colour: "#ff0000" }), p(["key:3"], { colour: "#0000ff" }), spec)).toEqual({ text: "Solid on Key 3: settings", from: "#ff0000", to: "#0000ff" });
  expect(placementWords("Solid", p(["key:3"], { colour: "#ff0000" }), p(["key:3"], { colour: "#ff0000", pressed: "#00ff00" }), spec)).toEqual({ text: "Solid on Key 3: settings" }); // unset before, and the Applet gives no default: no colours
  // A colour the Placement did not hold is the setting's default: the first change from it shows both, and so does a change back to it.
  const withDefault: Record<string, SettingSpec> = { colour: { type: "colour", label: "Colour", default: "#7fd4ff" } };
  expect(placementWords("Tally", p(["key:3"]), p(["key:3"], { colour: "#0000ff" }), withDefault)).toEqual({ text: "Tally on Key 3: settings", from: "#7fd4ff", to: "#0000ff" });
  expect(placementWords("Tally", p(["key:3"], { colour: "#0000ff" }), p(["key:3"]), withDefault)).toEqual({ text: "Tally on Key 3: settings", from: "#0000ff", to: "#7fd4ff" });
  expect(placementWords("Tally", p(["key:3"]), p(["key:3"], { colour: "#7fd4ff" }), withDefault)).toEqual({ text: "Tally on Key 3: settings" }); // the default, now set: the same colour
  expect(placementWords("Solid", p(["key:3"], { size: 1 }), p(["key:3"], { size: 2 }), spec)).toEqual({ text: "Solid on Key 3: settings" });
  // The first colour setting, in the Applet's own order, that differs.
  expect(placementWords("Solid", p(["key:3"], { pressed: "#000001", colour: "#ff0000" }), p(["key:3"], { pressed: "#000002", colour: "#ff0000" }), spec))
    .toEqual({ text: "Solid on Key 3: settings", from: "#000001", to: "#000002" });
  expect(placementWords("Solid", p(["key:3"], { colour: "#ff0000" }), p(["key:3"], { colour: "#0000ff" }))).toEqual({ text: "Solid on Key 3: settings" }); // an Applet not listed: no colours
});

test("a Preset load says the Preset's name, and never Preset twice", () => {
  expect(presetWords("Night")).toEqual({ text: "Loaded Preset Night" });
  expect(presetWords("Preset 3").text).toBe("Loaded Preset 3");
});
