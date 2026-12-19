// Preset keys: a Key for each Preset slot. Key n shows slot n's Preset name (a dimmed "empty" for an empty slot) and marks
// the Preset last loaded or saved, with a dot once anything has changed since; a press loads that slot's Preset.
// Places: 1 to 6 Keys; the first in reading order is slot 1, the next slot 2, and so on.
// Shows how to: read the Presets with ctx.presets (`list`, `current`, `on`) and load one (`load`); handle a load the Service
// refuses; see why an Applet that loads Presets is meant to be Pinned.
// Try it: save a Preset or two from the Bench, then place it on the bottom row of Keys (10 to 14), Pinned, and press them.
//
// Why Pinned: a Preset holds an Arrangement, and loading one stops every unpinned Placement it does not hold. Unpinned,
// Preset keys would be stopped by the first load of a Preset saved without it, its own press among them (the promise of
// that load then never settles). Pinned, it stays through every load.
import { defineApplet, draw, KEY_PICTURE } from "masterhub";

const K = KEY_PICTURE.width; // a Key picture is square

/** Text as it goes into SVG: the control characters XML does not allow left out (a Preset name may hold any), the rest escaped. */
const escape = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A name as one line, or two split at the space nearest its middle once it is long, each cut to 10 characters. */
function lines(name: string): string[] {
  const spaces = [...name.matchAll(/ /g)].map((m) => m.index);
  if (name.length <= 7 || spaces.length === 0) return [name.length > 10 ? `${name.slice(0, 9)}…` : name];
  const at = spaces.reduce((a, b) => (Math.abs(b - name.length / 2) < Math.abs(a - name.length / 2) ? b : a));
  return [name.slice(0, at), name.slice(at + 1)].map((l) => (l.length > 10 ? `${l.slice(0, 9)}…` : l));
}

/** One Key as SVG: the slot's number in the corner, the name (or "empty"), and for the current Preset a bar, and a dot once changed. */
function picture(slot: number, name: string | null, current: boolean, changed: boolean, colour: string): string {
  const text = name === null ? ["empty"] : lines(name);
  const size = Math.min(18, Math.floor(64 / (0.58 * Math.max(...text.map((l) => l.length))))), lead = size * 1.1;
  const top = 38 - ((text.length - 1) * lead) / 2;
  const ink = name === null ? "#707070" : current ? colour : "#ffffff"; // dimmed, but no darker than a dark Key can show
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${K}" height="${K}" viewBox="0 0 ${K} ${K}"><rect width="${K}" height="${K}" fill="#000000"/>`
    + `<g font-family="sans-serif" text-anchor="middle"><text x="8" y="14" font-size="12" text-anchor="start" fill="#909090">${slot + 1}</text>`
    + text.map((l, i) => `<text x="${K / 2}" y="${(top + i * lead + size * 0.36).toFixed(1)}" font-size="${size}" font-weight="bold" fill="${ink}">${escape(l)}</text>`).join("")
    + `</g>${current ? `<rect x="6" y="${K - 9}" width="${K - 12}" height="5" fill="${colour}"/>` : ""}${current && changed ? `<circle cx="${K - 10}" cy="10" r="4" fill="${colour}"/>` : ""}</svg>`;
}

export default defineApplet({
  name: "Preset keys",
  description: "A Key for each Preset slot: it shows the Preset's name, marks the current one, and loads it when pressed. Meant to be Pinned.",
  places: { keys: { min: 1, max: 6 } },
  settings: {
    colour: { type: "colour", label: "Colour of the current Preset", default: "#4fc3f7" },
  },
  start(ctx) {
    const { presets } = ctx;
    const sent: string[] = []; // what each Key shows now: a Key is drawn and sent only when its own look changes
    const drawing: number[] = []; // each Key's newest draw: one that finishes after a newer one began is not shown

    async function paint(): Promise<void> {
      const list = presets.list(), now = presets.current();
      await Promise.all(ctx.keys.map(async (key, slot) => {
        const svg = picture(slot, list[slot]?.name ?? null, now.slot === slot, now.changed, ctx.settings.colour);
        if (sent[slot] === svg) return;
        sent[slot] = svg;
        const n = (drawing[slot] = (drawing[slot] ?? 0) + 1), px = await draw.svg(svg, K, K);
        if (n === drawing[slot]) key.show(px);
      }));
    }
    const repaint = () => void paint().catch((e) => ctx.log(`cannot draw: ${e instanceof Error ? e.message : String(e)}`));

    ctx.keys.forEach((key, slot) => {
      key.on("down", () => {
        // Once the load is in force, presets.on hears of it and the Keys are drawn again. A load can be refused (an empty
        // slot: "preset 3 is empty"); a refusal that nothing catches is an unhandled rejection, which crashes the Placement.
        presets.load(slot).catch((e: Error) => ctx.log(`cannot load Preset ${slot + 1}: ${e.message}`));
      });
    });
    presets.on(repaint);
    repaint();
  },
});
