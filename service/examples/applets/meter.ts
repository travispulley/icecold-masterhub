// Meter: a live graph of this machine across the Keys: processor use, memory in use, or the load average. The newest sample is
// at the right, and its figure is written small in the top right-hand corner.
// Places: 1 to 15 Keys in a block.
// Shows how to: read the system with Node's os module; sample on a timer and draw only when a sample arrives, with no frame
// ticks; draw raw pixels on a Surface of any size, and lay a small picture over them.
// Try it: place it on the bottom row of Keys showing processor use, then start something busy and watch the graph climb.
import os from "node:os";
import { defineApplet, draw, type Pixels } from "masterhub";

const SHOWS = ["processor use", "memory in use", "load average"] as const;
const BAR = 4; // px per sample
const FIGURE = { width: 72, height: 18 }; // the figure's picture: one Key slot wide

/** Processor time so far, summed over every processor, in ms: busy, and in all. */
function times(): { busy: number; all: number } {
  let busy = 0, all = 0;
  for (const { times: t } of os.cpus()) {
    const sum = t.user + t.nice + t.sys + t.idle + t.irq;
    busy += sum - t.idle;
    all += sum;
  }
  return { busy, all };
}

/** The figure, light with a dark edge so it reads over the graph, right-aligned on a clear picture. */
function figure(text: string): Promise<Pixels> {
  const { width: w, height: h } = FIGURE;
  return draw.svg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`
    + `<text x="${w - 2}" y="${h - 4}" text-anchor="end" font-family="sans-serif" font-weight="bold" font-size="14" fill="#f0f0f0"`
    + ` stroke="#000000" stroke-width="3" paint-order="stroke">${text}</text></svg>`, w, h);
}

export default defineApplet({
  name: "Meter",
  description: "A live graph of this machine across its Keys: processor use, memory in use, or the load average.",
  places: { keys: { min: 1, max: 15, shape: "block" } },
  settings: {
    show: { type: "choice", label: "Show", options: [...SHOWS], default: "processor use" },
    every: { type: "number", label: "A sample every (seconds)", default: 1, min: 0.1, max: 600 }, // a wait, so it has a max
    colour: { type: "colour", label: "Colour", default: "#50c8ff" },
  },
  start(ctx) {
    const surface = ctx.surface!; // it always holds a Key
    const { show, every, colour } = ctx.settings;
    const rgb = [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));
    const history: number[] = []; // 0 to 1, oldest first: as many as there are bars across the Surface
    const corner = ctx.keys.filter((k) => k.row === ctx.keys[0].row).at(-1)!.inSurface; // the top right-hand Key's window
    let before = times();
    let timer: ReturnType<typeof setTimeout> | undefined, stopped = false, said = false;

    /** One sample: how full the graph is, 0 to 1, and its figure as words. */
    function sample(): { level: number; text: string } {
      if (show === "memory in use") {
        const used = 1 - os.freemem() / os.totalmem();
        return { level: used, text: `mem ${Math.round(used * 100)}%` };
      }
      if (show === "load average") { // a load as high as there are processors fills the graph
        const load = os.loadavg()[0];
        return { level: Math.min(1, load / os.availableParallelism()), text: `load ${load.toFixed(2)}` };
      }
      const now = times(), all = now.all - before.all, used = all > 0 ? (now.busy - before.busy) / all : 0;
      before = now;
      return { level: used, text: `cpu ${Math.round(used * 100)}%` };
    }

    /** The graph over black, in the Key windows only: a bar per sample, the newest at the right, its top edge brighter. */
    function graph(text: Pixels): Pixels {
      const { width, height } = surface;
      const data = new Uint8Array(width * height * 3);
      for (const key of ctx.keys) {
        const w = key.inSurface;
        for (let x = w.x; x < w.x + w.width; x++) {
          const level = history[history.length - 1 - Math.floor((width - 1 - x) / BAR)];
          if (level === undefined) continue;
          const top = height - Math.round(level * height);
          for (let y = Math.max(w.y, top); y < w.y + w.height; y++) {
            const shade = y - top < 2 ? 1 : 0.6, o = (y * width + x) * 3;
            data[o] = rgb[0] * shade; data[o + 1] = rgb[1] * shade; data[o + 2] = rgb[2] * shade;
          }
        }
      }
      // The figure laid over the graph by its alpha, in the top right-hand Key's window: 8 px down from its top edge and 8 px in from its right.
      const fx = corner.x + corner.width - 8 - FIGURE.width, fy = corner.y + 8;
      for (let y = 0; y < FIGURE.height; y++) {
        for (let x = 0; x < FIGURE.width; x++) {
          const s = (y * FIGURE.width + x) * 4, a = text.data[s + 3] / 255, o = ((fy + y) * width + fx + x) * 3;
          if (a === 0) continue;
          for (let c = 0; c < 3; c++) data[o + c] = data[o + c] * (1 - a) + text.data[s + c] * a;
        }
      }
      return { data, width, height };
    }

    /** A sample, drawn, and the next one `every` seconds after. Nothing is drawn between samples: nothing changes then. */
    async function tick(): Promise<void> {
      const { level, text } = sample();
      history.push(level);
      if (history.length > Math.ceil(surface.width / BAR)) history.shift();
      try {
        const px = graph(await figure(text));
        if (!stopped) surface.show(px);
      } catch (e) {
        if (!said) ctx.log(`cannot draw the figure: ${e instanceof Error ? e.message : String(e)}`); // once, not every sample
        said = true;
      }
      if (!stopped) timer = setTimeout(() => void tick(), every * 1000);
    }

    ctx.onStop(() => { stopped = true; clearTimeout(timer); });
    // The first processor sample needs a span of time to measure, so the first sample comes a second after the start, or
    // sooner when `every` is shorter; then every `every`.
    timer = setTimeout(() => void tick(), Math.min(every, 1) * 1000);
  },
});
