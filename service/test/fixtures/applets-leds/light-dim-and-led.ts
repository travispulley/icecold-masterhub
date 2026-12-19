// Test fixture: holds a Base, sets its Light (its brightness too) and plays on one LED of it.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Light dim and LED",
  description: "A Light at a brightness of its own, and one LED of it.",
  places: { base: true },
  start(ctx) {
    const base = ctx.base!;
    base.light.set({ colour: "#0000ff", effect: "wave", brightness: 6 });
    base.light.leds[1].play("#00ff00");
    ctx.log("started");
  },
});
