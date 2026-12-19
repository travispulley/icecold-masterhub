// Test fixture: says where it is. At its start `places <json>`: each of its Places as ctx gives it, with the Module it is on.
// Then a line for everything it hears, naming the Place by its Module: `key2:3 down`, `fader2:1 at 63`, `knob:0 turn 1`,
// `dial2 down`, `present fader2 false`. A Fader that moves gets a green Light, so a test can see which Module it reached.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Where",
  description: "Logs the Module of each of its Places, and everything it hears, by Place.",
  places: { keys: { min: 0, max: 15 }, faders: { min: 0, max: 10 }, knobs: { min: 0, max: 6 }, dial: "optional", base: "optional" },
  start(ctx) {
    ctx.log(`places ${JSON.stringify({
      keys: ctx.keys.map((k) => `${k.module}:${k.index}`), faders: ctx.faders.map((f) => `${f.module}:${f.index}`),
      knobs: ctx.knobs.map((k) => `${k.module}:${k.index}`), dial: ctx.dial?.module ?? null, base: ctx.base?.module ?? null,
    })}`);
    const seen = new Map<string, boolean>();
    const watch = (place: { module: string; present: boolean; on(event: "present", fn: (present: boolean) => void): void }) => {
      seen.set(place.module, place.present);
      place.on("present", (p) => {
        if (seen.get(place.module) === p) return; // one line per Module and change, however many of its Places are held
        seen.set(place.module, p);
        ctx.log(`present ${place.module} ${p}`);
      });
    };
    for (const k of ctx.keys) {
      watch(k);
      k.on("down", () => ctx.log(`${k.module}:${k.index} down`));
      k.on("up", () => ctx.log(`${k.module}:${k.index} up`));
    }
    for (const f of ctx.faders) {
      watch(f);
      f.on("move", (at) => { ctx.log(`${f.module}:${f.index} at ${at}`); f.light.set({ colour: "#00ff00", effect: "static" }); });
    }
    for (const k of ctx.knobs) {
      watch(k);
      k.on("turn", (clicks) => ctx.log(`${k.module}:${k.index} turn ${clicks}`));
      k.on("down", () => ctx.log(`${k.module}:${k.index} down`));
    }
    if (ctx.dial) {
      const d = ctx.dial;
      watch(d);
      d.on("turn", (clicks) => ctx.log(`${d.module} turn ${clicks}`));
      d.on("down", () => ctx.log(`${d.module} down`));
    }
    if (ctx.base) watch(ctx.base);
  },
});
