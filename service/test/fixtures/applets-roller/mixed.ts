// Test fixture: holds any of rollers, Knobs and the Dial, and logs every turn by what turned: `roller:1 turn -1`, `knob:0 turn 1`,
// `dial turn 1`. A test that turns a roller beside a held Knob or Dial reads here that only the roller heard it.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Mixed",
  description: "Logs each turn of its rollers, Knobs and Dial.",
  places: { rollers: { min: 0, max: 2 }, knobs: { min: 0, max: 3 }, dial: "optional" },
  start(ctx) {
    ctx.log("started");
    for (const r of ctx.rollers) r.on("turn", (clicks) => ctx.log(`${r.module}:${r.index} turn ${clicks}`));
    for (const k of ctx.knobs) k.on("turn", (clicks) => ctx.log(`${k.module}:${k.index} turn ${clicks}`));
    ctx.dial?.on("turn", (clicks) => ctx.log(`dial turn ${clicks}`));
  },
});
