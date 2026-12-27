/** QrCode's drawing: the text encoded by uqr (MIT) as one SVG path of module squares, inside the quiet zone. */
import { encode } from 'uqr';
import type { QrCodeProps } from '../../types.ts';

export type QrErrorCorrection = NonNullable<QrCodeProps['errorCorrection']>;

/** Light modules around the code (ISO/IEC 18004's quiet zone). */
const QUIET_ZONE = 4;

/** SVG path commands for one module: move to its corner, then a unit square. */
const MODULE = { move: 'M', square: 'h1v1h-1z' } as const;

/** One `M x,y h1 v1 h-1 z` square per dark module: a single path, however dense the code. */
export function qrPath(value: string, errorCorrection: QrErrorCorrection) {
  const { data, size } = encode(value, { ecc: errorCorrection, border: 0 });
  let path = '';
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `${MODULE.move}${String(x + QUIET_ZONE)},${String(y + QUIET_ZONE)}${MODULE.square}`;
    });
  });
  return { path, side: size + 2 * QUIET_ZONE };
}
