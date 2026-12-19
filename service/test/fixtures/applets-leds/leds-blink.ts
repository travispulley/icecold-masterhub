// Test fixture: holds LEDs by their own Places and plays one blink on each, each a tenth of a second further along the loop.
// It logs what it was told of each LED, as JSON, then `started`; and each LED's Module coming or going, with `each`.
import { defineApplet, type Timeline } from "masterhub";

const BLINK: Timeline = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };

export default defineApplet({
  name: "LEDs Blink",
  description: "A blink on every LED it holds, a tenth of a second apart.",
  places: { leds: { min: 1, max: 22 } },
  start(ctx) {
    ctx.leds.forEach((led, i) => {
      const { place, module, light, index, x, y, present, each, own } = led;
      ctx.log(JSON.stringify({ place, module, light, index, x, y, present, each, own }));
      led.play(BLINK, { phase: 100 * i });
      led.on("present", (present) => ctx.log(`${led.place} present ${present} each ${led.each}`));
    });
    ctx.log("started");
  },
});
