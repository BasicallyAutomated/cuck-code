/**
 * Whether a screenshot shows something (A2c.3's real-GPU check): decodes a PNG (8-bit, not interlaced: what Chromium
 * writes) and counts its distinct colours and the share of pixels that are not the most common one. A blank or
 * single-colour page has one colour and a share near zero; a drawn scene has many. No image library: node:zlib only.
 */
import { inflateSync } from 'node:zlib';

export interface PngStats {
  readonly width: number;
  readonly height: number;
  readonly distinctColors: number;
  /** The share (0..1) of sampled pixels that differ from the most common colour. */
  readonly drawnShare: number;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function pngStats(png: Buffer): PngStats {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  const parts: Buffer[] = [];
  for (let at = 8; at + 8 <= png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data.readUInt8(8);
      colorType = data.readUInt8(9);
      interlace = data.readUInt8(12);
    } else if (type === 'IDAT') parts.push(data);
    else if (type === 'IEND') break;
    at += 12 + length;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : colorType === 4 ? 2 : 0;
  if (depth !== 8 || interlace !== 0 || channels === 0) throw new Error('unsupported PNG');
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const rows: Buffer[] = [];
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw.readUInt8(y * (stride + 1));
    const row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? (row[x - channels] ?? 0) : 0;
      const up = previous[x] ?? 0;
      const upLeft = x >= channels ? (previous[x - channels] ?? 0) : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      row[x] = ((row[x] ?? 0) + add) & 0xff;
    }
    rows.push(row);
    previous = row;
  }
  const counts = new Map<string, number>();
  let sampled = 0;
  for (let y = 0; y < height; y += 3) {
    const row = rows[y];
    if (row === undefined) continue;
    for (let x = 0; x < width; x += 3) {
      const key = row.subarray(x * channels, x * channels + channels).toString('hex');
      counts.set(key, (counts.get(key) ?? 0) + 1);
      sampled += 1;
    }
  }
  const commonest = Math.max(0, ...counts.values());
  return {
    width,
    height,
    distinctColors: counts.size,
    drawnShare: sampled === 0 ? 0 : (sampled - commonest) / sampled,
  };
}

/** Renderer strings that mean software GL (no GPU behind the picture). */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|microsoft basic/i;

/** `software` when the unmasked renderer names a CPU rasteriser, else `hardware`; empty or unknown is `software` (unproven). */
export function classifyRenderer(renderer: string): 'hardware' | 'software' {
  return renderer.trim() === '' || SOFTWARE.test(renderer) ? 'software' : 'hardware';
}
