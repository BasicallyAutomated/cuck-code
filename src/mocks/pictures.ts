/**
 * Generated placeholder pictures for the image-generation mock: calm abstract landscapes (a sky, a sun, layered
 * hills) painted pixel by pixel from a seed, so a prompt always gives the same pictures and nothing third-party is
 * shipped. Pure TypeScript (no canvas): it runs in api.worker and in jsdom tests alike. `encodePng` writes them as
 * uncompressed PNGs (stored deflate blocks), which every engine decodes.
 */

/** RGB pixels, row by row, 3 bytes each. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array<ArrayBuffer>;
}

type Rgb = readonly [number, number, number];

/** A small deterministic generator (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A string's seed (FNV-1a). */
export function seedOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hsl(hue: number, saturation: number, lightness: number): Rgb {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = (((hue % 360) + 360) % 360) / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const [r, g, b] =
    sector < 1
      ? [chroma, second, 0]
      : sector < 2
        ? [second, chroma, 0]
        : sector < 3
          ? [0, chroma, second]
          : sector < 4
            ? [0, second, chroma]
            : sector < 5
              ? [second, 0, chroma]
              : [chroma, 0, second];
  const match = lightness - chroma / 2;
  return [Math.round((r + match) * 255), Math.round((g + match) * 255), Math.round((b + match) * 255)];
}

const mix = (a: Rgb, b: Rgb, amount: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * amount),
  Math.round(a[1] + (b[1] - a[1]) * amount),
  Math.round(a[2] + (b[2] - a[2]) * amount),
];

/** Paints one landscape of the given size from a seed. */
export function paintPicture(seed: number, width: number, height: number): Picture {
  const next = random(seed);
  const hue = next() * 360;
  const skyTop = hsl(hue, 0.45, 0.82);
  const skyLow = hsl(hue + 30, 0.55, 0.9);
  const sun = hsl(hue + 50, 0.7, 0.93);
  const sunX = 0.2 + next() * 0.6;
  const sunY = 0.2 + next() * 0.2;
  const sunR = 0.08 + next() * 0.06;
  const hills = Array.from({ length: 3 }, (_, layer) => ({
    base: 0.55 + layer * 0.13 + next() * 0.05,
    amplitude: 0.04 + next() * 0.05,
    frequency: 1 + next() * 2.5,
    phase: next() * Math.PI * 2,
    colour: hsl(hue + 140 + layer * 18, 0.3 + layer * 0.08, 0.62 - layer * 0.14),
  }));
  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const v = y / height;
    for (let x = 0; x < width; x += 1) {
      const u = x / width;
      let colour = mix(skyTop, skyLow, v);
      const dx = (u - sunX) * (width / height);
      const dy = v - sunY;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance < sunR) colour = sun;
      else if (distance < sunR * 1.6) colour = mix(sun, colour, (distance - sunR) / (sunR * 0.6));
      for (const hill of hills) {
        const ridge = hill.base + hill.amplitude * Math.sin(u * Math.PI * hill.frequency + hill.phase);
        if (v >= ridge) colour = mix(hill.colour, colour, Math.max(0, 0.15 - (v - ridge)) * 2);
      }
      const at = (y * width + x) * 3;
      pixels[at] = colour[0];
      pixels[at + 1] = colour[1];
      pixels[at + 2] = colour[2];
    }
  }
  return { width, height, pixels };
}

/** Twice the size, each pixel blended with its neighbours (a soft upscale). */
export function upscalePicture(source: Picture): Picture {
  const width = source.width * 2;
  const height = source.height * 2;
  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(source.height - 1, y / 2);
    const y0 = Math.floor(sy);
    const y1 = Math.min(source.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(source.width - 1, x / 2);
      const x0 = Math.floor(sx);
      const x1 = Math.min(source.width - 1, x0 + 1);
      const fx = sx - x0;
      for (let channel = 0; channel < 3; channel += 1) {
        const read = (px: number, py: number): number => source.pixels[(py * source.width + px) * 3 + channel] ?? 0;
        const top = read(x0, y0) * (1 - fx) + read(x1, y0) * fx;
        const bottom = read(x0, y1) * (1 - fx) + read(x1, y1) * fx;
        pixels[(y * width + x) * 3 + channel] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
  return { width, height, pixels };
}

/** The part of a picture inside a rectangle (pixels). */
export function cropPicture(source: Picture, left: number, top: number, width: number, height: number): Picture {
  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const from = ((top + y) * source.width + left) * 3;
    pixels.set(source.pixels.subarray(from, from + width * 3), y * width * 3);
  }
  return { width, height, pixels };
}

/** `fill`, with `source` laid over it at (left, top): an outpaint's new borders around the old picture. */
export function placePicture(fill: Picture, source: Picture, left: number, top: number): Picture {
  const pixels = new Uint8Array(fill.pixels);
  for (let y = 0; y < source.height; y += 1) {
    const from = y * source.width * 3;
    pixels.set(source.pixels.subarray(from, from + source.width * 3), ((top + y) * fill.width + left) * 3);
  }
  return { width: fill.width, height: fill.height, pixels };
}

/** `source` with the pixels `mask` marks (one byte per pixel, non-zero: repaint) taken from `fill`. */
export function repaintPicture(source: Picture, fill: Picture, mask: Uint8Array): Picture {
  const pixels = new Uint8Array(source.pixels);
  for (let index = 0; index < mask.length; index += 1) {
    if ((mask[index] ?? 0) === 0) continue;
    pixels[index * 3] = fill.pixels[index * 3] ?? 0;
    pixels[index * 3 + 1] = fill.pixels[index * 3 + 1] ?? 0;
    pixels[index * 3 + 2] = fill.pixels[index * 3 + 2] ?? 0;
  }
  return { width: source.width, height: source.height, pixels };
}

/** A mask marking the middle third of a picture: what an inpaint repaints when its mask cannot be read. */
export function centreMask(width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = Math.floor(height / 3); y < Math.ceil((height * 2) / 3); y += 1) {
    mask.fill(1, y * width + Math.floor(width / 3), y * width + Math.ceil((width * 2) / 3));
  }
  return mask;
}

// ── PNG ───────────────────────────────────────────────────────────────────────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Most bytes one stored deflate block holds. */
const STORED_BLOCK = 65_535;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

/** The picture as PNG bytes (8-bit RGB, no filtering, stored deflate). */
export function encodePng(picture: Picture): Uint8Array<ArrayBuffer> {
  const { width, height, pixels } = picture;
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw.set(pixels.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  const blocks = Math.max(1, Math.ceil(raw.length / STORED_BLOCK));
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let at = 2;
  for (let block = 0; block < blocks; block += 1) {
    const start = block * STORED_BLOCK;
    const length = Math.min(STORED_BLOCK, raw.length - start);
    zlib[at] = block === blocks - 1 ? 1 : 0;
    zlib[at + 1] = length & 0xff;
    zlib[at + 2] = length >>> 8;
    zlib[at + 3] = ~length & 0xff;
    zlib[at + 4] = (~length >>> 8) & 0xff;
    zlib.set(raw.subarray(start, start + length), at + 5);
    at += 5 + length;
  }
  new DataView(zlib.buffer).setUint32(at, adler32(raw));
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = 8;
  header[9] = 2;
  const parts = [
    Uint8Array.from(PNG_SIGNATURE),
    chunk('IHDR', header),
    chunk('IDAT', zlib),
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
