// Test fixture: loops for ever, so its Worker never answers again: at the top of start (`at: "start"`), or on the first Key
// down (`at: "press"`, the default; it logs `started` first).
import { defineApplet } from "masterhub";

/** Never returns, and never lets the Worker take another message. */
function forever(): void {
  for (;;) { /* stuck */ }
}

export default defineApplet({
  name: "Stuck",
  description: "Loops for ever, at its start or on a press.",
  places: { keys: { min: 1, max: 15 } },
  settings: { at: { type: "choice", label: "Loops", options: ["start", "press"], default: "press" } },
  start(ctx) {
    if (ctx.settings.at === "start") forever();
    for (const k of ctx.keys) k.on("down", forever);
    ctx.log("started");
  },
});
