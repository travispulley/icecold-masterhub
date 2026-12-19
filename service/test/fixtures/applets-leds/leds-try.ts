// Test fixture: on the LEDs it holds, in order: a plain colour; a blink that begins at the call; then each thing an Applet
// can get wrong, whose TypeError it catches and logs. `started` when it is through.
import { defineApplet, type Timeline } from "masterhub";

const BLINK: Timeline = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };

export default defineApplet({
  name: "LEDs Try",
  description: "A plain colour, a loop from now, and every mistake.",
  places: { leds: { min: 2, max: 2 } },
  start(ctx) {
    const [steady, now] = ctx.leds;
    steady.play("#FF0000");
    ctx.log(`now ${ctx.clock.now()}`);
    now.play(BLINK, { from: "now", phase: 65535 });
    const bad: [string, () => void][] = [
      ["period 0", () => steady.play({ period: 0, keyframes: [{ at: 0, colour: "#000000", fade: false }] })],
      ["no keyframes", () => steady.play({ period: 0 } as never)],
      ["a colour name", () => steady.play("red")],
      ["a phase too far", () => steady.play(BLINK, { phase: 65536 })],
      ["a phase that is no whole number", () => steady.play(BLINK, { phase: 1.5 })],
      ["a from that is neither", () => steady.play(BLINK, { from: "then" as never })],
      ["an event it has not", () => steady.on("down" as never, () => {})],
    ];
    for (const [what, f] of bad) {
      try { f(); ctx.log(`${what}: taken`); } catch (e) { ctx.log(`${what}: ${(e as Error).name}: ${(e as Error).message}`); }
    }
    ctx.log("started");
  },
});
