// Test fixture: as much as it can, as fast as it can. Every millisecond a new colour on its Lights and a new picture on its
// Keys. With `bad` it goes past the API and posts raw Worker messages the host must drop: holding a Key, a picture of the
// wrong length for its first Key and a picture for a Key it does not hold; holding the Dial, a Key's picture for the Dial.
import { defineApplet, draw } from "masterhub";

export default defineApplet({
  name: "Flood",
  description: "Shows a new colour every millisecond.",
  places: { keys: { min: 0, max: 15 }, faders: { min: 0, max: 5 }, knobs: { min: 0, max: 3 }, dial: "optional", base: "optional" },
  settings: { bad: { type: "toggle", label: "Misbehave", default: false } },
  start(ctx) {
    let timer: ReturnType<typeof setInterval>;
    if (ctx.settings.bad) {
      const held = ctx.keys[0]?.index;
      const other = [...Array(15).keys()].find((i) => !ctx.keys.some((k) => k.index === i))!;
      const red = draw.solid("#ff0000", 72, 72);
      timer = setInterval(() => {
        if (held !== undefined) {
          postMessage({ type: "key", index: held, pixels: { data: new Uint8Array(10), width: 72, height: 72 } });
          postMessage({ type: "key", index: other, pixels: red });
        }
        if (ctx.dial) postMessage({ type: "dial", pixels: red }); // 72x72: not the Dial's size
      }, 1);
    } else {
      const lights = [...ctx.faders, ...ctx.knobs, ...(ctx.base ? [ctx.base] : [])];
      let n = 0;
      timer = setInterval(() => {
        n = (n + 0x050301) % 0x1000000;
        const colour = `#${n.toString(16).padStart(6, "0")}`;
        for (const l of lights) l.light.set({ colour });
        for (const k of ctx.keys) k.show(draw.solid(colour, 72, 72));
      }, 1);
    }
    ctx.onStop(() => clearInterval(timer));
  },
});
