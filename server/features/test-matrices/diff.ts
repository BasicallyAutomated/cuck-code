/**
 * A screenshot against its baseline (A4.5, pure). A pixel CHANGED when any channel moved more than `tolerance`
 * (0–255: anti-aliasing and sub-pixel text land under it); the shot CHANGED when the share of changed pixels is over
 * `thresholdShare` (0–1), or the sizes differ. The diff image shows the current shot greyed with every changed pixel
 * in red, so the diff view points at what moved.
 */
import type { Rgba } from './png.ts';

export interface DiffOptions {
  readonly tolerance: number;
  readonly thresholdShare: number;
}

export interface DiffResult {
  readonly changedPixels: number;
  readonly totalPixels: number;
  /** changedPixels / totalPixels (1 when the sizes differ). */
  readonly share: number;
  readonly sizeChanged: boolean;
  readonly changed: boolean;
  readonly diff: Rgba;
}

/** Over the threshold (verify-test-matrices' `no-threshold` mutant answers never). */
export function overThreshold(share: number, thresholdShare: number): boolean {
  return share > thresholdShare;
}

export function diffImages(
  baseline: Rgba,
  current: Rgba,
  options: DiffOptions,
  over: (share: number, thresholdShare: number) => boolean = overThreshold,
): DiffResult {
  const { width, height } = current;
  const total = width * height;
  const diff = new Uint8Array(total * 4);
  const sizeChanged = baseline.width !== width || baseline.height !== height;
  let changedPixels = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const r = current.data[at] ?? 0;
      const g = current.data[at + 1] ?? 0;
      const b = current.data[at + 2] ?? 0;
      let moved = sizeChanged && (x >= baseline.width || y >= baseline.height);
      if (!moved) {
        const from = (y * baseline.width + x) * 4;
        for (let c = 0; c < 4; c += 1) {
          if (Math.abs((current.data[at + c] ?? 0) - (baseline.data[from + c] ?? 0)) > options.tolerance) {
            moved = true;
            break;
          }
        }
      }
      if (moved) {
        changedPixels += 1;
        diff[at] = 230;
        diff[at + 1] = 20;
        diff[at + 2] = 60;
      } else {
        const grey = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        const faded = Math.round(200 + grey * 0.2);
        diff[at] = faded;
        diff[at + 1] = faded;
        diff[at + 2] = faded;
      }
      diff[at + 3] = 255;
    }
  }
  const share = sizeChanged ? 1 : total === 0 ? 0 : changedPixels / total;
  return {
    changedPixels,
    totalPixels: total,
    share,
    sizeChanged,
    changed: sizeChanged || over(share, options.thresholdShare),
    diff: { width, height, data: diff },
  };
}
