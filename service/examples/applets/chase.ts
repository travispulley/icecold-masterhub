// Chase: a dot that runs round the LEDs it holds, in the order the Placement lists them, with or without a fading tail.
// Places: 2 to 40 LEDs, of one Light or of several Modules (a Knob's ring, a Fader's track, some of a Base's edge).
// Shows how to: describe a look once as a Timeline and let the Modules play it by themselves; make one Timeline into a
// chase with a phase for each LED; stay in step across Modules with nothing written for it. Nothing runs in the Applet
// after its start: no timer, no frame ticks, and nothing is sent while the dot runs.
// Try it: place it on the three LEDs of a Knob's ring (knob:0.0, knob:0.1, knob:0.2), then on a whole track of a Fader.
// On a Module with the vendor firmware a single LED cannot be lit: each Light it has an LED on shows its colour, steady.
import { defineApplet, type Timeline } from "masterhub";

export default defineApplet({
  name: "Chase",
  description: "A dot that runs round the LEDs it holds, from one Timeline and a phase for each LED.",
  places: { leds: { min: 2, max: 40 } },
  settings: {
    colour: { type: "colour", label: "Colour", default: "#00a0ff" },
    lap: { type: "number", label: "One round (seconds)", default: 2, min: 0.5, max: 60 }, // a period is 65535 ms at most
    tail: { type: "toggle", label: "A fading tail", default: true },
  },
  start(ctx) {
    const { colour, tail } = ctx.settings;
    const n = ctx.leds.length, period = Math.round(ctx.settings.lap * 1000);
    // The dot: the colour for one LED's share of the lap, then dark; with a tail, fading to dark over two shares instead.
    // A keyframe lies under the period and after the one before it, whatever the numbers come to.
    const dark = Math.max(1, Math.min(period - 1, Math.floor(tail ? (2 * period) / n : period / n)));
    const dot: Timeline = { period, keyframes: [{ at: 0, colour, fade: false }, { at: dark, colour: "#000000", fade: tail }] };
    // Every LED plays the same loop from the same beginning (the Service's epoch, which is the default); LED i is shifted
    // so that its loop begins i shares into the lap. That is the whole chase.
    ctx.leds.forEach((led, i) => led.play(dot, { phase: (period - Math.floor((i * period) / n)) % period }));
  },
});
