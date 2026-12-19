// Test fixture: holds one LED and asks, through the Worker's own channel to the Service, for LEDs it does not hold, and for
// things no LED plays. It logs `asked` when it has.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "LEDs Stray",
  description: "Asks for LEDs it does not hold.",
  places: { leds: { min: 1, max: 1 } },
  start(ctx) {
    const show = { timeline: "#ff0000", phase: 0, from: "epoch" };
    postMessage({ type: "led", place: "knob:2.2", show });
    postMessage({ type: "led", place: "knob:0", show });
    postMessage({ type: "led", place: "base.3", show: null });
    postMessage({ type: "led", place: 7, show });
    const own = ctx.leds[0].place;
    postMessage({ type: "led", place: own, show: { timeline: { period: 0, keyframes: [] }, phase: 0, from: "epoch" } });
    postMessage({ type: "led", place: own, show: { timeline: "#ff0000", phase: -1, from: "epoch" } });
    postMessage({ type: "led", place: own, show: { timeline: "#ff0000", phase: 0, from: "yesterday" } });
    postMessage({ type: "led", place: own, show: 5 });
    ctx.log("asked");
  },
});
