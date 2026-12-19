// Test fixture: holds both rollers of a Roller module (or any two). At its start `rollers <json>`: each of its rollers as ctx
// gives it, with its Module, index and whether it is present. Then a line for everything it hears, by Place: `roller:1 turn -1`,
// `present roller false`. It holds no Knob, so a Knob's `down` or a Light is never in its way.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Rolls",
  description: "Logs each turn of its two rollers, and its Roller module coming and going.",
  places: { rollers: { min: 2, max: 2 } },
  start(ctx) {
    ctx.log(`rollers ${JSON.stringify(ctx.rollers.map((r) => ({ module: r.module, index: r.index, present: r.present })))}`);
    const seen = new Map<string, boolean>();
    for (const r of ctx.rollers) {
      seen.set(r.module, r.present);
      r.on("turn", (clicks) => ctx.log(`${r.module}:${r.index} turn ${clicks}`));
      r.on("present", (p) => {
        if (seen.get(r.module) === p) return; // one line per Module and change, however many of its rollers are held
        seen.set(r.module, p);
        ctx.log(`present ${r.module} ${p}`);
      });
    }
  },
});
