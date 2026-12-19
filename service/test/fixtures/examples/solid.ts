// Test fixture, an example with a built-in's id: it is left out, and the built-in solid stays.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Solid example",
  description: "Never listed: a built-in has its name.",
  places: { keys: { min: 1, max: 15 } },
  settings: {},
  start() {},
});
