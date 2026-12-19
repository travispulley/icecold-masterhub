// The drawing kit an Applet uses inside its Worker: every picture comes back as RGBA Pixels of the size asked for.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { draw, FRAMES_MAX_BYTES } from "../src/applets/kit";
import type { Pixels } from "../src/pictures";

const rgbaAt = (p: Pixels, x: number, y: number) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];
const near = (a: number[], b: number[], tol = 16) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

test("draw.solid is RGBA of one colour", () => {
  const p = draw.solid("#ff0000", 2, 2);
  expect(p.width).toBe(2);
  expect(p.height).toBe(2);
  expect([...p.data]).toEqual([0xff, 0, 0, 0xff, 0xff, 0, 0, 0xff, 0xff, 0, 0, 0xff, 0xff, 0, 0, 0xff]);
  expect(() => draw.solid("red", 2, 2)).toThrow();
});

test("draw.svg of a full red rect at 72x72 is red at the centre", async () => {
  const p = await draw.svg(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect width="72" height="72" fill="#ff0000"/></svg>`, 72, 72);
  expect([p.width, p.height, p.data.length]).toEqual([72, 72, 72 * 72 * 4]);
  expect(rgbaAt(p, 36, 36)).toEqual([255, 0, 0, 255]);
});

test("draw.svg draws a small SVG at the size asked for, sharp at the edges", async () => {
  const p = await draw.svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><rect width="5" height="10" fill="#0000ff"/></svg>`, 240, 240);
  expect([p.width, p.height]).toEqual([240, 240]);
  expect(rgbaAt(p, 118, 120)).toEqual([0, 0, 255, 255]);
  expect(rgbaAt(p, 122, 120)[3]).toBe(0);
});

test("draw.fit covers and centre-crops, as a Client's picture is", async () => {
  const wide = new Uint8Array(200 * 100 * 3);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) wide.set(x < 100 ? [255, 0, 0] : [0, 0, 255], (y * 200 + x) * 3);
  const png = await sharp(wide, { raw: { width: 200, height: 100, channels: 3 } }).png().toBuffer();
  const p = await draw.fit(png, 72, 72);
  expect([p.width, p.height, p.data.length]).toEqual([72, 72, 72 * 72 * 4]);
  expect(near(rgbaAt(p, 10, 36), [255, 0, 0, 255])).toBe(true);
  expect(near(rgbaAt(p, 62, 36), [0, 0, 255, 255])).toBe(true);
});

test("draw.frames of a two-frame GIF gives two frames and two delays; a still gives one frame and [0]", async () => {
  const strip = new Uint8Array(8 * 16 * 3);
  for (let i = 0; i < 8 * 16; i++) strip.set(i < 64 ? [255, 0, 0] : [0, 0, 255], i * 3);
  const gif = await sharp(strip, { raw: { width: 8, height: 16, channels: 3, pageHeight: 8 } }).gif({ delay: [100, 200], loop: 0 }).toBuffer();
  const { frames, delays } = await draw.frames(gif, 4, 4);
  expect(frames).toHaveLength(2);
  expect(delays).toEqual([100, 200]);
  for (const f of frames) expect([f.width, f.height, f.data.length]).toEqual([4, 4, 64]);
  expect(near(rgbaAt(frames[0], 2, 2), [255, 0, 0, 255], 40)).toBe(true);
  expect(near(rgbaAt(frames[1], 2, 2), [0, 0, 255, 255], 40)).toBe(true);

  const png = await sharp(strip, { raw: { width: 8, height: 16, channels: 3 } }).png().toBuffer();
  const still = await draw.frames(png, 4, 4);
  expect(still.frames).toHaveLength(1);
  expect(still.delays).toEqual([0]);
  expect(still.firstOnly).toBeUndefined();
});

/** A GIF of `n` 1x1 frames: the first red, the rest blue and green in turn (the encoder folds a frame equal to the one before into it). */
async function manyFrames(n: number): Promise<Buffer> {
  const raw = new Uint8Array(n * 3);
  raw.set([255, 0, 0]);
  for (let i = 1; i < n; i++) raw.set(i % 2 === 1 ? [0, 0, 255] : [0, 255, 0], i * 3);
  return sharp(raw, { raw: { width: 1, height: n, channels: 3, pageHeight: 1 } }).gif({ delay: Array(n).fill(40), loop: 0 }).toBuffer();
}

test("draw.frames of a GIF whose frames at the size asked pass FRAMES_MAX_BYTES gives its first frame only, shown for 0, and says why", async () => {
  // At 72x72 one frame of RGBA is 20,736 bytes: one frame more than fits in the limit.
  const n = Math.floor(FRAMES_MAX_BYTES / (72 * 72 * 4)) + 1;
  const gif = await manyFrames(n);
  expect((await sharp(gif, { animated: true }).metadata()).pages).toBe(n);
  const out = await draw.frames(gif, 72, 72);
  expect(out.frames).toHaveLength(1);
  expect(out.delays).toEqual([0]);
  expect([out.frames[0].width, out.frames[0].height]).toEqual([72, 72]);
  expect(near(rgbaAt(out.frames[0], 36, 36), [255, 0, 0, 255], 40)).toBe(true);
  expect(out.firstOnly).toBe(`${n} frames at 72x72 are over 128 MB of pixels`);
  // One frame fewer, but asked at twice the width: over it too.
  expect((await draw.frames(await manyFrames(n - 1), 144, 72)).firstOnly).toBe(`${n - 1} frames at 144x72 are over 128 MB of pixels`);
});

test("draw.fit and draw.frames open only a PNG, JPEG, GIF or WebP, as bytes or by path: an SVG or a TIFF that sharp could decode is refused", async () => {
  const svg = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#ff0000"/></svg>`);
  const tiff = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#ff0000" } }).tiff().toBuffer());
  expect((await sharp(svg).metadata()).format).toBe("svg"); // each is a picture sharp would draw
  expect((await sharp(tiff).metadata()).format).toBe("tiff");
  const dir = mkdtempSync(join(tmpdir(), "mh-kit-"));
  try {
    for (const [name, bytes] of [["svg", svg], ["tiff", tiff]] as const) {
      const path = join(dir, name);
      writeFileSync(path, bytes);
      for (const input of [bytes, path]) {
        await expect(draw.fit(input, 8, 8)).rejects.toThrow("not a PNG, JPEG, GIF or WebP picture");
        await expect(draw.frames(input, 8, 8)).rejects.toThrow("not a PNG, JPEG, GIF or WebP picture");
      }
    }
    // The four it opens still open by path, as a picture setting hands them over.
    const png = join(dir, "png");
    writeFileSync(png, await sharp({ create: { width: 8, height: 8, channels: 3, background: "#0000ff" } }).png().toBuffer());
    expect(near(rgbaAt(await draw.fit(png, 4, 4), 2, 2), [0, 0, 255, 255])).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
