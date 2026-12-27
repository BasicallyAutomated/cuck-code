/**
 * QrCode — the text encoded on the device (uqr, MIT: no network, no string sink) and drawn as one SVG path of
 * module squares, a `role="img"` named by `label`. The plate keeps the light scheme's surface and ink in dark mode and
 * in forced colours, with the four-module quiet zone scanners need around it (./qr.ts).
 */
import { useMemo } from 'react';
import type { QrCodeProps } from '../../types.ts';
import { qrPath } from './qr.ts';
import styles from './QrCode.module.css';

export function QrCode({ value, label, size = 'md', errorCorrection = 'M' }: QrCodeProps) {
  const { path, side } = useMemo(() => qrPath(value, errorCorrection), [value, errorCorrection]);
  return (
    <div className={styles['qr-code']} data-ui="qr-code" data-size={size}>
      <svg
        className={styles['svg']}
        data-ui="qr-code-image"
        role="img"
        aria-label={label}
        viewBox={`0 0 ${String(side)} ${String(side)}`}
        shapeRendering="crispEdges"
      >
        <path className={styles['modules']} d={path} />
      </svg>
    </div>
  );
}
