// Ripple: pressing one of its Keys sends a soft ring outwards from that Key across every Ripple Placement, fading as it goes.
// The Placement whose Key was pressed tells the others where and when on channel `ripple`, and each draws the same ring on its
// own Keys from the shared clock, so the ring crosses from one Placement to the next as if they were one. The worked example
// in README.md.
import { defineApplet } from "masterhub";

/** A ring: where it began (the centre of the pressed Key's window, in Key Screen pixels) and when (on the shared clock). */
interface Ring { x: number; y: number; at: number }

const SPEED = 0.4; // px per ms: a ring's radius is SPEED × (now − at)
const LASTS_MS = 1300; // 520 px by then, past the corner of the Key Screen farthest from any Key; it has faded to nothing
const HALF_BAND = 14; // px either side of the ring's middle: a soft band about 28 px wide, black inside and outside it
const COLOUR = [160, 224, 255]; // pale blue, at the ring's middle while it is new
const MOST = 12; // rings drawn at once; a newer one drops the oldest

/** How strong a ring is `off` px from its middle: 1 there, falling smoothly (a raised cosine) to 0 at the band's edges. */
const band = (off: number) => (off >= HALF_BAND ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * off) / HALF_BAND));

/** Whether a message heard on the channel is a ring. Any Applet may send on it, so nothing is taken on trust. */
const isRing = (m: unknown): m is Ring =>
  typeof m === "object" && m !== null && ["x", "y", "at"].every((k) => Number.isFinite((m as Record<string, unknown>)[k]));

export default defineApplet({
  name: "Ripple",
  description: "A press sends a ring outwards from its Key, across every Ripple Placement.",
  places: { keys: { min: 1, max: 15, shape: "any" } },
  start(ctx) {
    const surface = ctx.surface!; // it always holds a Key
    const channel = ctx.channel("ripple");
    let rings: Ring[] = [];
    let stopFrames: (() => void) | undefined;

    /** A ring to draw, from now until it is LASTS_MS old; one that is not within that of the clock is left out. */
    const begin = (ring: Ring) => {
      if (Math.abs(ctx.clock.now() - ring.at) >= LASTS_MS) return;
      rings.push(ring);
      if (rings.length > MOST) rings.shift();
      stopFrames ??= ctx.frames(frame);
    };

    /**
     * On each frame tick while there are rings: every ring over black, in its own Key windows only, each fading evenly from
     * full strength at its start to nothing at LASTS_MS; then, with none left, nothing.
     */
    function frame(now: number): void {
      rings = rings.filter((r) => now - r.at < LASTS_MS);
      if (rings.length === 0) {
        stopFrames?.();
        stopFrames = undefined;
        surface.clear(); // the hand-set look shows again
        return;
      }
      const drawn = rings.map((r) => {
        const age = Math.max(0, now - r.at);
        return { x: r.x, y: r.y, radius: SPEED * age, strength: 1 - age / LASTS_MS };
      });
      const { width, height } = surface;
      const data = new Uint8Array(width * height * 3); // black
      for (const key of ctx.keys) {
        const w = key.inSurface; // only what falls in a Key window is shown, so only that is drawn
        for (let y = w.y; y < w.y + w.height; y++) {
          for (let x = w.x; x < w.x + w.width; x++) {
            const sx = surface.x + x, sy = surface.y + y; // in Key Screen pixels, as the rings are
            let glow = 0;
            for (const r of drawn) {
              const off = Math.abs(Math.sqrt((sx - r.x) ** 2 + (sy - r.y) ** 2) - r.radius);
              if (off < HALF_BAND) glow = Math.max(glow, band(off) * r.strength);
            }
            if (glow === 0) continue;
            const o = (y * width + x) * 3;
            data[o] = COLOUR[0] * glow; data[o + 1] = COLOUR[1] * glow; data[o + 2] = COLOUR[2] * glow;
          }
        }
      }
      surface.show({ data, width, height });
    }

    channel.on((msg) => { if (isRing(msg)) begin(msg); }); // what the other Ripple Placements send
    for (const key of ctx.keys) {
      key.on("down", () => {
        const w = key.window;
        const ring = { x: w.x + w.width / 2, y: w.y + w.height / 2, at: ctx.clock.now() };
        channel.send(ring); // to every other Placement listening, never back to this one
        begin(ring);
      });
    }
  },
});
