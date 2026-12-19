import { afterEach, expect, test } from "bun:test";
import sharp from "sharp";
import { boot, until, type Harness } from "./harness";
import { inspectJpeg } from "../src/simulated/jpeg-shape";
import { decodeRgb, near, pixel, solidPng } from "./jpeg-shape";
import type { Nudge } from "../src/messages";
import { black, composeKey, composeKeyPixels, encode, fromRgb, type Fitted, type KeyOverlay } from "../src/pictures";
import { keyAt, keySlot, keyWindow, surfaceRect } from "../src/places";

let h: Harness;
// Each harness is stopped and checked once; the compositor test at the end boots none.
afterEach(async () => {
  if (!h) return;
  try { await h.stop(); expect(h.fake.violations).toEqual([]); } finally { h = undefined as unknown as Harness; }
});

const GREEN: [number, number, number] = [0, 200, 0], RED: [number, number, number] = [220, 0, 0], BLUE: [number, number, number] = [0, 0, 220];
const lastPanel = async () => decodeRgb(h.fake.images("panel").at(-1)!);
// Key 7: column 2, row 1 -> slot at (203, 101)
const SX = 203, SY = 101;
async function halfAndHalf() { // left half blue, right half red, 100x100
  const raw = new Uint8Array(100 * 100 * 3);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) raw.set(x < 50 ? BLUE : RED, (y * 100 + x) * 3);
  return new Uint8Array(await sharp(raw, { raw: { width: 100, height: 100, channels: 3 } }).png().toBuffer());
}

test("a Key image lies on its Key slot, with black round it in its Key window, over the whole-panel image", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "key", panel: true }, await solidPng(600, 400, GREEN));
  await c.next((m) => m.type === "image");
  c.image({ type: "image", module: "key", index: 7, id: "k7" }, await halfAndHalf());
  expect(await c.next((m) => m.type === "image")).toMatchObject({ module: "key", index: 7, id: "k7", url: expect.stringMatching(/^\/image\/key\/7\?r=\d+$/) });
  await h.quiet();
  const img = await lastPanel();
  expect(near(pixel(img, SX + 10, SY + 36), BLUE)).toBe(true);
  expect(near(pixel(img, SX + 62, SY + 36), RED)).toBe(true);
  expect(near(pixel(img, SX + 36, 99 + 71), [0, 0, 0])).toBe(false); // the slot's last rows hold the picture
  expect(near(pixel(img, SX + 72 + 3, SY + 36), [0, 0, 0], 40)).toBe(true); // right of the slot, in the window: black, not the picture's edge smeared
  expect(near(pixel(img, SX - 12, SY + 36), [0, 0, 0])).toBe(true);  // the void beside the window: black
  expect(near(pixel(img, SX + 72 + 12, SY + 36), [0, 0, 0])).toBe(true);
  expect(near(pixel(img, 140, SY + 36), GREEN)).toBe(true);          // the next Key has no image: the panel
  expect(near(pixel(img, 340, SY + 36), GREEN)).toBe(true);
  expect(h.fake.received("key").some((r) => r.type === "output" && r.bytes[1] === 0x36)).toBe(false);
});

test("clearing a Key image shows the whole-panel image; clearing the panel leaves black behind Key images", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  let n = h.fake.images("panel").length;
  c.image({ type: "image", module: "key", panel: true }, await solidPng(480, 272, GREEN));
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  c.image({ type: "image", module: "key", index: 7 }, new Uint8Array());
  const echoes = [await c.next((m) => m.type === "image"), await c.next((m) => m.type === "image"), await c.next((m) => m.type === "image")];
  expect(echoes[2]).toEqual({ type: "image", module: "key", index: 7, url: null });
  await until(() => h.fake.images("panel").length > n); // the picture is composed after the echo
  await h.quiet();
  expect(near(pixel(await lastPanel(), SX + 36, SY + 36), GREEN)).toBe(true);
  n = h.fake.images("panel").length;
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(72, 72, RED));
  c.image({ type: "image", module: "key", panel: true }, new Uint8Array());
  await c.next((m) => m.type === "image"); await c.next((m) => m.type === "image");
  await until(() => h.fake.images("panel").length > n);
  await h.quiet();
  const img = await lastPanel();
  expect(near(pixel(img, SX + 36, SY + 36), RED)).toBe(true);
  expect(near(pixel(img, 190, 90), [0, 0, 0])).toBe(true);
});

test("a Dial image of any size is fitted to 240x240", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.image({ type: "image", module: "dial" }, await solidPng(1000, 500, RED));
  await c.next((m) => m.type === "image");
  await h.quiet();
  const last = h.fake.images("dial").at(-1)!;
  expect(inspectJpeg(last)).toMatchObject({ width: 240, height: 240 });
  expect(near(pixel(await decodeRgb(last), 120, 120), RED)).toBe(true);
});

test("image URLs serve the fitted JPEG, change on every image, and 404 when black", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  expect((await h.http("/image/key/panel")).status).toBe(404);
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(300, 300, RED));
  const first = await c.next((m) => m.type === "image");
  const res = await h.http(first.url);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/jpeg");
  expect(inspectJpeg(new Uint8Array(await res.arrayBuffer()))).toMatchObject({ width: 72, height: 72 });
  c.image({ type: "image", module: "key", index: 7 }, await solidPng(300, 300, BLUE));
  expect((await c.next((m) => m.type === "image")).url).not.toBe(first.url);
  for (const p of ["/image/key/3", "/image/key/15", "/image/dial", "/image/nope"]) expect((await h.http(p)).status).toBe(404);
  expect((await h.client()).hello.modules.key.keys[7].image).toMatch(/^\/image\/key\/7\?r=/);
});

test("newest wins on a slow Screen", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  h.fake.slowWrites("dial", 150);
  const before = h.fake.images("dial").length;
  const colours: [number, number, number][] = [[200, 0, 0], [0, 200, 0], [0, 0, 200], [200, 200, 0], [0, 200, 200]];
  for (const rgb of colours) c.image({ type: "image", module: "dial" }, await solidPng(240, 240, rgb));
  for (const _ of colours) await c.next((m) => m.type === "image");
  await h.quiet(200);
  const shown = h.fake.images("dial").slice(before);
  expect(shown).toHaveLength(2);
  expect(near(pixel(await decodeRgb(shown[1]), 120, 120), colours[4])).toBe(true);
});

test("errors: bad-image, too-big, bad-message, bad-value; the socket stays open", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const cases: [object, Uint8Array, string][] = [
    [{ type: "image", module: "dial" }, new TextEncoder().encode("hello"), "bad-image"],
    [{ type: "image", module: "dial" }, new TextEncoder().encode("GIF89a......"), "bad-image"],
    [{ type: "image", module: "dial" }, Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), "bad-image"],
    [{ type: "image", module: "dial" }, new Uint8Array(16 * 1024 * 1024 + 1).fill(0x89, 0, 1), "too-big"],
    [{ type: "image", module: "key" }, await solidPng(72, 72, RED), "bad-value"],
    [{ type: "image", module: "key", index: 3, panel: true }, await solidPng(72, 72, RED), "bad-value"],
    [{ type: "image", module: "dial", index: 0 }, await solidPng(72, 72, RED), "bad-value"],
    [{ type: "light", module: "dial" }, await solidPng(72, 72, RED), "bad-message"],
  ];
  for (const [header, bytes, code] of cases) {
    c.image(header, bytes);
    expect((await c.next((m) => m.type === "error", 3000)).code).toBe(code);
  }
  c.raw(new Uint8Array([1, 2, 3])); // a binary frame with no newline
  expect((await c.next((m) => m.type === "error")).code).toBe("bad-message");
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, RED));
  expect((await c.next((m) => m.type === "image")).module).toBe("dial");
});

test("odd pictures come out upright and opaque", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  // transparent PNG -> black
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, RED, 0));
  await c.next((m) => m.type === "image"); await h.quiet();
  expect(near(pixel(await decodeRgb(h.fake.images("dial").at(-1)!), 120, 120), [0, 0, 0])).toBe(true);
  // EXIF orientation 6 (rotate 90 clockwise): stored 200x100 with left red, right blue -> shown with red on top
  const raw = new Uint8Array(200 * 100 * 3);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) raw.set(x < 100 ? RED : BLUE, (y * 200 + x) * 3);
  const rotated = new Uint8Array(await sharp(raw, { raw: { width: 200, height: 100, channels: 3 } }).jpeg().withMetadata({ orientation: 6 }).toBuffer());
  c.image({ type: "image", module: "dial" }, rotated);
  await c.next((m) => m.type === "image"); await h.quiet();
  const img = await decodeRgb(h.fake.images("dial").at(-1)!);
  expect(near(pixel(img, 120, 20), RED)).toBe(true);
  expect(near(pixel(img, 120, 220), BLUE)).toBe(true);
  // greyscale PNG is accepted
  const grey = new Uint8Array(await sharp({ create: { width: 50, height: 50, channels: 3, background: "#808080" } }).greyscale().png().toBuffer());
  c.image({ type: "image", module: "dial" }, grey);
  expect((await c.next((m) => m.type === "image" || m.type === "error")).type).toBe("image");
});

test("image writes apply in arrival order", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  // 2000x2000 noise is a 12 MB PNG: slow to decode, yet under the 16 MB limit (3000x3000 would be refused as too-big)
  const noise = new Uint8Array(2000 * 2000 * 3).map(() => (Math.random() * 255) | 0);
  const big = new Uint8Array(await sharp(noise, { raw: { width: 2000, height: 2000, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer());
  const n = h.fake.images("panel").length;
  c.image({ type: "image", module: "key", index: 7, id: "big" }, big);
  c.image({ type: "image", module: "key", index: 7, id: "small" }, await solidPng(72, 72, RED));
  expect((await c.next((m) => m.type === "image", 5000)).id).toBe("big");
  expect((await c.next((m) => m.type === "image", 5000)).id).toBe("small");
  await until(() => h.fake.images("panel").length > n); // the picture is composed after the echo
  await h.quiet();
  expect(near(pixel(await lastPanel(), SX + 36, SY + 36), RED)).toBe(true);
});

test("a picture that declares too many pixels gets too-big and changes nothing; the socket stays open", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  const revision = (url: string) => Number(/\?r=(\d+)$/.exec(url)![1]);
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, RED));
  const before = revision((await c.next((m) => m.type === "image")).url);
  // A tiny real PNG whose IHDR claims 20000x20000 (400 MP): the decoder would allocate that canvas.
  const png = await solidPng(8, 8, RED);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  view.setUint32(16, 20000); view.setUint32(20, 20000);
  view.setUint32(29, Bun.hash.crc32(png.subarray(12, 29)) as number); // the IHDR CRC covers its type and data
  c.image({ type: "image", module: "dial", id: "bomb" }, png);
  expect(await c.next((m) => m.type === "error")).toMatchObject({ code: "too-big", id: "bomb", message: expect.stringContaining("pixels") });
  c.image({ type: "image", module: "dial" }, await solidPng(240, 240, RED));
  expect(revision((await c.next((m) => m.type === "image")).url)).toBe(before + 1); // the refused picture bumped nothing
});

/** A picture whose every pixel differs from its neighbours, so a pixel taken from the wrong place shows. */
function noise(width: number, height: number, seed: number): Promise<Fitted> {
  const rgb = new Uint8Array(width * height * 3);
  let s = seed;
  for (let i = 0; i < rgb.length; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; rgb[i] = s >>> 24; }
  return fromRgb(rgb, width, height);
}

const W = 480, H = 272;
const at = (px: Uint8Array, x: number, y: number): number[] => [...px.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)];
/** Pixel (i, j) of `G`, a 72x72 picture whose every pixel says where it came from. */
const g = (i: number, j: number): number[] => [i * 3, j * 3, 99];
const G: Fitted = (() => {
  const rgb = new Uint8Array(72 * 72 * 3);
  for (let j = 0; j < 72; j++) for (let i = 0; i < 72; i++) rgb.set(g(i, j), (j * 72 + i) * 3);
  return { jpeg: new Uint8Array(), rgb, width: 72, height: 72 }; // composing reads the pixels only
})();
const solid = (width: number, height: number, c: number[]): Uint8Array => {
  const data = new Uint8Array(width * height * c.length);
  for (let i = 0; i < width * height; i++) data.set(c, i * c.length);
  return data;
};
const PANEL_GREEN: Fitted = { jpeg: new Uint8Array(), rgb: solid(W, H, [0, 200, 0]), width: W, height: H };
const BLACK = [0, 0, 0], GREEN_PX = [0, 200, 0], BLUE_PX = [0, 0, 220];
const NONE: null[] = Array<null>(15).fill(null);
const only = <T,>(index: number, v: T): (T | null)[] => { const a: (T | null)[] = Array(15).fill(null); a[index] = v; return a; };
const nudged = (index: number, x: number, y: number): Nudge[] => { const n = Array.from({ length: 15 }, () => ({ x: 0, y: 0 })); n[index] = { x, y }; return n; };

/**
 * The canvas composed with the Module's void shown, so the void holds the Whole-panel image: a pixel that strayed outside a
 * Key window would be seen there. The default, black void, is in void.test.ts.
 */
const pixelsShown = (panel: Fitted | null, keys: (Fitted | null)[], nudges: readonly Nudge[] | null, overlays: (KeyOverlay | null)[]): Uint8Array =>
  composeKeyPixels(panel, keys, nudges, overlays, null, "shown");

test("a Key image lies exactly on its Key slot, with black round it in its Key window and no smear", () => {
  const px = pixelsShown(null, only(7, G), null, NONE);
  expect(px).toHaveLength(W * H * 3);
  for (let j = 0; j < 72; j++) for (let i = 0; i < 72; i++) if (at(px, 203 + i, 101 + j).join() !== g(i, j).join()) throw new Error(`(${203 + i}, ${101 + j}) is ${at(px, 203 + i, 101 + j)}, not G(${i}, ${j})`);
  for (const [x, y] of [[202, 101], [275, 101], [203, 100], [203, 173]]) expect(at(px, x, y)).toEqual(BLACK);
});

test("round a Key image its window is black over the whole-panel image; a Key with no picture shows the panel, and so does the void when it is shown", () => {
  const px = pixelsShown(PANEL_GREEN, only(7, G), null, NONE);
  expect(at(px, 203, 101)).toEqual(g(0, 0));
  for (const [x, y] of [[200, 97], [279, 174], [201, 99], [278, 173]]) expect(at(px, x, y)).toEqual(BLACK); // its window's corners among them
  for (const [x, y] of [[199, 97], [280, 120], [240, 96], [240, 175], [150, 130]]) expect(at(px, x, y)).toEqual(GREEN_PX);
  expect(PANEL_GREEN.rgb.every((v, i) => v === (i % 3 === 1 ? 200 : 0))).toBe(true); // the canvas is a buffer of its own
});

test("a nudge moves a hand-set Key image by exactly that many pixels, cropped at its window; back at 0, 0 it is whole", () => {
  const plain = pixelsShown(PANEL_GREEN, only(7, G), null, NONE);
  const px = pixelsShown(PANEL_GREEN, only(7, G), nudged(7, 5, 5), NONE);
  for (let j = 0; j <= 68; j++) for (let i = 0; i < 72; i++) if (at(px, 208 + i, 106 + j).join() !== g(i, j).join()) throw new Error(`(${208 + i}, ${106 + j}) is ${at(px, 208 + i, 106 + j)}, not G(${i}, ${j})`);
  for (const [x, y] of [[207, 106], [208, 105], [200, 97], [207, 174]]) expect(at(px, x, y)).toEqual(BLACK); // rows 106 to 174 hold 69 of its 72: cropped at the window's last row; its last column, 279, is the window's
  for (const [x, y] of [[240, 175], [280, 120], [240, 180]]) expect(at(px, x, y)).toEqual(GREEN_PX);
  expect(pixelsShown(PANEL_GREEN, only(7, G), nudged(7, 0, 0), NONE)).toEqual(plain);
  const left = pixelsShown(PANEL_GREEN, only(7, G), nudged(7, -5, -5), NONE); // off the window's left edge by two columns and its top by one row
  expect(at(left, 200, 97)).toEqual(g(2, 1));
  expect(at(left, 199, 97)).toEqual(GREEN_PX);
  expect(at(left, 240, 96)).toEqual(GREEN_PX);
  expect(at(left, 270, 97)).toEqual(BLACK);
});

test("a Key image nudged past its window's edge is cropped there, at the Screen's edge too: nothing thrown, nothing outside its window", () => {
  const outside = (px: Uint8Array, index: number) => {
    const w = keyWindow(index);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height) continue;
      if (at(px, x, y).join() !== GREEN_PX.join()) throw new Error(`(${x}, ${y}), outside Key ${index}'s window, is ${at(px, x, y)}`);
    }
  };
  const first = pixelsShown(PANEL_GREEN, only(0, G), nudged(0, -5, -5), NONE);
  expect(at(first, 1, 0)).toEqual(g(1, 4)); // column 0 is void: the image's first column is cropped with its first four rows
  expect(at(first, 66, 66)).toEqual(g(66, 70));
  expect(at(first, 71, 0)).toEqual(g(71, 4));
  expect(at(first, 72, 0)).toEqual(BLACK);
  outside(first, 0);
  const last = pixelsShown(PANEL_GREEN, only(14, G), nudged(14, 5, 5), NONE);
  expect(at(last, 407, 271)).toEqual(g(0, 67));
  expect(at(last, 478, 204)).toEqual(g(71, 0));
  expect(at(last, 479, 204)).toEqual(BLACK);
  outside(last, 14);
  for (const i of [0, 14]) expect(pixelsShown(PANEL_GREEN, only(i, G), nudged(i, 0, 0), NONE)).toEqual(pixelsShown(PANEL_GREEN, only(i, G), null, NONE));
});

test("every Key slot nudged 5 each way: the image lies exactly 5 px from its slot where its window holds it, and nothing of it lies outside", () => {
  let cropped = 0;
  for (let index = 0; index < 15; index++) for (const [nx, ny] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) {
    const px = pixelsShown(PANEL_GREEN, only(index, G), nudged(index, nx, ny), NONE);
    const w = keyWindow(index), s = keySlot(index);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const inWindow = x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height;
      const i = x - s.x - nx, j = y - s.y - ny, onImage = i >= 0 && i < 72 && j >= 0 && j < 72;
      const want = !inWindow ? GREEN_PX : onImage ? g(i, j) : BLACK;
      if (onImage && !inWindow) cropped++;
      if (at(px, x, y).join() !== want.join()) throw new Error(`Key ${index} nudged ${nx}, ${ny}: (${x}, ${y}) is ${at(px, x, y)}, not ${want}`);
    }
  }
  expect(cropped).toBeGreaterThan(0); // some of them do pass their window's edge
});

test("an Applet's pictures on a nudged Key lie un-nudged; an opaque one covers its window, and the hand-set image seen through a see-through one is nudged", () => {
  const n = nudged(7, 5, 5);
  const plain = pixelsShown(PANEL_GREEN, only(7, G), n, NONE);
  const rgb = pixelsShown(PANEL_GREEN, only(7, G), n, only<KeyOverlay>(7, { from: "key", pixels: { data: solid(72, 72, BLUE_PX), width: 72, height: 72 } }));
  for (const [x, y] of [[203, 101], [274, 172]]) expect(at(rgb, x, y)).toEqual(BLUE_PX);
  for (const [x, y] of [[279, 173], [202, 101], [201, 99], [200, 97], [279, 174]]) expect(at(rgb, x, y)).toEqual(BLACK);
  expect(at(rgb, 280, 120)).toEqual(GREEN_PX);

  const clear = pixelsShown(PANEL_GREEN, only(7, G), n, only<KeyOverlay>(7, { from: "key", pixels: { data: solid(72, 72, [0, 0, 220, 0]), width: 72, height: 72 } }));
  expect(clear).toEqual(plain);
  // An RGBA picture with no see-through pixel is opaque: it covers its window as an RGB one does, the same pixels exactly.
  const opaque = pixelsShown(PANEL_GREEN, only(7, G), n, only<KeyOverlay>(7, { from: "key", pixels: { data: solid(72, 72, [0, 0, 220, 255]), width: 72, height: 72 } }));
  expect(opaque).toEqual(rgb);
  const w = keyWindow(7);
  for (let y = w.y; y < w.y + w.height; y++) for (let x = w.x; x < w.x + w.width; x++) {
    const want = x >= 203 && x < 275 && y >= 101 && y < 173 ? BLUE_PX : BLACK;
    if (at(opaque, x, y).join() !== want.join()) throw new Error(`(${x}, ${y}) is ${at(opaque, x, y)}: the hand-set image shows round an opaque Applet picture`);
  }
  // With no hand-set Key image, an opaque one covers the Whole-panel image in its window too.
  const overPanel = pixelsShown(PANEL_GREEN, NONE, null, only<KeyOverlay>(7, { from: "key", pixels: { data: solid(72, 72, [0, 0, 220, 255]), width: 72, height: 72 } }));
  for (const [x, y] of [[200, 97], [279, 174], [202, 101], [275, 120]]) expect(at(overPanel, x, y)).toEqual(BLACK);
  expect(at(overPanel, 280, 120)).toEqual(GREEN_PX); // the void is the panel's still

  // One see-through pixel makes the picture see-through: round it, what lies beneath shows.
  const seeThrough = solid(72, 72, [0, 0, 220, 255]);
  seeThrough[(10 * 72 + 10) * 4 + 3] = 254;
  const half = pixelsShown(PANEL_GREEN, only(7, G), n, only<KeyOverlay>(7, { from: "key", pixels: { data: seeThrough, width: 72, height: 72 } }));
  expect(at(half, 203, 101)).toEqual(BLUE_PX);     // opaque where the picture lies, on the slot
  expect(at(half, 277, 172)).toEqual(g(69, 66));   // beside it in the window, the nudged hand-set image shows through
  expect(at(half, 201, 100)).toEqual(BLACK);       // and the black the hand-set image left
  const halfOverPanel = pixelsShown(PANEL_GREEN, NONE, null, only<KeyOverlay>(7, { from: "key", pixels: { data: seeThrough, width: 72, height: 72 } }));
  expect(at(halfOverPanel, 277, 172)).toEqual(GREEN_PX);

  const rect = surfaceRect([6, 7]);
  const data = new Uint8Array(rect.width * rect.height * 3);
  for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) data.set([x, y, 7], (y * rect.width + x) * 3);
  const overlay: KeyOverlay = { from: "surface", rect, pixels: { data, width: rect.width, height: rect.height } };
  const overlays = only<KeyOverlay>(6, overlay); overlays[7] = overlay;
  const surface = pixelsShown(PANEL_GREEN, only(7, G), n, overlays);
  for (const [x, y] of [[200, 97], [279, 174], [101, 97], [180, 174], [240, 136]]) expect(at(surface, x, y)).toEqual([x - 101, y - 97, 7]);
  for (const [x, y] of [[181, 120], [199, 173], [240, 175]]) expect(at(surface, x, y)).toEqual(GREEN_PX); // the void inside the Surface is not written
});

test("with the void shown a whole-panel image comes through pixel for pixel, void included", async () => {
  const panel = await noise(W, H, 99);
  const px = pixelsShown(panel, NONE, null, NONE);
  expect(px).toEqual(panel.rgb);
  expect(px).not.toBe(panel.rgb);
  expect(px.buffer).not.toBe(panel.rgb.buffer);
});

test("composeKey of nothing is the shared black JPEG; of anything else it is composeKeyPixels, coded", async () => {
  expect(await composeKey(null, NONE, null, NONE)).toBe((await black(W, H)).jpeg);
  expect(await composeKey(null, NONE, nudged(7, 5, 5), NONE)).toBe((await black(W, H)).jpeg);
  const keys: (Fitted | null)[] = Array(15).fill(null);
  for (const i of [0, 4, 7, 10, 14]) keys[i] = await noise(72, 72, i + 1);
  const panel = await noise(W, H, 99), n = nudged(4, 5, -5);
  expect(await composeKey(null, keys, null, NONE)).toEqual(await encode(composeKeyPixels(null, keys, null, NONE), W, H));
  expect(await composeKey(panel, keys, n, NONE)).toEqual(await encode(composeKeyPixels(panel, keys, n, NONE), W, H));
  const overlays = only<KeyOverlay>(7, { from: "key", pixels: { data: solid(72, 72, BLUE_PX), width: 72, height: 72 } });
  expect(await composeKey(null, NONE, null, overlays)).toEqual(await encode(composeKeyPixels(null, NONE, null, overlays), W, H));
});

/** 16 colours that differ from one another by at least 60 on some channel: one for each Key, and the last for the void. */
const SIXTEEN: number[][] = Array.from({ length: 16 }, (_, i) => [40 + 70 * (i % 4), 40 + 70 * (i >> 2), i % 2 === 0 ? 200 : 60]);

test("all 15 Key images, each its own colour, lie each exactly on its own Key slot, with black round it and, the void shown, the panel in the void", () => {
  const keys: Fitted[] = Array.from({ length: 15 }, (_, i) => ({ jpeg: new Uint8Array(), rgb: solid(72, 72, SIXTEEN[i]), width: 72, height: 72 }));
  const px = pixelsShown(PANEL_GREEN, keys, null, NONE);
  const counted = Array<number>(15).fill(0);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const key = keyAt(x, y);
    let want = GREEN_PX; // the void
    if (key !== null) {
      const s = keySlot(key);
      const on = x >= s.x && x < s.x + 72 && y >= s.y && y < s.y + 72;
      want = on ? SIXTEEN[key] : BLACK;
      if (on) counted[key]++;
    }
    if (at(px, x, y).join() !== want.join()) throw new Error(`(${x}, ${y}), ${key === null ? "void" : `Key ${key}`}, is ${at(px, x, y)}, not ${want}`);
  }
  expect(counted).toEqual(Array(15).fill(72 * 72)); // every slot lies whole inside its own window
  expect(Array.from({ length: 15 }, (_, i) => [keySlot(i).x, keySlot(i).y])).toEqual(
    [1, 101, 199].flatMap((y) => [5, 104, 203, 303, 402].map((x) => [x, y]))); // and the slots are the Module's own table
});

test("with the void shown, a whole-panel image with a colour of its own in every Key window and in the void comes back from /shown/key with each where it was put", async () => {
  h = await boot(); await h.joined();
  const c = await h.client();
  c.send({ type: "screen", module: "key", void: "shown" });
  await c.next((m) => m.type === "screen");
  const raw = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set(SIXTEEN[keyAt(x, y) ?? 15], (y * W + x) * 3);
  c.image({ type: "image", module: "key", panel: true }, new Uint8Array(await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()));
  await c.next((m) => m.type === "image");
  const told = await c.next((m) => m.type === "shown" && m.module === "key");
  let img = await decodeRgb(new Uint8Array(await (await h.http(`/shown/key?r=${told.r}`)).arrayBuffer()));
  // the picture told may be one composed before the write: wait for the one that holds the panel
  await until(() => h.fake.images("panel").length > 0);
  for (let tries = 0; tries < 100 && !near(pixel(img, 40, 37), SIXTEEN[0] as [number, number, number], 30); tries++) {
    await Bun.sleep(10);
    img = await decodeRgb(new Uint8Array(await (await h.http("/shown/key")).arrayBuffer()));
  }
  expect([img.width, img.height]).toEqual([W, H]);
  // Position is exact; colour is the JPEG's. Within 4 px of a window's edge a hard colour edge rings, so those are left out:
  // every other pixel, in every window's interior and in the void, is its own colour to within 30 a channel.
  const EDGE = 4, TOLERANCE = 30;
  const nearEdge = (x: number, y: number) => {
    for (let dy = -EDGE; dy <= EDGE; dy++) for (let dx = -EDGE; dx <= EDGE; dx++) {
      const xx = Math.min(W - 1, Math.max(0, x + dx)), yy = Math.min(H - 1, Math.max(0, y + dy));
      if (keyAt(xx, yy) !== keyAt(x, y)) return true;
    }
    return false;
  };
  const checked = Array<number>(16).fill(0);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (nearEdge(x, y)) continue;
    const where = keyAt(x, y) ?? 15;
    if (!near(pixel(img, x, y), SIXTEEN[where] as [number, number, number], TOLERANCE)) throw new Error(`(${x}, ${y}), ${where === 15 ? "void" : `Key ${where}`}, is ${pixel(img, x, y)}, not near ${SIXTEEN[where]}`);
    checked[where]++;
  }
  // each window's interior: 4 px in from every edge that has a neighbour (Key 7's is 72 x 70), and right up to the Screen's own edges
  const inner = (from: number, size: number, screen: number) => size - (from > 0 ? EDGE : 0) - (from + size < screen ? EDGE : 0);
  expect(checked.slice(0, 15)).toEqual(Array.from({ length: 15 }, (_, i) => keyWindow(i)).map((w) => inner(w.x, w.width, W) * inner(w.y, w.height, H)));
  expect(checked[7]).toBe(72 * 70);
  expect(checked[15]).toBeGreaterThan(15000); // and the void between them
});
