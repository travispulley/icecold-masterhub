// What an Applet says of itself, and a Placement's settings, checked. Pure: no Service, no Worker.
import { expect, test } from "bun:test";
import { checkDefinition, checkSettings, type SettingSpec } from "../src/applets/definitions";

const spec: Record<string, SettingSpec> = {
  colour: { type: "colour", label: "Colour", default: "#ff0000" },
  size: { type: "number", label: "Size", min: 1, max: 10 },
  mode: { type: "choice", label: "Mode", options: ["key", "surface"], default: "key" },
  title: { type: "text", label: "Title" },
  on: { type: "toggle", label: "On" },
  picture: { type: "picture", label: "Picture" },
};
const SHA = "9f2c".padEnd(64, "0");

test("checkSettings accepts no settings at all, and every type with a value that fits", () => {
  expect(checkSettings(spec, {})).toEqual({});
  const all = { colour: "#00ff00", size: 10, mode: "surface", title: "hi", on: false, picture: { file: SHA } };
  expect(checkSettings(spec, all)).toEqual(all);
});

test("checkSettings refuses an unknown key and a value of the wrong type, naming the setting", () => {
  expect(checkSettings(spec, { nope: 1 })).toContain("nope");
  expect(checkSettings(spec, { colour: 5 })).toContain("colour");
  expect(checkSettings(spec, { colour: "#12" })).toContain("colour");
  expect(checkSettings(spec, { mode: "dial" })).toContain("mode");
  expect(checkSettings(spec, { size: 0 })).toContain("size");
  expect(checkSettings(spec, { size: 11 })).toContain("size");
  expect(checkSettings(spec, { on: "yes" })).toContain("on");
  expect(typeof checkSettings(spec, { title: 3 })).toBe("string");
  expect(typeof checkSettings(spec, null)).toBe("string");
  expect(typeof checkSettings(spec, [])).toBe("string");
});

test("a picture setting names an uploaded file by its hash, never a path", () => {
  expect(typeof checkSettings(spec, { picture: { file: "/etc/passwd" } })).toBe("string");
  expect(typeof checkSettings(spec, { picture: { file: "../" + SHA } })).toBe("string");
  expect(typeof checkSettings(spec, { picture: { file: SHA, path: "/tmp/x" } })).toBe("string");
  expect(typeof checkSettings(spec, { picture: SHA })).toBe("string");
});

const good = { name: "Solid", description: "One colour.", places: { keys: { min: 1, max: 15, shape: "any" }, base: "optional" }, settings: spec, start() {} };

test("checkDefinition gives back what an Applet says of itself, and only that", () => {
  expect(checkDefinition(good)).toEqual({ name: "Solid", description: "One colour.", places: { keys: { min: 1, max: 15, shape: "any" }, base: "optional" }, settings: spec });
  expect(checkDefinition({ name: "Bare", places: { dial: true } })).toEqual({ name: "Bare", description: "", places: { dial: true }, settings: {} });
});

test("checkDefinition refuses a missing name, places that allow no Place, and settings it cannot offer", () => {
  expect(checkDefinition({ ...good, name: undefined })).toContain("name");
  expect(checkDefinition({ ...good, name: "  " })).toContain("name");
  expect(checkDefinition({ ...good, places: {} })).toContain("places");
  expect(checkDefinition({ ...good, places: { keys: { min: 0, max: 0 }, dial: false } })).toContain("places");
  expect(checkDefinition({ ...good, places: { key: { min: 1, max: 1 } } })).toContain("key");
  expect(checkDefinition({ ...good, places: { keys: { min: 3, max: 2 } } })).toContain("keys");
  expect(checkDefinition({ ...good, places: { keys: { min: 1, max: 2, shape: "ring" } } })).toContain("shape");
  expect(checkDefinition({ ...good, settings: { x: { type: "file", label: "X" } } })).toContain("x");
  expect(checkDefinition({ ...good, settings: { x: { type: "choice", label: "X", options: ["a"], default: "b" } } })).toContain("x");
  expect(checkDefinition({ ...good, settings: { x: { type: "colour", label: "X", default: "red" } } })).toContain("x");
  expect(typeof checkDefinition(null)).toBe("string");
});
