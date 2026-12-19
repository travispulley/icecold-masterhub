// The JPEG shape the Modules were proven on (protocol.md "Images"), which the simulated MasterHub checks every picture against.
// Ported from probes/bun-jpeg.ts. The tests' picture helpers (test/jpeg-shape.ts) make JPEGs of this shape.

/** The APP0 segment Pillow writes: JFIF 1.01, no units, density 1:1, no thumbnail. */
export const APP0 = Uint8Array.of(0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00);
// Class/id byte and the 16 code-length counts of the four standard tables (JPEG Annex K), as Pillow writes them.
const STANDARD_DHT = [
  "00 00 01 05 01 01 01 01 01 01 00 00 00 00 00 00 00",
  "10 00 02 01 03 03 02 04 03 05 05 04 04 00 00 01 7d",
  "01 00 03 01 01 01 01 01 01 01 01 01 00 00 00 00 00",
  "11 00 02 01 02 04 04 03 04 07 05 04 04 00 01 02 77",
].join("|");

export const PROVEN_MARKERS = "e0 db db c0 c4 c4 c4 c4 da";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");

/** Markers from SOI to SOS, whether the four Huffman tables are the standard ones, and the frame size. Throws on a JPEG it cannot walk or whose APP0 is not Pillow's. */
export function inspectJpeg(b: Uint8Array): { markers: string; standardTables: boolean; width: number; height: number } {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error("no SOI");
  const markers: string[] = [], dht: string[] = [];
  let width = 0, height = 0;
  for (let i = 2; i < b.length; ) {
    if (b[i] !== 0xff) throw new Error(`no marker at ${i}`);
    const m = b[i + 1], n = (b[i + 2] << 8) | b[i + 3];
    if (i + 2 + n > b.length) throw new Error("truncated segment");
    markers.push(m.toString(16).padStart(2, "0"));
    if (m === 0xc4) dht.push(hex(b.subarray(i + 4, i + 4 + 17)));
    if (m >= 0xc0 && m <= 0xc2) { height = (b[i + 5] << 8) | b[i + 6]; width = (b[i + 7] << 8) | b[i + 8]; }
    if (m === 0xe0 && hex(b.subarray(i, i + 18)) !== hex(APP0)) throw new Error("APP0 is not Pillow's JFIF segment");
    if (m === 0xda) return { markers: markers.join(" "), standardTables: dht.join("|") === STANDARD_DHT, width, height };
    i += 2 + n;
  }
  throw new Error("no SOS");
}
