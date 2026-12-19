// Helpers to make and read pictures in tests. The shape every picture sent to a Module must have, and its check, are in
// src/simulated/jpeg-shape.ts, beside the simulated MasterHub that checks it.
import sharp from "sharp";
import { APP0 } from "../src/simulated/jpeg-shape";

/** A JPEG the way the Service makes one: sharp, quality 85, 4:2:0, Pillow's APP0 spliced after SOI. Defaults give the proven shape. */
export async function makeTestJpeg(w: number, h: number, o: { optimise?: boolean; progressive?: boolean; rgb?: [number, number, number] } = {}): Promise<Uint8Array> {
  const [r, g, b] = o.rgb ?? [128, 128, 128];
  const jpeg = await sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } })
    .jpeg({ quality: 85, progressive: o.progressive ?? false, optimiseCoding: o.optimise ?? false, mozjpeg: false, chromaSubsampling: "4:2:0" })
    .toBuffer();
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) return new Uint8Array(jpeg);
  return new Uint8Array([...jpeg.subarray(0, 2), ...APP0, ...jpeg.subarray(2)]);
}

/** A solid PNG; `alpha` is 0 (clear) to 1 (opaque) and adds an alpha channel when given. */
export async function solidPng(w: number, h: number, rgb: [number, number, number], alpha?: number): Promise<Uint8Array> {
  const [r, g, b] = rgb;
  const png = await sharp({ create: { width: w, height: h, channels: alpha === undefined ? 3 : 4, background: { r, g, b, alpha: alpha ?? 1 } } }).png().toBuffer();
  return new Uint8Array(png);
}

/** Decodes any picture to three-channel RGB. */
export async function decodeRgb(jpeg: Uint8Array): Promise<{ data: Uint8Array; width: number; height: number }> {
  const { data, info } = await sharp(jpeg).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

export function pixel(img: { data: Uint8Array; width: number }, x: number, y: number): [number, number, number] {
  const o = (y * img.width + x) * 3;
  return [img.data[o], img.data[o + 1], img.data[o + 2]];
}

/** Colours alike within `tol` per channel (JPEG is lossy). */
export function near(a: number[], b: number[], tol = 48): boolean {
  return a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);
}
