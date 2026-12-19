// Tally: one Key that counts its presses and shows the count. Hold it for a second to set it back to 0.
// Places: one Key.
// Shows how to: tell a press from a hold with `down`, `up` and a timer; leave alone the `up` of a Key that was already down
// when it started; keep what it remembers in a file of its own under ctx.configDir, written one save at a time, and let the
// last save finish in onStop.
// Try it: place it on any Key and press it a few times. Hold it to set it back to 0. Restart it: the count is still there.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { defineApplet, draw, KEY_PICTURE } from "masterhub";

const K = KEY_PICTURE.width; // a Key picture is square

/** The Key as SVG: the count; while the Key is held, inverted, with a hint that holding on sets it back to 0. */
function picture(count: number, held: boolean, colour: string): string {
  const n = String(count), size = Math.min(46, Math.floor(100 / n.length));
  const [ground, ink] = held ? [colour, "#000000"] : ["#000000", colour];
  const hint = held ? `<text x="${K / 2}" y="63" font-size="13">hold: 0</text>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${K}" height="${K}" viewBox="0 0 ${K} ${K}"><rect width="${K}" height="${K}" fill="${ground}"/>`
    + `<g font-family="sans-serif" font-weight="bold" text-anchor="middle" fill="${ink}"><text x="${K / 2}" y="${((held ? 30 : 36) + size * 0.36).toFixed(1)}" font-size="${size}">${n}</text>${hint}</g></svg>`;
}

export default defineApplet({
  name: "Tally",
  description: "One Key counts its presses. Hold it to set it back to 0. The count is kept across restarts.",
  places: { keys: { min: 1, max: 1 } },
  settings: {
    colour: { type: "colour", label: "Colour", default: "#7fd4ff" },
    // At most ten seconds: it becomes a wait, and any Client can fill in a setting.
    hold: { type: "number", label: "Hold to set back to 0 (seconds)", default: 1, min: 0.2, max: 10, step: 0.1 },
  },
  async start(ctx) {
    const key = ctx.keys[0];
    const { colour, hold } = ctx.settings;
    // A file of its own, named by its Key (never by a setting: any Client can fill those in) so two Tallies keep two counts.
    // It lies outside applets/: the Service watches that folder, and a file written there would restart the Placement.
    const file = ctx.configDir === undefined ? undefined : join(ctx.configDir, "tally", `key-${key.index}.json`);
    if (!file) ctx.log("the Service has no configuration folder: the count starts at 0 at every start");

    let count = 0;
    if (file) {
      try {
        const kept = JSON.parse(await readFile(file, "utf8")).count;
        if (Number.isSafeInteger(kept) && kept >= 0) count = kept;
        else ctx.log(`${file} holds no count: starting from 0`);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") ctx.log(`cannot read ${file}: ${(e as Error).message}`);
      }
    }

    // One save at a time, in order, each written whole to a new file and renamed over the old, so a stop half-way through
    // never leaves half a file. onStop waits for the last (the stop functions get 200 ms).
    let saving = Promise.resolve();
    const save = () => {
      if (!file) return;
      const text = `${JSON.stringify({ count })}\n`;
      saving = saving.then(async () => {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(`${file}.new`, text);
        await rename(`${file}.new`, file);
      }).catch((e: Error) => ctx.log(`cannot save the count: ${e.message}`));
    };
    ctx.onStop(() => saving);

    let drawing = 0; // the newest draw: one that finishes after a newer one began is not shown
    const show = async (held = false) => {
      const n = ++drawing, px = await draw.svg(picture(count, held, colour), K, K);
      if (n === drawing) key.show(px);
    };

    // A press counts when the Key comes up; a hold counts nothing, and sets it back to 0 once `hold` seconds have passed.
    // `pressed` says this run saw the Key go down: a Key already down at the start (or pressed while the count was read)
    // comes up without one, and that is no press.
    let pressed = false, holding: ReturnType<typeof setTimeout> | undefined;
    key.on("down", () => {
      pressed = true;
      holding = setTimeout(() => { holding = undefined; pressed = false; count = 0; save(); void show(); }, hold * 1000);
      void show(true);
    });
    key.on("up", () => {
      if (!pressed) return;
      pressed = false;
      clearTimeout(holding);
      count++;
      save();
      void show();
    });
    ctx.onStop(() => clearTimeout(holding));
    await show();
  },
});
