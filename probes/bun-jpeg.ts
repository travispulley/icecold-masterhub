/**
 * Proof without the device: Bun can make the JPEGs the Modules take.
 *
 *     bun probes/bun-jpeg.ts            (Bun auto-installs sharp on first run)
 *
 * Every JPEG proven on the Modules came from Pillow (quality 85, optimize off, progressive off):
 * SOI, APP0 JFIF 1.01, DQT x2, SOF0 (baseline), DHT x4 with the standard tables, SOS.
 * This fits an odd-sized picture to the three Screen sizes with sharp (libvips), as the Service will,
 * and checks each result has exactly that structure. sharp leaves out APP0, so the 18 bytes Pillow
 * writes are spliced in after SOI. Also times the whole-panel fit and encode, the idle picture's cost.
 * Sends nothing to any Module.
 */

import sharp from "sharp";

// The APP0 segment Pillow writes: JFIF 1.01, no units, density 1:1, no thumbnail.
const APP0 = Uint8Array.of(0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00);
// Class/id byte and the 16 code-length counts of the four standard tables (JPEG Annex K), as Pillow writes them.
// Optimised tables would have other counts; they are reported to black out the Key Screen.
const STANDARD_DHT = [
  "00 00 01 05 01 01 01 01 01 01 00 00 00 00 00 00 00",
  "10 00 02 01 03 03 02 04 03 05 05 04 04 00 00 01 7d",
  "01 00 03 01 01 01 01 01 01 01 01 01 00 00 00 00 00",
  "11 00 02 01 02 04 04 03 04 07 05 04 04 00 01 02 77",
];
const WANT_MARKERS = "e0 db db c0 c4 c4 c4 c4 da";
const SIZES = { key: [72, 72], panel: [480, 272], dial: [240, 240] } as const;

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");

/** What the Service does to every picture: scale to cover, centre-crop, baseline JPEG, standard tables, JFIF. */
async function fit(input: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const jpeg = await sharp(input)
    .resize(w, h, { fit: "cover", position: "centre" })
    .removeAlpha()
    .jpeg({ quality: 85, progressive: false, optimiseCoding: false, mozjpeg: false, chromaSubsampling: "4:2:0" })
    .toBuffer();
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) return jpeg;
  return new Uint8Array([...jpeg.subarray(0, 2), ...APP0, ...jpeg.subarray(2)]);
}

/** Markers from SOI to SOS, the Huffman table heads, and the frame size. */
function inspect(b: Uint8Array) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error("no SOI");
  const markers: string[] = [], dht: string[] = [];
  let size = "";
  for (let i = 2; i < b.length; ) {
    const m = b[i + 1], n = (b[i + 2] << 8) | b[i + 3];
    markers.push(m.toString(16).padStart(2, "0"));
    if (m === 0xc4) dht.push(hex(b.subarray(i + 4, i + 4 + 17)));
    if (m === 0xc0) size = `${(b[i + 7] << 8) | b[i + 8]}x${(b[i + 5] << 8) | b[i + 6]}`;
    if (m === 0xe0 && hex(b.subarray(i, i + 18)) !== hex(APP0)) throw new Error("APP0 is not Pillow's JFIF segment");
    if (m === 0xda) break;
    i += 2 + n;
  }
  return { markers: markers.join(" "), dht, size };
}

// An odd-sized, busy source picture (gradient plus noise) as PNG, like a Client might send.
const W = 613, H = 401, raw = new Uint8Array(W * H * 3);
for (let i = 0; i < W * H; i++) raw.set([((i % W) * 255) / W, Math.random() * 255, (Math.floor(i / W) * 255) / H], i * 3);
const png = await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();

let ok = true;
for (const [name, [w, h]] of Object.entries(SIZES)) {
  const jpeg = await fit(png, w, h);
  const { markers, dht, size } = inspect(jpeg);
  const pass = markers === WANT_MARKERS && size === `${w}x${h}` && dht.join("|") === STANDARD_DHT.join("|");
  ok &&= pass;
  console.log(`${name}: ${size}, ${jpeg.length} bytes, markers ${markers}, standard tables ${dht.join("|") === STANDARD_DHT.join("|")} -> ${pass ? "ok" : "WRONG"}`);
}

const t = performance.now();
for (let i = 0; i < 30; i++) await fit(png, 480, 272);
console.log(`whole-panel fit and encode: ${((performance.now() - t) / 30).toFixed(1)} ms a frame`);
console.log(ok ? "PASS: Bun makes JPEGs with the structure the Modules were proven on" : "FAIL");
process.exit(ok ? 0 : 1);
