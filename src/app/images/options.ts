/**
 * The choices image generation offers (shapes, counts, outpaint directions) in the order the UI lists them: one
 * table, so the Images tab's composer, the editor and the generation card agree. A team narrows them here.
 */
import type { ImageAspect, OutpaintDirection } from '../../api/contract/index.ts';

export const IMAGE_ASPECTS = ['square', 'landscape', 'portrait', 'wide'] as const satisfies readonly ImageAspect[];

/** Width over height of each shape (the crop preview's frame). */
export const ASPECT_RATIOS: Readonly<Record<ImageAspect, number>> = {
  square: 1,
  landscape: 4 / 3,
  portrait: 3 / 4,
  wide: 16 / 9,
};

/** How many pictures a prompt may ask for. */
export const IMAGE_COUNTS = [1, 2, 4] as const;
export const DEFAULT_IMAGE_COUNT = 4;

export const OUTPAINT_DIRECTIONS = [
  'all',
  'left',
  'right',
  'up',
  'down',
] as const satisfies readonly OutpaintDirection[];
