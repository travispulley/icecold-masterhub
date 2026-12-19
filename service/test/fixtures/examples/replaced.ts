// Test fixture, an example that one of the person's own replaces when their folder has a replaced.ts.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Replaced example",
  description: "Listed until an Applet of the person's own takes its name.",
  places: { keys: { min: 1, max: 15 } },
  settings: {},
  start(ctx) {
    ctx.log("the example replaced");
  },
});
