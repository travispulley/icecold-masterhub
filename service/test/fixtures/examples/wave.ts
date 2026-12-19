// Test fixture, an example: logs where it was loaded from at its start, and each of its Keys that goes down.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Wave",
  description: "Logs where it was loaded from, and each of its Keys that goes down.",
  places: { keys: { min: 1, max: 15 } },
  settings: {},
  start(ctx) {
    ctx.log(`wave started from ${import.meta.dir}`);
    for (const k of ctx.keys) k.on("down", () => ctx.log(`wave down ${k.index}`));
  },
});
