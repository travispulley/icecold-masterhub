// Preset dial: the Dial Screen shows the name of the Preset last loaded, with a dot beneath it once anything has changed since.
// Turning the Dial steps through the filled slots and shows the one turned to; pressing it then loads that one; left alone for
// `returnAfter` seconds it shows the current one again. A press with nothing turned to does nothing, so a Dial pressed by
// accident never drops what changed since the last load. Meant to be Pinned, so it stays through every Preset it loads.
import { DIAL_SCREEN, defineApplet, draw } from "masterhub";

const { width: W, height: H } = DIAL_SCREEN;

/** Text as it goes into SVG: the control characters XML does not allow left out (a Preset name may hold any), the rest escaped. */
const escape = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A name as one line, or two split at the space nearest its middle once it is long; and a font size its longest line fits at. */
function layout(name: string): { lines: string[]; size: number } {
  let lines = [name];
  const spaces = [...name.matchAll(/ /g)].map((m) => m.index);
  if (name.length > 14 && spaces.length > 0) {
    const at = spaces.reduce((a, b) => (Math.abs(b - name.length / 2) < Math.abs(a - name.length / 2) ? b : a));
    lines = [name.slice(0, at), name.slice(at + 1)];
  }
  const longest = Math.max(...lines.map((l) => l.length));
  return { lines, size: Math.min(44, Math.floor(210 / (0.58 * Math.max(1, longest)))) }; // a glyph is about 0.58 of the size wide
}

/** The Dial Screen as SVG: the name, centred, over black; beneath it a dot, the words "press to load", or nothing. */
function picture(name: string, below: "dot" | "press" | null): string {
  const { lines, size } = layout(name);
  const lead = size * 1.15, top = H / 2 - ((lines.length - 1) * lead) / 2;
  const text = lines.map((l, i) => `<text x="${W / 2}" y="${(top + i * lead + size * 0.35).toFixed(1)}" font-size="${size}">${escape(l)}</text>`).join("");
  const mark = below === "dot" ? `<circle cx="${W / 2}" cy="${H / 2 + 58}" r="6"/>`
    : below === "press" ? `<text x="${W / 2}" y="${H / 2 + 64}" font-size="18" fill="#9a9a9a">press to load</text>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#000000"/>`
    + `<g font-family="sans-serif" text-anchor="middle" fill="#ffffff">${text}${mark}</g></svg>`;
}

/** The filled slot one Click from `from` (none: before the first, or after the last), wrapping round. */
function step(filled: number[], from: number | null, clicks: 1 | -1): number {
  if (clicks > 0) return filled.find((s) => from === null || s > from) ?? filled[0];
  return filled.findLast((s) => from === null || s < from) ?? filled[filled.length - 1];
}

export default defineApplet({
  name: "Preset dial",
  description: "The Dial shows the Preset last loaded. Turn it to choose another Preset, then press to load it. Meant to be Pinned.",
  places: { dial: true },
  settings: {
    // At most a minute: setTimeout takes a delay over 2^31 - 1 ms (about 24.8 days) as 1 ms.
    returnAfter: { type: "number", label: "Back to the current Preset after (seconds)", default: 3, min: 0.1, max: 60 },
  },
  start(ctx) {
    const dial = ctx.dial!; // it always holds the Dial
    const presets = ctx.presets;
    let turnedTo: number | null = null; // the slot a turn shows, until a press or returnAfter
    let back: ReturnType<typeof setTimeout> | undefined;
    let drawing = 0; // the newest draw: one that finishes after a newer one began is not shown

    /** Draws what is to be shown now: the slot turned to, else the Preset last loaded. */
    async function redraw(): Promise<void> {
      const n = ++drawing;
      const list = presets.list(), now = presets.current();
      const svg = turnedTo !== null
        ? picture(list[turnedTo]?.name ?? "", "press")
        : now.slot === null || !list[now.slot] ? picture("No Preset", null) : picture(list[now.slot]!.name, now.changed ? "dot" : null);
      const px = await draw.svg(svg, W, H);
      if (n === drawing) dial.show(px);
    }
    const show = () => void redraw().catch((e) => ctx.log(`cannot draw the Dial: ${e instanceof Error ? e.message : String(e)}`));

    /** Back to the current one. */
    const settle = () => { clearTimeout(back); back = undefined; turnedTo = null; };

    dial.on("turn", (clicks) => {
      const filled = presets.list().flatMap((p, slot) => (p ? [slot] : []));
      if (filled.length === 0) return;
      turnedTo = step(filled, turnedTo ?? presets.current().slot, clicks);
      clearTimeout(back);
      back = setTimeout(() => { settle(); show(); }, ctx.settings.returnAfter * 1000);
      show();
    });
    dial.on("down", () => {
      const slot = turnedTo;
      if (slot === null) return; // at rest: nothing chosen. A turn that stops on the current one does load it again.
      settle();
      // Once it is in force the presets event redraws; a load of the one current with nothing changed since is no event.
      presets.load(slot).then(show, (e: Error) => { ctx.log(`cannot load Preset ${slot + 1}: ${e.message}`); show(); });
    });
    presets.on(() => {
      if (turnedTo !== null && !presets.list()[turnedTo]) settle(); // the slot turned to was cleared
      show();
    });
    ctx.onStop(() => clearTimeout(back));
    show();
  },
});
