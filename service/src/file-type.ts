// The type of a file from its first bytes. Pure, so both the server (which serves an upload by it) and the drawing kit in an
// Applet's Worker (which opens only these four pictures) use the one test.

/**
 * The type of an uploaded file, from its first bytes: one of the pictures a `picture` setting takes, else plain bytes. So no
 * upload is ever served as a page or a script, and no other format reaches a decoder, whatever it holds.
 */
export function fileType(b: Uint8Array): string {
  const at = (i: number, text: string) => [...text].every((ch, j) => b[i + j] === ch.charCodeAt(0));
  if (b[0] === 0x89 && at(1, "PNG\r\n\x1a\n")) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  return "application/octet-stream";
}

/** How many first bytes fileType reads. */
export const FILE_TYPE_BYTES = 12;
