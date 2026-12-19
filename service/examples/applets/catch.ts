// Catch: a reaction game. One Key lights; press it before it goes out, and the next comes sooner. A miss, or a press on a Key
// that is not lit, ends the round: every Key shows the score, the one that ended it in red. Any press starts again.
// Places: 4 to 15 Keys, any shape, and the Dial if you like: it shows the score and the best as you play.
// Shows how to: run a game from timers; pick at random; show and clear one Key at a time; use a Place only when it is given;
// keep a round's state in one place, so it starts and ends cleanly.
// Try it: place it on all 15 Keys and the Dial, and press any Key to start.
import { DIAL_SCREEN, defineApplet, draw, KEY_PICTURE, type Key, type Pixels } from "masterhub";

const FASTER = 0.92; // each catch leaves the next Key lit for this much of the time the last one had
const SHORTEST_MS = 300; // but never less than this (or the first time, if that is less)
const PAUSE_MS = 250; // dark between a catch and the next Key
const SETTLE_MS = 800; // presses are ignored this long after a round ends, so a late press does not hide the score

const { width: KW, height: KH } = KEY_PICTURE, { width: DW, height: DH } = DIAL_SCREEN;
const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#000000"/>${body}</svg>`;
const text = (x: number, y: number, size: number, fill: string, words: string | number) =>
  `<text x="${x}" y="${y}" font-family="sans-serif" font-weight="bold" font-size="${size}" fill="${fill}" text-anchor="middle">${words}</text>`;

export default defineApplet({
  name: "Catch",
  description: "A reaction game: press the Key that lights before it goes out. The Dial, if it has it, keeps the score.",
  places: { keys: { min: 4, max: 15, shape: "any" }, dial: "optional" },
  settings: {
    colour: { type: "colour", label: "Colour", default: "#40c0ff" },
    lit: { type: "number", label: "The first Key stays lit for (seconds)", default: 1.5, min: 0.2, max: 10 },
  },
  async start(ctx) {
    const { colour } = ctx.settings;
    // Drawn once: the lit Key (a soft disc), and every other Key in play (a faint ring, so you see where the game is).
    const [target, board] = await Promise.all([
      draw.svg(svg(KW, KH, `<defs><radialGradient id="g"><stop offset="0.6" stop-color="${colour}"/><stop offset="1" stop-color="${colour}" stop-opacity="0"/></radialGradient></defs>`
        + `<circle cx="36" cy="36" r="32" fill="url(#g)"/>`), KW, KH),
      draw.svg(svg(KW, KH, `<circle cx="36" cy="36" r="24" fill="none" stroke="${colour}" stroke-opacity="0.6" stroke-width="3"/>`), KW, KH),
    ]);

    /** A round in play: its score, the Key lit (none in the pause after a catch), the one lit last, and how long the next stays lit. */
    let round: { score: number; lit?: Key; last?: Key; litMs: number } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined; // the one thing the game waits for: the lit Key going out, or the next
    let best = 0, ended = -Infinity, drawing = 0;
    const shortest = Math.min(SHORTEST_MS, ctx.settings.lit * 1000);

    /** The Dial, when the Placement has it: the score as you play, and the best. The newest draw wins. */
    async function dial(score: number | undefined): Promise<void> {
      if (!ctx.dial) return;
      const n = ++drawing;
      const px = await draw.svg(svg(DW, DH, (score === undefined ? text(120, 128, 26, "#b0b0b0", "press a Key") : text(120, 150, 96, "#ffffff", score))
        + text(120, 200, 22, "#909090", `best ${best}`)), DW, DH);
      if (n === drawing) ctx.dial.show(px);
    }

    /** Lights a Key at random (never the one just lit) and waits for it to go out. */
    function light(): void {
      if (!round) return;
      const others = ctx.keys.filter((k) => k !== round!.last);
      const key = others[Math.floor(Math.random() * others.length)];
      round.lit = round.last = key;
      key.show(target);
      timer = setTimeout(() => void end(key), round.litMs); // missed
    }

    function begin(): void {
      round = { score: 0, litMs: ctx.settings.lit * 1000 };
      for (const key of ctx.keys) key.show(board);
      void dial(0);
      timer = setTimeout(light, PAUSE_MS);
    }

    /** The round is over: every Key shows the score, the Key that ended it in red. */
    async function end(at: Key): Promise<void> {
      clearTimeout(timer);
      const score = round!.score;
      round = undefined;
      ended = performance.now();
      best = Math.max(best, score);
      void dial(score);
      const [white, red] = await Promise.all(["#ffffff", "#ff5040"].map((fill) => draw.svg(svg(KW, KH, text(36, 50, 40, fill, score)), KW, KH)));
      if (round) return; // a new round began meanwhile
      for (const key of ctx.keys) key.show(key === at ? red : white);
    }

    for (const key of ctx.keys) {
      key.on("down", () => {
        if (!round) {
          if (performance.now() - ended >= SETTLE_MS) begin();
        } else if (key === round.lit) { // caught: the next comes sooner
          clearTimeout(timer);
          round.score++;
          round.lit = undefined;
          round.litMs = Math.max(shortest, round.litMs * FASTER);
          key.show(board);
          void dial(round.score);
          timer = setTimeout(light, PAUSE_MS);
        } else if (round.lit) void end(key); // a press in the pause after a catch is let go
      });
    }

    /** No round, and every Key back to the hand-set look: at the start, and when the Key module goes away mid-round. */
    function rest(): void {
      clearTimeout(timer);
      round = undefined;
      for (const key of ctx.keys) key.clear();
      void dial(undefined);
    }
    ctx.keys[0].on("present", (present) => { if (!present && round) rest(); });
    ctx.onStop(() => clearTimeout(timer));
    rest();
  },
});
