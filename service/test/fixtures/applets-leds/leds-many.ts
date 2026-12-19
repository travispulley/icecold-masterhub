// Test fixture: plays a Timeline of its own on each LED it holds: the 17th distinct one on a Module is refused.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "LEDs Many",
  description: "A different Timeline on every LED it holds.",
  places: { leds: { min: 1, max: 22 } },
  start(ctx) {
    ctx.leds.forEach((led, i) => led.play({ period: 100 + i, keyframes: [{ at: 0, colour: "#00ff00", fade: false }] }));
    ctx.log("started");
  },
});
