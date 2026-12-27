/**
 * Design variant "dusk": the main brand in warm light. The same tonal layers, squared corners and red thread, on
 * warm stone greys by day and a warm near-black after dark, with warm-tinted shadows, gentler interaction shades
 * and slightly slower motion. Every pair still clears the WCAG minimums `pnpm brand:check` enforces.
 *
 * Derived from the main brand: everything not listed here follows brand/brand.config.ts.
 * Preview: `pnpm brand:use dusk`. Make it the brand: `pnpm brand:promote dusk`. See docs/rebranding.md.
 */
import { brand as base } from '../brand.config.ts';
import { defineBrand } from '../types.ts';

export const brand = defineBrand({
  ...base,
  color: {
    ...base.color,
    bg: { light: '#F5F4F1', dark: '#12100E' },
    surface: { light: '#FFFEFC', dark: '#1B1916' },
    surfaceRaised: { light: '#FAF9F6', dark: '#23201C' },
    surfaceSunken: { light: '#E8E5DF', dark: '#0C0B09' },
    border: { light: '#E8E5DF', dark: '#0C0B09' },
    borderStrong: { light: '#7A746B', dark: '#8C857B' },
    fg: { light: '#1C1917', dark: '#F3F1EC' },
    fgMuted: { light: '#3F3A35', dark: '#D6D2CB' },
    fgSubtle: { light: '#5C564F', dark: '#A8A29A' },
    accent: { light: '#1C1917', dark: '#F3F1EC' },
    accentFg: { light: '#FFFEFC', dark: '#12100E' },
    accentSubtle: { light: '#ECE9E3', dark: '#2A2622' },
    dangerFg: { light: '#FFFEFC', dark: '#12100E' },
    selection: { light: '#F3DCC8', dark: '#4A3626' },
    overlay: { light: 'rgb(28 25 23 / 0.4)', dark: 'rgb(0 0 0 / 0.66)' },
    scrollbarThumb: { light: '#CFCAC2', dark: '#3D3832' },
    scrollbarThumbHover: { light: '#A39C92', dark: '#57514A' },
    messageUser: { light: '#ECE9E3', dark: '#2A2622' },
    messageUserFg: { light: '#1C1917', dark: '#F3F1EC' },
    messageAssistant: { light: '#F5F4F1', dark: '#12100E' },
    codeBg: { light: '#F5F4F1', dark: '#0C0B09' },
    codeFg: { light: '#1C1917', dark: '#E7E4DE' },
  },

  // Softer hover and pressed shades.
  derive: { hoverMix: 2, activeMix: 4 },

  // The main brand's contact shadow, tinted with the warm ink by day.
  shadow: {
    sm: { light: '0 1px 3px rgb(28 25 23 / 0.08)', dark: '0 1px 3px rgb(0 0 0 / 0.5)' },
    md: { light: '0 1px 3px rgb(28 25 23 / 0.1)', dark: '0 1px 3px rgb(0 0 0 / 0.5)' },
    lg: {
      light: '0 1px 3px rgb(28 25 23 / 0.1), 0 12px 32px -12px rgb(28 25 23 / 0.18)',
      dark: '0 1px 3px rgb(0 0 0 / 0.5), 0 12px 32px -12px rgb(0 0 0 / 0.6)',
    },
  },

  // An evening pace: every transition a little slower.
  motion: {
    ...base.motion,
    duration: { fast: '140ms', base: '220ms', slow: '340ms' },
  },
});
