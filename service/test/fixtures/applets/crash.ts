// Test fixture: logs `started`, shows its colour on its Keys, then throws inside a timer `after` ms later (default 0). Each
// start is one `started` line, so a test can count the restarts and time them.
import { defineApplet, draw } from "masterhub";

export default defineApplet({
  name: "Crash",
  description: "Throws a moment after it starts.",
  places: { keys: { min: 1, max: 15 } },
  settings: { after: { type: "number", label: "Throws after (ms)", min: 0, default: 0 } },
  start(ctx) {
    ctx.log("started");
    for (const k of ctx.keys) k.show(draw.solid("#0000ff", 72, 72));
    setTimeout(() => { throw new Error(`crash: thrown ${ctx.settings.after} ms after the start`); }, ctx.settings.after);
  },
});
