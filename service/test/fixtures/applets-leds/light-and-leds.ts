// Test fixture: holds a Base and LEDs of it besides: sets the Light, and plays on one LED through each way to it.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Light and LEDs",
  description: "A Light, and LEDs of it by both ways.",
  places: { base: true, leds: { min: 0, max: 22 } },
  start(ctx) {
    const base = ctx.base!;
    base.light.set({ colour: "#0000ff", effect: "static" });
    ctx.log(`base leds ${base.light.leds.length}, taken ${base.light.leds.filter((l) => !l.own).map((l) => l.place).join(" ")}, own ${ctx.leds.map((l) => l.place).join(" ")}`);
    base.light.leds[1].play("#00ff00");
    for (const led of ctx.leds) led.play("#ff0000");
    ctx.log("started");
  },
});
