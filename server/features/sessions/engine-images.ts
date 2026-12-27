/**
 * Which attached pictures go to a Claude Code turn as image content blocks (./claude-turn.ts). A block stays in Claude
 * Code's own session history and is sent again with every later `--resume` turn, so a picture the Messages API
 * refuses would fail that turn AND every turn after it: the session would be poisoned. So a picture goes as a block
 * only when it is certainly acceptable, and otherwise as a file path only (Claude Code can still open it):
 *
 *  - its ENCODED size is at most `MAX_IMAGE_BASE64_CHARS` (the API's 5 MB image limit, read on the base64 text, so a
 *    raw file of at most ~3.75 MB);
 *  - its leading bytes are the format it was declared as (the mime type is the uploader's claim);
 *  - its width and height can be read and are at most `MAX_IMAGE_SIDE` pixels (the API refuses larger sides).
 *
 * Nothing is reshaped here (no resize or orientation fix): a picture outside these rules is simply not a block.
 */
import type { StreamImage } from '../engines/claude-stream.ts';

/** The most base64 characters one image block carries (5,000,000: the API's limit, in decimal megabytes). */
export const MAX_IMAGE_BASE64_CHARS = 5_000_000;
/** The longest side, in pixels, a picture sent as a block may have. */
export const MAX_IMAGE_SIDE = 8_000;

type ImageType = StreamImage['mediaType'];

/** The format the bytes are, by their signature; null for anything else. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const at = (index: number, ...values: number[]) => values.every((value, offset) => bytes[index + offset] === value);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** The picture's width and height from its header; null when they cannot be read. */
export function imageSize(bytes: Uint8Array, type: ImageType): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fits = (offset: number, length: number) => offset >= 0 && offset + length <= bytes.length;
  switch (type) {
    case 'image/png':
      return fits(16, 8) ? { width: view.getUint32(16), height: view.getUint32(20) } : null;
    case 'image/gif':
      return fits(6, 4) ? { width: view.getUint16(6, true), height: view.getUint16(8, true) } : null;
    case 'image/webp':
      return webpSize(bytes, view, fits);
    case 'image/jpeg':
      return jpegSize(bytes, view, fits);
  }
}

function webpSize(
  bytes: Uint8Array,
  view: DataView,
  fits: (offset: number, length: number) => boolean,
): { width: number; height: number } | null {
  if (!fits(12, 4)) return null;
  const chunk = String.fromCharCode(...bytes.subarray(12, 16));
  const u24 = (offset: number) =>
    view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
  if (chunk === 'VP8X' && fits(24, 6)) return { width: u24(24) + 1, height: u24(27) + 1 };
  if (chunk === 'VP8 ' && fits(26, 4))
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  if (chunk === 'VP8L' && fits(21, 4)) {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

function jpegSize(
  bytes: Uint8Array,
  view: DataView,
  fits: (offset: number, length: number) => boolean,
): { width: number; height: number } | null {
  let offset = 2;
  while (fits(offset, 4)) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1] ?? 0;
    // A start-of-frame marker (not DHT, JPG or DAC) holds the size: precision, height, width.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return fits(offset + 5, 4) ? { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) } : null;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}

/** The picture as an image block, or null: it goes as a file path only (see the file header). */
export function engineImageOf(bytes: Uint8Array, declared: string): StreamImage | null {
  if (Math.ceil(bytes.length / 3) * 4 > MAX_IMAGE_BASE64_CHARS) return null;
  const type = sniffImage(bytes);
  if (type === null || type !== declared) return null;
  const size = imageSize(bytes, type);
  if (size === null || size.width < 1 || size.height < 1) return null;
  if (size.width > MAX_IMAGE_SIDE || size.height > MAX_IMAGE_SIDE) return null;
  return { mediaType: type, data: Buffer.from(bytes).toString('base64') };
}
