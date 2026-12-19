// Level: each Fader's Light shows where its Fader is, from a low colour at the bottom to a high colour at the top. At the very
// bottom the Light is let go, and the hand-set Light shows.
// Places: 1 to 20 Faders, on one Fader module or on several.
// Shows how to: start from each Fader's `at` and follow its `move` events; mix two colours; keep to the Lighting budget by
// setting a Light only when its colour really changes; give a Light back to the hand-set look with light.clear(); hold Faders
// of more than one Fader module in one Placement with nothing written for it, since each Fader carries its own Light.
// Try it: place it on all five Faders and slide them, slowly, then fast, then right down. With a second Fader module, place
// one Level on the Faders of both.
import { defineApplet, type Fader } from "masterhub";

/** `#rrggbb` as red, green and blue, each 0 to 255. */
const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
/** The colour `t` of the way from `a` to `b` (t from 0 to 1): each of red, green and blue mixed in that proportion. */
const mix = (a: number[], b: number[], t: number) => `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;

export default defineApplet({
  name: "Level",
  description: "Each Fader's Light shows where its Fader is: the low colour at the bottom, the high colour at the top. Right at the bottom the hand-set Light shows.",
  places: { faders: { min: 1, max: 20 } }, // four Fader modules' worth: a Placement may take its Faders from several
  settings: {
    low: { type: "colour", label: "Low colour", default: "#0050ff" },
    high: { type: "colour", label: "High colour", default: "#ff3000" },
  },
  start(ctx) {
    const low = channels(ctx.settings.low), high = channels(ctx.settings.high);
    const lit = new Map<Fader, string | null>(); // the colour each Light was last set to; null once let go

    /**
     * A Fader's Light for its position. A quick slide sends a move for nearly every step, and a Module takes 10 Lighting reports
     * a second for all its Lights, so a colour the Light already has is not sent again; past the budget, the Service keeps
     * only the newest. The Effect goes with every set: what a set leaves out is the hand-set Light's, not the last set's,
     * and the Service sends a Module only what differs from what it shows.
     */
    function follow(fader: Fader, at: number): void {
      const colour = at === 0 ? null : mix(low, high, at / 100);
      if (lit.get(fader) === colour) return;
      lit.set(fader, colour);
      if (colour === null) fader.light.clear();
      else fader.light.set({ colour, effect: "static" });
    }

    for (const fader of ctx.faders) {
      fader.on("move", (at) => follow(fader, at));
      follow(fader, fader.at); // where it is at the start
    }
  },
});
