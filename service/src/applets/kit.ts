// The drawing kit, `draw`: what an Applet uses to turn an SVG, a picture file or a colour into the raw pixels the Service
// takes. It runs in the Applet's Worker, never in the Service's own thread. Every picture comes back RGBA of the size asked for.
import sharp, { type Sharp, type SharpInput } from "sharp";
import { MAX_IMAGE_PIXELS } from "../constants";
import { FILE_TYPE_BYTES, fileType } from "../file-type";
import { isColour } from "../masterhub";
import type { Pixels } from "../pictures";

/** Picture bytes, or the path of a picture file (a picture setting's `path`). */
export type PictureInput = Uint8Array | string;

/**
 * The most `draw.frames` keeps: every frame as RGBA at the size asked for, frames x width x height x 4 bytes. A Worker's memory
 * is the Service's, so a file whose frames would take more gives its first frame only.
 */
export const FRAMES_MAX_BYTES = 128 * 1024 * 1024;

function size(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new RangeError(`a picture is at least 1x1 whole pixels, not ${width}x${height}`);
}

/** The pipeline's output as RGBA Pixels of its own, in a fresh Uint8Array (so it posts as exactly these bytes). */
async function rgba(img: Sharp): Promise<Pixels> {
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

/**
 * The input, once its first bytes say it is a PNG, JPEG, GIF or WebP (read from the file for a path); anything else, an SVG or
 * a TIFF say, is an Error and never reaches a decoder. A picture setting's file is whatever a Client uploaded.
 */
async function picture(input: PictureInput): Promise<PictureInput> {
  const head = typeof input === "string" ? new Uint8Array(await Bun.file(input).slice(0, FILE_TYPE_BYTES).arrayBuffer()) : input;
  if (!(head instanceof Uint8Array) || fileType(head) === "application/octet-stream") throw new Error("not a PNG, JPEG, GIF or WebP picture");
  return input;
}

/** Opens a picture to read as the Service reads a Client's: at most MAX_IMAGE_PIXELS, and an error for a damaged file. */
const open = (input: PictureInput, o: { animated?: boolean } = {}) =>
  sharp(input as SharpInput, { failOn: "error", limitInputPixels: MAX_IMAGE_PIXELS, ...o });

/** A picture already checked, upright, covering width x height and cropped about its centre (its first frame, when animated). */
const fitted = (input: PictureInput, width: number, height: number) => rgba(open(input).rotate().resize(width, height, { fit: "cover", position: "centre" }));

export const draw = {
  /** One colour, `#rrggbb`, opaque. */
  solid(colour: string, width: number, height: number): Pixels {
    if (!isColour(colour)) throw new TypeError(`colour must be #rrggbb, not ${JSON.stringify(colour)}`);
    size(width, height);
    const n = Number.parseInt(colour.slice(1), 16);
    const px = Uint8Array.of(n >> 16, (n >> 8) & 0xff, n & 0xff, 0xff);
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set(px, i);
    return { data, width, height };
  },

  /** An SVG drawn at width x height: scaled to fit within it, keeping its shape; what it leaves uncovered is transparent. */
  async svg(svg: string, width: number, height: number): Promise<Pixels> {
    size(width, height);
    const bytes = Buffer.from(svg);
    // Drawn at the size it will be shown, not drawn small and stretched, so edges and text stay sharp.
    const meta = await sharp(bytes).metadata();
    const scale = meta.width && meta.height ? Math.min(width / meta.width, height / meta.height) : 1;
    const density = Math.min(100_000, Math.max(1, 72 * scale));
    return rgba(sharp(bytes, { density }).resize(width, height, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }));
  },

  /**
   * Any PNG, JPEG, GIF or WebP, upright, covering width x height and cropped about its centre, as a Client's picture is. Any
   * other file is an Error (`not a PNG, JPEG, GIF or WebP picture`).
   */
  async fit(input: PictureInput, width: number, height: number): Promise<Pixels> {
    size(width, height);
    return fitted(await picture(input), width, height);
  },

  /**
   * Every frame of an animated GIF or WebP, each fitted as `fit` does, with how long each shows (ms, as the file says). A
   * still picture is one frame, shown for 0. When every frame at width x height would pass FRAMES_MAX_BYTES (counted from
   * the file's own frame count, before anything is decoded), only the first frame is decoded and given, shown for 0, and
   * `firstOnly` says why.
   */
  async frames(input: PictureInput, width: number, height: number): Promise<{ frames: Pixels[]; delays: number[]; firstOnly?: string }> {
    size(width, height);
    input = await picture(input);
    const meta = await open(input, { animated: true }).metadata();
    const pages = meta.pages ?? 1;
    if (pages <= 1) return { frames: [await fitted(input, width, height)], delays: [0] };
    if (pages * width * height * 4 > FRAMES_MAX_BYTES) {
      const firstOnly = `${pages} frames at ${width}x${height} are over ${FRAMES_MAX_BYTES / 1024 / 1024} MB of pixels`;
      return { frames: [await fitted(input, width, height)], delays: [0], firstOnly };
    }
    // One decode of every frame, stacked; then each frame is cut out and fitted.
    const { data, info } = await open(input, { animated: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const frameHeight = meta.pageHeight ?? info.height / pages, frameBytes = info.width * frameHeight * 4;
    const frames = await Promise.all(Array.from({ length: pages }, (_, i) =>
      rgba(sharp(data.subarray(i * frameBytes, (i + 1) * frameBytes), { raw: { width: info.width, height: frameHeight, channels: 4 } })
        .resize(width, height, { fit: "cover", position: "centre" }))));
    const delays = Array.from({ length: pages }, (_, i) => meta.delay?.[i] ?? 0);
    return { frames, delays };
  },
};
