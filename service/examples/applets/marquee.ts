// Marquee: a line of text scrolling across the Keys.
// Places: 1 to 15 Keys in a block.
// Shows how to: draw the text once (draw.svg) and move its pixels on each frame, never drawing an SVG thirty times a second;
// use the Surface and each Key's inSurface; line up with other Placements by drawing in Screen pixels on the shared clock, as
// Drift does; escape a text setting before it goes into SVG; rest the frame ticks while the Key module is away.
// Try it: place it on the top row of Keys. Then place another on the middle row with other text, or split the top row into two
// Marquees with the same text: they scroll as one line.
import { defineApplet, draw, KEY_SCREEN } from "masterhub";

const STRIP = 72; // the height the text is drawn in: one Key slot, centred on each row of Keys
const SIZE = 52; // the font size, in px
const GAP = 2 * SIZE; // from the end of the text to its next start
const LONGEST = 200; // characters drawn; the rest is left out
const FRAME_MS = 50; // 20 frames a second, as Drift: smooth enough, and each frame is a whole Key Screen picture to send

/** Text as it goes into SVG: the control characters XML does not allow left out (a setting may hold any), the rest escaped. */
const escape = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * The text drawn once, in the colour over black, as RGB rows `period` px long: the text, then the gap. Only the font knows how
 * wide the text is, so it is drawn on a strip wider than any text of its length could be and measured by its last inked column.
 * Undefined when there is nothing to draw.
 */
async function strip(text: string, colour: string): Promise<{ rgb: Uint8Array; period: number } | undefined> {
  const wide = text.length * SIZE + SIZE;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="${STRIP}" viewBox="0 0 ${wide} ${STRIP}">`
    + `<text x="0" y="${STRIP / 2 + SIZE * 0.35}" font-family="sans-serif" font-weight="bold" font-size="${SIZE}" fill="${colour}">${escape(text)}</text></svg>`;
  const { data } = await draw.svg(svg, wide, STRIP); // RGBA, clear where there is no text
  let last = -1;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) last = Math.max(last, ((i - 3) / 4) % wide);
  if (last < 0) return undefined;
  const period = last + 1 + GAP;
  const rgb = new Uint8Array(period * STRIP * 3); // black
  for (let y = 0; y < STRIP; y++) {
    for (let x = 0; x <= last; x++) {
      const s = (y * wide + x) * 4, d = (y * period + x) * 3, a = data[s + 3] / 255;
      rgb[d] = data[s] * a; rgb[d + 1] = data[s + 1] * a; rgb[d + 2] = data[s + 2] * a; // laid over black
    }
  }
  return { rgb, period };
}

export default defineApplet({
  name: "Marquee",
  description: "A line of text scrolling across its Keys. Marquees side by side with the same text scroll as one line.",
  places: { keys: { min: 1, max: 15, shape: "block" } },
  settings: {
    text: { type: "text", label: "Text", default: "Hello from your MasterHub" },
    colour: { type: "colour", label: "Colour", default: "#ffd060" },
    speed: { type: "number", label: "Speed (pixels a second)", default: 60, min: 10, max: 400 },
  },
  async start(ctx) {
    const surface = ctx.surface!; // it always holds a Key
    const { colour, speed } = ctx.settings;
    let drawn: Awaited<ReturnType<typeof strip>>;
    try {
      drawn = await strip(ctx.settings.text.slice(0, LONGEST), colour);
    } catch (e) {
      return ctx.log(`cannot draw the text: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!drawn) return; // no text: nothing is shown, and the hand-set look shows through
    const { rgb, period } = drawn;

    /**
     * One frame: in each Key window, the strip as it stands at this step of the shared clock. The strip column a Screen pixel
     * shows depends only on its Screen position and the clock, so every Marquee with the same text draws the same column there.
     * Each lower row of Keys carries on where the row above leaves off, as the lines of a page do.
     */
    let last = -1;
    function frame(now: number): void {
      const step = Math.floor(now / FRAME_MS);
      if (step === last) return;
      last = step;
      const shift = Math.floor((step * FRAME_MS * speed) / 1000); // how far the text has moved, the same in every Marquee
      const { width, height } = surface;
      const out = new Uint8Array(width * height * 3); // black; only the Key windows are filled, as only they show
      for (const key of ctx.keys) {
        const w = key.inSurface, top = Math.round(key.window.y + key.window.height / 2 - STRIP / 2); // the strip's top, in Screen pixels
        for (let y = w.y; y < w.y + w.height; y++) {
          const row = surface.y + y - top;
          if (row < 0 || row >= STRIP) continue;
          // Whole runs of the strip copied at once: up to the strip's end, then on from its start.
          for (let x = w.x; x < w.x + w.width; ) {
            const col = mod(surface.x + x + shift + key.row * KEY_SCREEN.width, period);
            const n = Math.min(period - col, w.x + w.width - x);
            out.set(rgb.subarray((row * period + col) * 3, (row * period + col + n) * 3), (y * width + x) * 3);
            x += n;
          }
        }
      }
      surface.show({ data: out, width, height });
    }

    // While the Key module is away nothing can be seen, so the ticks rest; the line is a function of the clock, so it comes
    // back where it would have been.
    let stopFrames = ctx.keys[0].present ? ctx.frames(frame) : undefined;
    ctx.keys[0].on("present", (present) => {
      stopFrames?.();
      stopFrames = present ? ctx.frames(frame) : undefined;
    });
  },
});
