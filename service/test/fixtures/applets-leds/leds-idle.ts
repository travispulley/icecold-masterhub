// Test fixture: holds one LED and plays nothing on it.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "LEDs Idle",
  description: "Holds an LED and leaves it alone.",
  places: { leds: { min: 1, max: 1 } },
  start(ctx) {
    ctx.log(`started on ${ctx.leds[0].place}, own ${ctx.leds[0].own}`);
  },
});
