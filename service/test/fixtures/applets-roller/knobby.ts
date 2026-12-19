// Test fixture: holds Knobs, and nothing else; logs the turn and press of each, so a test can tell a roller never reaches it.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Knobby",
  description: "Logs each turn and press of its Knobs.",
  places: { knobs: { min: 1, max: 3 } },
  start(ctx) {
    ctx.log("started");
    for (const k of ctx.knobs) {
      k.on("turn", (clicks) => ctx.log(`${k.module}:${k.index} turn ${clicks}`));
      k.on("down", () => ctx.log(`${k.module}:${k.index} down`));
    }
  },
});
