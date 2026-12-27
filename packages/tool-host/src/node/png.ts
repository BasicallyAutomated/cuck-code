/**
 * The smallest PNG writer a screenshot needs (A3.23): 8-bit RGB, not interlaced, one IDAT, rows unfiltered, deflated
 * with Node's zlib. Plus reading a PNG's size from its IHDR, and an X11 `xwd` dump (ZPixmap, 24 or 32 bits per
 * pixel, true colour) turned into RGB pixels, so a Linux worker needs no image library to send its screen.
 */
import { crc32, deflateSync } from 'node:zlib';

export interface RgbImage {
  readonly width: number;
  readonly height: number;
  /** width × height × 3 bytes, row by row. */
  readonly rgb: Uint8Array;
}

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.byteLength, 0);
  head.write(type, 4, 'latin1');
  const body = Buffer.concat([head.subarray(4), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([head.subarray(0, 4), body, tail]);
}

export function encodePng(image: RgbImage): Uint8Array {
  const { width, height, rgb } = image;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** A PNG's width and height (its IHDR), or null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
  if (bytes.byteLength < 24 || !SIGNATURE.every((byte, index) => bytes[index] === byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
}

/** Scales down (never up) so the longest edge is at most `maxEdge`, nearest neighbour. */
export function fitWithin(image: RgbImage, maxEdge: number | undefined): RgbImage {
  const longest = Math.max(image.width, image.height);
  if (maxEdge === undefined || longest <= maxEdge) return image;
  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(image.height - 1, Math.floor(y / scale));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(image.width - 1, Math.floor(x / scale));
      const from = (sy * image.width + sx) * 3;
      rgb.set(image.rgb.subarray(from, from + 3), (y * width + x) * 3);
    }
  }
  return { width, height, rgb };
}

/** How far right a mask's lowest bit sits, and how many bits it has. */
function maskShift(mask: number): { readonly shift: number; readonly bits: number } {
  let shift = 0;
  while (shift < 32 && ((mask >>> shift) & 1) === 0) shift += 1;
  let bits = 0;
  while (shift + bits < 32 && ((mask >>> (shift + bits)) & 1) === 1) bits += 1;
  return { shift, bits };
}

/** An `xwd -root` dump as RGB; throws for a layout it does not read (only ZPixmap true colour at 24/32 bpp). */
export function decodeXwd(bytes: Uint8Array): RgbImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 100) throw new Error('not an xwd dump');
  // The header is written most significant byte first.
  const field = (index: number): number => view.getUint32(index * 4, false);
  const headerSize = field(0);
  const [format, width, height, byteOrder, bpp, stride] = [
    field(2),
    field(4),
    field(5),
    field(7),
    field(11),
    field(12),
  ];
  const [redMask, greenMask, blueMask, ncolors] = [field(14), field(15), field(16), field(19)];
  if (field(1) !== 7 || format !== 2) throw new Error('not a ZPixmap xwd dump');
  if (bpp !== 32 && bpp !== 24) throw new Error(`xwd at ${String(bpp)} bits per pixel`);
  const start = headerSize + ncolors * 12;
  if (width === 0 || height === 0 || start + stride * height > bytes.byteLength) throw new Error('truncated xwd dump');
  const masks = [redMask, greenMask, blueMask].map(maskShift);
  const rgb = new Uint8Array(width * height * 3);
  const step = bpp / 8;
  const little = byteOrder === 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = start + y * stride + x * step;
      const pixel =
        step === 4
          ? view.getUint32(at, little)
          : little
            ? (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16)
            : ((bytes[at] ?? 0) << 16) | ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0);
      masks.forEach(({ shift, bits }, channel) => {
        const value = (pixel >>> shift) & ((1 << bits) - 1);
        rgb[(y * width + x) * 3 + channel] =
          bits >= 8 ? value >>> (bits - 8) : Math.round((value * 255) / ((1 << bits) - 1));
      });
    }
  }
  return { width, height, rgb };
}
