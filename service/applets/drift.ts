// Drift: the slow, soft colour gradient the MasterHub showed while idle before there were Applets. Its hue drifts one full turn
// a minute and spans about a sixth of a turn across a Screen. It is drawn at Screen pixel positions on the shared clock, so
// separate Drift Placements line up as one picture. A first start of the Service places it on the 15 Keys and on the Dial.
import { DIAL_SCREEN, defineApplet, KEY_SCREEN, type Pixels, type Rect } from "masterhub";

// 256 hues at one soft saturation and value, so a pixel costs one lookup.
const PALETTE = (() => {
  const p = new Uint8Array(256 * 3);
  const [s, v] = [0.55, 0.6];
  for (let i = 0; i < 256; i++) {
    const h = (i / 256) * 6, f = h - Math.floor(h);
    const [a, b, c] = [v * (1 - s), v * (1 - s * f), v * (1 - s * (1 - f))];
    const [r, g, bl] = [[v, c, a], [b, v, a], [a, v, c], [a, b, v], [c, a, v], [v, a, b]][Math.floor(h) % 6];
    p.set([r * 255, g * 255, bl * 255].map(Math.round), i * 3);
  }
  return p;
})();

/** 20 frames a second: slow, soft motion needs no more, and each Key Screen frame is a whole Key Screen picture to send. */
const FRAME_MS = 50;

/**
 * The gradient over `rect` of a Screen of size `screen`, at `t` ms on the shared clock, as RGB. The hue turns once a minute;
 * across the Screen it spans about a sixth of a turn, and down it about a tenth. A pixel of a Screen at one time is the same
 * colour in every Placement.
 */
function gradient(rect: Rect, screen: { width: number; height: number }, t: number): Pixels {
  const { x: x0, y: y0, width, height } = rect;
  const data = new Uint8Array(width * height * 3);
  const turn = (t / 60_000) * 256; // one full turn a minute
  const dx = 40 / screen.width, dy = 24 / screen.height;
  let o = 0;
  for (let y = y0; y < y0 + height; y++) {
    const row = turn + y * dy;
    for (let x = x0; x < x0 + width; x++) {
      const i = (Math.floor(row + x * dx) & 255) * 3;
      data[o++] = PALETTE[i]; data[o++] = PALETTE[i + 1]; data[o++] = PALETTE[i + 2];
    }
  }
  return { data, width, height };
}

export default defineApplet({
  name: "Drift",
  description: "A slow, soft colour gradient, as the MasterHub showed while idle. Separate Drift Placements line up.",
  places: { keys: { min: 0, max: 15, shape: "block" }, dial: "optional" },
  start(ctx) {
    const dial: Rect = { x: 0, y: 0, ...DIAL_SCREEN };
    let drawn = -1; // the last FRAME_MS step of the clock drawn
    // On the frame ticks, whose clock is the same in every Placement, so every Drift draws the same instant.
    ctx.frames((now) => {
      const step = Math.floor(now / FRAME_MS);
      if (step === drawn) return;
      drawn = step;
      if (ctx.surface) ctx.surface.show(gradient(ctx.surface, KEY_SCREEN, now));
      ctx.dial?.show(gradient(dial, DIAL_SCREEN, now));
    });
  },
});
