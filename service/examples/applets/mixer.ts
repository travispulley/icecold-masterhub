// Mixer: three Knobs mix a colour for a Base's Light: hue, saturation and brightness, in the order the Placement lists the
// Knobs. Each Knob's ring shows its own part, and a press on a Knob puts its part back to the starting colour's.
// Places: 3 Knobs and a Base; and one Key, if you like, which shows the colour and, while held, its #rrggbb. The Knobs are
// usually the three of one Knob module, but any three will do, and so will any Base: `knob:0 knob:1 knob2:0 base2`.
// Shows how to: count Clicks from `turn`; use a Knob's press; drive Places on three Modules from one Placement; set a
// Base's Light; take an optional Place when the person gives it.
// Try it: place it on the three Knobs and the Base and turn them. Then add a Key to the Placement and hold it.
import { defineApplet, draw, KEY_PICTURE, type LightControl } from "masterhub";

const K = KEY_PICTURE.width; // a Key picture is square
/** How far one Click moves each part: hue in degrees (it wraps round), saturation and brightness from 0 to 1. */
const STEP = [6, 0.04, 0.04];

/** `#rrggbb` from hue (degrees), saturation and value (0 to 1). */
function hsv(h: number, s: number, v: number): string {
  const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return `#${[f(5), f(3), f(1)].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** Hue (degrees), saturation and value (0 to 1) of `#rrggbb`. */
function toHsv(hex: string): number[] {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, max === 0 ? 0 : d / max, max];
}

export default defineApplet({
  name: "Mixer",
  description: "The three Knobs mix the colour of the Base's Light: hue, saturation and brightness. Press a Knob to put its part back. With a Key, hold it to read the colour.",
  places: { knobs: { min: 3, max: 3 }, base: true, keys: { min: 0, max: 1 } },
  settings: {
    colour: { type: "colour", label: "Starting colour", default: "#ff8800" },
  },
  start(ctx) {
    const first = toHsv(ctx.settings.colour);
    const part = [...first]; // hue, saturation, value now
    const key = ctx.keys[0]; // undefined unless the person gave it a Key
    const sent = new Map<LightControl, string>(); // what each Light was last set to: one not changed is not set again

    const light = (l: LightControl, colour: string) => {
      if (sent.get(l) === colour) return;
      sent.set(l, colour);
      l.set({ colour, effect: "static" }); // static: a Knob's hand-set Effect is off until someone sets one
    };

    let drawing = 0; // the newest draw: one that finishes after a newer one began is not shown
    async function showKey(colour: string): Promise<void> {
      if (!key) return;
      const n = ++drawing;
      if (!key.down) return key.show(draw.solid(colour, K, K)); // at rest, a swatch
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));
      const ink = 0.3 * r + 0.59 * g + 0.11 * b > 140 ? "#000000" : "#ffffff"; // dark text on a light colour, light on a dark
      const px = await draw.svg(`<svg xmlns="http://www.w3.org/2000/svg" width="${K}" height="${K}"><rect width="${K}" height="${K}" fill="${colour}"/>`
        + `<text x="${K / 2}" y="${K / 2 + 5}" font-family="sans-serif" font-weight="bold" font-size="14" text-anchor="middle" fill="${ink}">${colour}</text></svg>`, K, K);
      if (n === drawing) key.show(px);
    }

    /** Every Light from the parts now: the Base the mix, and each Knob's ring its own part alone. */
    function update(): void {
      const [h, s, v] = part, mixed = hsv(h, s, v);
      light(ctx.base!.light, mixed);
      const rings = [hsv(h, 1, 1), hsv(h, s, 1), hsv(0, 0, v)]; // the pure hue; the hue at this saturation; white at this brightness
      ctx.knobs.forEach((knob, i) => light(knob.light, rings[i]));
      void showKey(mixed);
    }

    ctx.knobs.forEach((knob, i) => {
      knob.on("turn", (clicks) => {
        part[i] = i === 0 ? (part[0] + clicks * STEP[0] + 360) % 360 : Math.min(1, Math.max(0, part[i] + clicks * STEP[i]));
        update();
      });
      knob.on("down", () => { part[i] = first[i]; update(); });
    });
    key?.on("down", update);
    key?.on("up", update);
    update();
  },
});
