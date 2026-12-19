// Test fixture: logs what reaches it. `count <n>` per Key press, `at <v>` per Fader move, `present <kind> <bool>` when a
// Module of its Places comes or goes, and `stopped` from its onStop function.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Count",
  description: "Counts presses of its Keys.",
  places: { keys: { min: 1, max: 15 }, faders: { min: 0, max: 5 } },
  start(ctx) {
    let n = 0;
    for (const k of ctx.keys) k.on("down", () => ctx.log(`count ${++n}`));
    for (const f of ctx.faders) f.on("move", (at) => ctx.log(`at ${at}`));
    // Every Place of a kind changes together, so one line per kind and change.
    const present = new Map<string, boolean>();
    const watch = (kind: string, place: { present: boolean; on(event: "present", fn: (present: boolean) => void): void }) => {
      present.set(kind, place.present);
      place.on("present", (p) => {
        if (present.get(kind) === p) return;
        present.set(kind, p);
        ctx.log(`present ${kind} ${p}`);
      });
    };
    for (const k of ctx.keys) watch("key", k);
    for (const f of ctx.faders) watch("fader", f);
    ctx.onStop(() => ctx.log("stopped"));
  },
});
