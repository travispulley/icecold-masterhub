// The picture maker: the proven JPEG shape, the black picture, fitting a Client's picture, and composing both Screens.
import sharp from "sharp";
import { MAX_IMAGE_PIXELS, SIZES } from "./constants";
import type { Nudge, ProbePicture, VoidLook } from "./messages";
import { DEFAULT_WINDOWS, isVoid, keySlot, keyWindows, type Rect, type WindowTable } from "./places";
import { probePixels } from "./probe";

export interface Fitted { jpeg: Uint8Array; rgb: Uint8Array; width: number; height: number }

/** Raw pixels an Applet shows: RGB or RGBA, told apart by data.length. */
export interface Pixels { data: Uint8Array; width: number; height: number }

/** What an Applet shows on one Key window: a 72x72 picture of that Key on its Key slot, or its Surface picture (`rect` on the Key Screen), of which the part in this Key's window shows. */
export type KeyOverlay = { from: "key"; pixels: Pixels } | { from: "surface"; rect: Rect; pixels: Pixels };

// The APP0 segment Pillow writes: JFIF 1.01, no units, density 1:1, no thumbnail. sharp leaves it out and the Modules want it.
const APP0 = Uint8Array.of(0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00);

/** Raw RGB to a JPEG in the proven shape: baseline, standard Huffman tables, JFIF APP0 after SOI, nothing else. */
export async function encode(rgb: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const buf = await sharp(rgb, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 85, progressive: false, optimiseCoding: false, mozjpeg: false, chromaSubsampling: "4:2:0" })
    .toBuffer();
  const jpeg = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) return jpeg;
  const out = new Uint8Array(jpeg.length + APP0.length);
  out.set(jpeg.subarray(0, 2), 0);
  out.set(APP0, 2);
  out.set(jpeg.subarray(2), 2 + APP0.length);
  return out;
}

/** A Fitted from raw RGB of exactly the Screen's size: the JPEG is made here. */
export async function fromRgb(rgb: Uint8Array, width: number, height: number): Promise<Fitted> {
  if (rgb.length !== width * height * 3) throw new Error(`${rgb.length} bytes is not ${width}x${height} RGB`);
  return { jpeg: await encode(rgb, width, height), rgb, width, height };
}

const blacks = new Map<string, Promise<Fitted>>();

/** An all-black picture of that size, made once per size. */
export function black(width: number, height: number): Promise<Fitted> {
  const key = `${width}x${height}`;
  let p = blacks.get(key);
  if (!p) {
    p = fromRgb(new Uint8Array(width * height * 3), width, height);
    blacks.set(key, p);
  }
  return p;
}

/** A picture a Client sent that is not a PNG or JPEG, or that cannot be decoded. */
export class BadImage extends Error {}
/** A picture that declares more than MAX_IMAGE_PIXELS. */
export class TooManyPixels extends Error {}

const isPng = (b: Uint8Array) => b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v);
const isJpeg = (b: Uint8Array) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/** Any PNG or JPEG to the Screen's size: upright, cropped to fill, flattened onto black, three-channel sRGB. Throws BadImage, or TooManyPixels when it declares more than MAX_IMAGE_PIXELS. */
export async function fit(bytes: Uint8Array, width: number, height: number): Promise<Fitted> {
  if (!isPng(bytes) && !isJpeg(bytes)) throw new BadImage("not a PNG or JPEG");
  try {
    const { data, info } = await sharp(bytes, { failOn: "error", limitInputPixels: MAX_IMAGE_PIXELS })
      .rotate()
      .resize(width, height, { fit: "cover", position: "centre" })
      .flatten({ background: "#000000" })
      .toColourspace("srgb")
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3 || info.width !== width || info.height !== height) throw new Error(`unexpected ${info.width}x${info.height}x${info.channels}`);
    return await fromRgb(new Uint8Array(data.buffer, data.byteOffset, data.length), width, height);
  } catch (e) {
    if (/pixel limit/i.test((e as Error).message)) throw new TooManyPixels(`the picture has too many pixels (at most ${MAX_IMAGE_PIXELS / 1e6} megapixels)`);
    throw new BadImage(`cannot decode the picture: ${(e as Error).message}`);
  }
}

/** True when a picture is opaque: RGB, or RGBA with no pixel whose alpha is under 255. One see-through pixel makes it see-through. */
export function isOpaque(px: Pixels): boolean {
  const { data, width, height } = px;
  if (data.length !== width * height * 4) return true;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

/**
 * Lays `px` on the RGB `screen` (`screenWidth` wide) with its top-left pixel at (ox, oy), and only within `win`. Where the
 * picture lies, the picture: RGB replaces what lies beneath, RGBA is blended over it. Elsewhere in `win`, black when `round`
 * is "black", and what lies beneath, untouched, when it is "beneath". Nothing outside `win` is written, so a picture that
 * reaches past it is cropped there.
 */
function lay(screen: Uint8Array, screenWidth: number, win: Rect, px: Pixels, ox: number, oy: number, round: "black" | "beneath"): void {
  const { data, width, height } = px;
  const ch = data.length === width * height * 4 ? 4 : 3;
  const blacken = round === "black";
  const x1 = win.x + win.width, y1 = win.y + win.height;
  for (let y = win.y; y < y1; y++) {
    const py = y - oy, row = py * width;
    for (let x = win.x, o = (y * screenWidth + x) * 3; x < x1; x++, o += 3) {
      const pxX = x - ox;
      if (py < 0 || py >= height || pxX < 0 || pxX >= width) {
        if (blacken) { screen[o] = 0; screen[o + 1] = 0; screen[o + 2] = 0; }
        continue;
      }
      const s = (row + pxX) * ch;
      const a = ch === 4 ? data[s + 3] : 255;
      if (a === 255) {
        screen[o] = data[s]; screen[o + 1] = data[s + 1]; screen[o + 2] = data[s + 2];
      } else if (a > 0) {
        screen[o] = (data[s] * a + screen[o] * (255 - a) + 127) / 255;
        screen[o + 1] = (data[s + 1] * a + screen[o + 1] * (255 - a) + 127) / 255;
        screen[o + 2] = (data[s + 2] * a + screen[o + 2] * (255 - a) + 127) / 255;
      }
    }
  }
}

const voidMasks = new WeakMap<WindowTable, Uint8Array>();
/** For each pixel of the canvas, by index y * width + x: 1 for a void pixel by that table, 0 for one in a Key window. Made once for each table. */
function voidMask(table: WindowTable): Uint8Array {
  let mask = voidMasks.get(table);
  if (!mask) {
    const [W, H] = SIZES.panel;
    mask = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isVoid(x, y, table)) mask[y * W + x] = 1;
    voidMasks.set(table, mask);
  }
  return mask;
}

/**
 * The Key Screen's canvas as raw RGB, 480 x 272, in a buffer of its own: the panel or black; each hand-set Key image at its
 * slot plus its nudge; each overlay (15, by Key index); then, unless the Module's void is `shown`, every void pixel made
 * black. `nudges` null: all 0, 0. `windows`: the table of Key windows in force on that Module (the default, with none): it
 * says where each Key window is, and so which pixels are void. The Key slots are the firmware's, the same whatever the table.
 *
 * A Key picture is drawn only inside its Key window: the picture where it lies, and round it black for an opaque one (a
 * hand-set Key image, an RGB overlay, an RGBA overlay with no see-through pixel: isOpaque) or what lies beneath for one with
 * at least one see-through pixel. So an Applet's opaque picture covers its Key as a hand-set one does, whatever lies beneath
 * and however that is nudged. A Surface overlay shows the part of the Surface picture in that Key's window. No Key picture
 * writes a void pixel, so only the panel puts anything there.
 *
 * The void is blacked last (`voidLook` "black", the default): a lit pixel between the Keys bleeds into the edge of a window,
 * so it is sent black unless a person opened that Module's void. "shown" leaves the void pixels as the panel wrote them.
 * The nudge is read here, for the hand-set Key image, and nowhere else: no overlay is moved by it.
 *
 * With a `probe`, the canvas is the probe picture and nothing else (probe.ts): it lies over the panel, every Key picture and
 * every overlay, the void included, whatever `voidLook` is.
 */
export function composeKeyPixels(panel: Fitted | null, keys: (Fitted | null)[], nudges: readonly Nudge[] | null, overlays: (KeyOverlay | null)[], probe: ProbePicture | null = null, voidLook: VoidLook = "black", windows: WindowTable = DEFAULT_WINDOWS): Uint8Array {
  if (probe) return probePixels(probe);
  const [W, H] = SIZES.panel, wins = keyWindows(windows);
  const screen = panel ? new Uint8Array(panel.rgb) : new Uint8Array(W * H * 3);
  keys.forEach((k, i) => {
    if (!k) return;
    const slot = keySlot(i), n = nudges?.[i];
    lay(screen, W, wins[i], { data: k.rgb, width: k.width, height: k.height }, slot.x + (n?.x ?? 0), slot.y + (n?.y ?? 0), "black");
  });
  overlays.forEach((o, i) => {
    if (o?.from === "key") { const slot = keySlot(i); lay(screen, W, wins[i], o.pixels, slot.x, slot.y, isOpaque(o.pixels) ? "black" : "beneath"); }
    else if (o?.from === "surface") lay(screen, W, wins[i], o.pixels, o.rect.x, o.rect.y, "beneath"); // a Surface covers each of its windows whole
  });
  // Only the panel writes void pixels, so with none they are black already.
  const mask = panel && voidLook !== "shown" ? voidMask(windows) : null;
  if (mask) for (let i = 0, o = 0; i < mask.length; i++, o += 3) if (mask[i]) { screen[o] = 0; screen[o + 1] = 0; screen[o + 2] = 0; }
  return screen;
}

/** composeKeyPixels, coded as the one whole-panel JPEG. With nothing to show it is still the shared black JPEG. */
export async function composeKey(panel: Fitted | null, keys: (Fitted | null)[], nudges: readonly Nudge[] | null, overlays: (KeyOverlay | null)[], probe: ProbePicture | null = null, voidLook: VoidLook = "black", windows: WindowTable = DEFAULT_WINDOWS): Promise<Uint8Array> {
  const [W, H] = SIZES.panel;
  if (!probe && !panel && keys.every((k) => !k) && overlays.every((o) => !o)) return (await black(W, H)).jpeg;
  return encode(composeKeyPixels(panel, keys, nudges, overlays, probe, voidLook, windows), W, H);
}

/** The Dial Screen as a JPEG: the Applet's picture over the hand-set Dial image or black; with none, the hand-set picture as it is. */
export async function composeDial(image: Fitted | null, overlay: Pixels | null): Promise<Uint8Array> {
  const [W, H] = SIZES.dial;
  if (!overlay) return (image ?? (await black(W, H))).jpeg;
  const screen = image ? new Uint8Array(image.rgb) : new Uint8Array(W * H * 3);
  lay(screen, W, { x: 0, y: 0, width: W, height: H }, overlay, 0, 0, "beneath"); // it covers the Screen whole
  return encode(screen, W, H);
}
