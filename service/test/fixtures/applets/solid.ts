// Test fixture: one colour on every Place it holds, another on its Keys while any of them is down. With `mode: "surface"` the
// Keys show one picture across the Surface; `right` colours that picture's right half, so each Key shows its own part of it.
import { defineApplet, draw } from "masterhub";

export default defineApplet({
  name: "Solid",
  description: "One colour on every Key, the Dial and every Light; another on the Keys while one is down.",
  places: { keys: { min: 0, max: 15, shape: "any" }, faders: { min: 0, max: 5 }, knobs: { min: 0, max: 3 }, dial: "optional", base: "optional" },
  settings: {
    colour: { type: "colour", label: "Colour", default: "#ff0000" },
    pressed: { type: "colour", label: "While pressed" },
    mode: { type: "choice", label: "Keys", options: ["key", "surface"], default: "key" },
    right: { type: "colour", label: "Right half of the Surface" },
  },
  start(ctx) {
    const { colour, pressed, mode, right } = ctx.settings;
    /** The Surface picture: all `c`, its right half (from the middle column on) in `right` when that is set. */
    const surface = (c: string, width: number, height: number) => {
      const px = draw.solid(c, width, height);
      if (right === undefined) return px;
      const r = draw.solid(right, 1, 1).data;
      for (let y = 0; y < height; y++) for (let x = Math.ceil(width / 2); x < width; x++) px.data.set(r, (y * width + x) * 4);
      return px;
    };
    const showKeys = () => {
      const c = pressed !== undefined && ctx.keys.some((k) => k.down) ? pressed : colour;
      if (mode === "surface" && ctx.surface) ctx.surface.show(surface(c, ctx.surface.width, ctx.surface.height));
      else for (const k of ctx.keys) k.show(draw.solid(c, 72, 72));
    };
    for (const k of ctx.keys) { k.on("down", showKeys); k.on("up", showKeys); }
    showKeys();
    ctx.dial?.show(draw.solid(colour, 240, 240));
    for (const p of [...ctx.faders, ...ctx.knobs, ...(ctx.base ? [ctx.base] : [])]) p.light.set({ colour, effect: "static" });
    ctx.log("started");
  },
});
