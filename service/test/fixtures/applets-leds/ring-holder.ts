// Test fixture: holds one Knob, plays green on each LED of its ring, and logs every LED that is taken from it or given back.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Ring Holder",
  description: "Green on each LED of its Knob's ring; says when one is taken or given back.",
  places: { knobs: { min: 1, max: 1 } },
  start(ctx) {
    const knob = ctx.knobs[0];
    ctx.log(`leds ${knob.light.leds.map((l) => `${l.place}${l.own ? "" : " (taken)"}`).join(", ")}; of its own ${ctx.leds.length}`);
    for (const led of knob.light.leds) {
      led.play("#00ff00");
      led.on("own", (own) => ctx.log(`${led.place} own ${own} (${led.own})`));
    }
    knob.on("down", () => { for (const led of knob.light.leds) led.clear(); ctx.log("cleared"); });
    ctx.log("started");
  },
});
