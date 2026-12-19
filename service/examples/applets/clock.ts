// Clock: the time on the Dial Screen, or across a row of Keys.
// Places: the Dial, or 1 to 5 Keys in a row (five show HH:MM, one character a Key), or both.
// Shows how to: draw text and shapes with draw.svg; wait with a timer for the next second or minute rather than run on frame
// ticks, since nothing moves in between; give each Key a picture of its own, sent only when it changes, and the Dial one
// picture; work with whichever of its Places the person gives it.
// Try it: place it on the Dial. Then place it again on the top row of Keys (Keys 0 to 4).
import { DIAL_SCREEN, defineApplet, draw, KEY_PICTURE } from "masterhub";

const { width: W, height: H } = DIAL_SCREEN;
const K = KEY_PICTURE.width; // a Key picture is square

/** What each of n Keys in a row shows, line by line: one character a Key across five; fewer Keys take more each. */
const ACROSS: Record<number, (hh: string, mm: string) => string[][]> = {
  1: (hh, mm) => [[hh, mm]],
  2: (hh, mm) => [[hh], [mm]],
  3: (hh, mm) => [[hh], [":"], [mm]],
  4: (hh, mm) => [[hh[0]], [hh[1]], [mm[0]], [mm[1]]],
  5: (hh, mm) => [[hh[0]], [hh[1]], [":"], [mm[0]], [mm[1]]],
};

/** An SVG `w` x `h` over black. draw.svg leaves clear what the SVG does not cover, so the black makes the picture opaque. */
const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#000000"/>${body}</svg>`;

/** Lines of text centred on (cx, cy). A glyph's middle sits about 0.36 of the font size above its baseline. */
function text(lines: string[], cx: number, cy: number, size: number, colour: string): string {
  const lead = size * 1.05, top = cy - ((lines.length - 1) * lead) / 2;
  const each = lines.map((l, i) => `<text x="${cx}" y="${(top + i * lead + size * 0.36).toFixed(1)}" font-size="${size}">${l}</text>`);
  return `<g font-family="sans-serif" font-weight="bold" text-anchor="middle" fill="${colour}">${each.join("")}</g>`;
}

/** The analogue face: twelve marks, the hands, and the second hand when `seconds`. */
function analogue(t: Date, seconds: boolean, colour: string): string {
  const s = t.getSeconds(), m = t.getMinutes() + (seconds ? s / 60 : 0), h = (t.getHours() % 12) + m / 60;
  const marks = Array.from({ length: 12 }, (_, i) =>
    `<line x1="120" y1="${i % 3 === 0 ? 10 : 16}" x2="120" y2="28" stroke-width="${i % 3 === 0 ? 6 : 3}" transform="rotate(${i * 30} 120 120)"/>`);
  const hand = (degrees: number, length: number, width: number) =>
    `<line x1="120" y1="${120 + length * 0.15}" x2="120" y2="${120 - length}" stroke-width="${width}" stroke-linecap="round" transform="rotate(${degrees.toFixed(2)} 120 120)"/>`;
  return `<g stroke="${colour}" fill="${colour}">${marks.join("")}${hand(h * 30, 56, 9)}${hand(m * 6, 86, 6)}${seconds ? hand(s * 6, 96, 2) : ""}<circle cx="120" cy="120" r="7"/></g>`;
}

export default defineApplet({
  name: "Clock",
  description: "The time on the Dial Screen, analogue or digital, or across a row of Keys: five Keys show HH:MM.",
  places: { keys: { min: 0, max: 5, shape: "row" }, dial: "optional" },
  settings: {
    face: { type: "choice", label: "Dial face", options: ["analogue", "digital"], default: "analogue" },
    hours24: { type: "toggle", label: "24-hour", default: true },
    seconds: { type: "toggle", label: "Seconds on the Dial", default: true },
    colour: { type: "colour", label: "Colour", default: "#f0f0f0" },
  },
  start(ctx) {
    const { face, hours24, colour } = ctx.settings;
    const seconds = ctx.settings.seconds && ctx.dial !== undefined; // only the Dial shows them
    const across = ACROSS[ctx.keys.length]; // undefined with no Keys
    const sent: string[] = []; // what each Key shows now: a Key is sent a picture only when its own characters change
    let timer: ReturnType<typeof setTimeout> | undefined, stopped = false;

    async function paint(): Promise<void> {
      const t = new Date(), hour = t.getHours();
      const hh = hours24 ? String(hour).padStart(2, "0") : String(hour % 12 || 12).padStart(2, " ");
      const mm = String(t.getMinutes()).padStart(2, "0");
      const cells = across?.(hh, mm) ?? [];
      await Promise.all(ctx.keys.map(async (key, i) => {
        const lines = cells[i], said = lines.join("\n");
        if (sent[i] === said) return;
        const size = lines.length > 1 ? 30 : lines[0].length > 1 ? 38 : 60;
        key.show(await draw.svg(svg(K, K, text(lines, K / 2, K / 2, size, colour)), K, K));
        sent[i] = said;
      }));
      if (!ctx.dial) return;
      const body = face === "digital"
        ? text([`${hh.trim()}:${mm}`], W / 2, H / 2 - 8, 64, colour)
          + (hours24 ? "" : text([hour < 12 ? "am" : "pm"], W / 2, H / 2 - 62, 24, colour))
          + (seconds ? text([String(t.getSeconds()).padStart(2, "0")], W / 2, H / 2 + 50, 26, colour) : "")
        : analogue(t, seconds, colour);
      ctx.dial.show(await draw.svg(svg(W, H, body), W, H));
    }

    // Drawn now, then again just after each whole second (or minute, with no seconds shown): a timer, not frame ticks, since
    // nothing changes in between. Every time zone is a whole number of minutes from UTC, so a whole minute of Date.now() is
    // a whole minute on the clock too.
    async function tick(): Promise<void> {
      await paint().catch((e) => ctx.log(`cannot draw the time: ${e instanceof Error ? e.message : String(e)}`));
      if (stopped) return;
      const unit = seconds ? 1000 : 60_000;
      timer = setTimeout(() => void tick(), unit - (Date.now() % unit) + 20);
    }
    ctx.onStop(() => { stopped = true; clearTimeout(timer); });
    void tick();
  },
});
