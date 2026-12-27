/**
 * The 3D views' colours, from the brand's tokens (light: no 3D code). A WebGL scene paints concrete colours, so the
 * tokens are resolved where the view sits (packages/ui/src/lib/resolved-tokens.ts) and read again when the scheme or theme
 * changes; a rebrand restyles every 3D view without a literal in TypeScript.
 *
 *  - `background`, `grid`, `gridMinor`: the stage and the floor grid, like any sunken surface and its hairlines.
 *  - `sky`, `ground`, `key`, `fill`: the lights. They take the brand's hue at a fixed brightness (the runtime
 *    lifts them), so a model reads the same in the light and dark schemes instead of going dim with the surfaces.
 *  - `accent` and `series`: for scene content of a library part (a highlighted part, data in 3D), in the chart
 *    palette's order, never another colour.
 *
 * Scene content reads them with `useScene3DPalette()` inside a Scene3D.
 */
import { createContext, use } from 'react';
import type { TokenName } from '../../lib/resolved-tokens.ts';

export const SCENE_PALETTE = {
  background: '--cc-color-surface-sunken',
  grid: '--cc-color-border-strong',
  gridMinor: '--cc-color-border',
  sky: '--cc-color-surface-raised',
  ground: '--cc-color-surface-sunken',
  key: '--cc-color-bg',
  fill: '--cc-color-accent-subtle',
  accent: '--cc-color-accent',
  series1: '--cc-color-chart-1',
  series2: '--cc-color-chart-2',
  series3: '--cc-color-chart-3',
  series4: '--cc-color-chart-4',
  series5: '--cc-color-chart-5',
} as const satisfies Readonly<Record<string, TokenName>>;

/** Each palette slot as a resolved `#rrggbb` colour. */
export type Scene3DPalette = Readonly<Record<keyof typeof SCENE_PALETTE, string>>;

const channels = (hex: string): number[] =>
  [1, 3, 5, 7].map((start) => Number.parseInt(hex.slice(start, start + 2) || 'ff', 16));

const toHex = (values: readonly number[]): string =>
  `#${values.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;

/**
 * Every slot as an opaque `#rrggbb`: a translucent token (`#rrggbbaa`, a hairline over its surface) is blended over
 * the background the way the page would show it, since a 3D engine has no surface beneath to blend with. A value
 * that is not hex (an engine without a canvas to convert colours) is passed through.
 */
export function flattenPalette(raw: Readonly<Record<keyof typeof SCENE_PALETTE, string>>): Scene3DPalette {
  const hex = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
  const base = hex.test(raw.background) ? channels(raw.background).slice(0, 3) : [255, 255, 255];
  const out = {} as Record<keyof typeof SCENE_PALETTE, string>;
  for (const key of Object.keys(raw) as (keyof typeof SCENE_PALETTE)[]) {
    const value = raw[key];
    if (!hex.test(value)) {
      out[key] = value;
      continue;
    }
    const [r = 0, g = 0, b = 0, a = 255] = channels(value);
    const alpha = a / 255;
    out[key] = toHex([r, g, b].map((channel, index) => channel * alpha + (base[index] ?? 255) * (1 - alpha)));
  }
  return out;
}

export const Scene3DPaletteContext = createContext<Scene3DPalette | null>(null);

/** The brand's colours for scene content, resolved for the scheme the Scene3D is shown in. */
export function useScene3DPalette(): Scene3DPalette {
  const palette = use(Scene3DPaletteContext);
  if (palette === null) throw new Error('useScene3DPalette: scene content renders inside a Scene3D');
  return palette;
}
