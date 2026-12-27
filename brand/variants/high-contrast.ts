/**
 * Design variant "high-contrast": the main brand, accessibility first. Black ink on white by day and the reverse at
 * night (every text pair well above its WCAG minimum, body text above 17:1), edges that hold 3:1 on their own (the
 * one place the brand draws lines), a deeper thread red, stronger hover and pressed shades, a 3px focus ring and a
 * heavier icon pen. Same eye, same type, same shapes.
 *
 * Derived from the main brand: everything not listed here follows brand/brand.config.ts.
 * Preview: `pnpm brand:use high-contrast`. Make it the brand: `pnpm brand:promote high-contrast`.
 */
import { brand as base } from '../brand.config.ts';
import { defineBrand } from '../types.ts';

export const brand = defineBrand({
  ...base,
  color: {
    ...base.color,
    bg: { light: '#FAFAFB', dark: '#050505' },
    surface: { light: '#FFFFFF', dark: '#0D0D0D' },
    surfaceRaised: { light: '#FFFFFF', dark: '#151515' },
    surfaceSunken: { light: '#F0F1F3', dark: '#000000' },
    border: { light: '#6B7280', dark: '#8A8A8A' },
    borderStrong: { light: '#30363F', dark: '#C8C8C8' },
    fg: { light: '#030712', dark: '#FFFFFF' },
    fgMuted: { light: '#111827', dark: '#F5F5F5' },
    fgSubtle: { light: '#262D38', dark: '#E2E2E2' },
    accent: { light: '#030712', dark: '#FFFFFF' },
    accentFg: { light: '#FFFFFF', dark: '#050505' },
    accentSubtle: { light: '#E5E7EB', dark: '#2A2A2A' },
    danger: { light: '#991B1B', dark: '#FCA5A5' },
    dangerFg: { light: '#FFFFFF', dark: '#050505' },
    dangerSubtle: { light: '#FDE8E8', dark: '#3A1616' },
    success: { light: '#065F46', dark: '#6EE7B7' },
    successSubtle: { light: '#E3F5EC', dark: '#0F2A1E' },
    warning: { light: '#7C3A03', dark: '#FCD34D' },
    warningSubtle: { light: '#FDF0DF', dark: '#2E2410' },
    focusRing: { light: '#1D4ED8', dark: '#93C5FD' },
    selection: { light: '#BFDBFE', dark: '#1E3A8A' },
    overlay: { light: 'rgb(3 7 18 / 0.5)', dark: 'rgb(0 0 0 / 0.72)' },
    scrollbarThumb: { light: '#6B7280', dark: '#8A8A8A' },
    scrollbarThumbHover: { light: '#374151', dark: '#BDBDBD' },
    messageUser: { light: '#F0F1F3', dark: '#1F1F1F' },
    messageUserFg: { light: '#030712', dark: '#FFFFFF' },
    messageAssistant: { light: '#FAFAFB', dark: '#050505' },
    codeBg: { light: '#F0F1F3', dark: '#000000' },
    codeFg: { light: '#030712', dark: '#F5F5F5' },
    motif: { light: '#991B1B', dark: '#FCA5A5' },
    // Every scope one step deeper by day and lighter at night.
    syntax: {
      ...base.color.syntax,
      builtIn: { light: '#4C1D95', dark: '#DDD6FE' },
      type: { light: '#4C1D95', dark: '#DDD6FE' },
      literal: { light: '#7C2D12', dark: '#FED7AA' },
      number: { light: '#7C2D12', dark: '#FED7AA' },
      symbol: { light: '#7C2D12', dark: '#FED7AA' },
      selector: { light: '#7C2D12', dark: '#FED7AA' },
      string: { light: '#14532D', dark: '#BBF7D0' },
      regexp: { light: '#14532D', dark: '#BBF7D0' },
      function: { light: '#1E3A8A', dark: '#BFDBFE' },
      title: { light: '#1E3A8A', dark: '#BFDBFE' },
      link: { light: '#1E3A8A', dark: '#BFDBFE' },
      attr: { light: '#1E3A8A', dark: '#C7D2FE' },
      property: { light: '#1E3A8A', dark: '#C7D2FE' },
      tag: { light: '#4C1D95', dark: '#DDD6FE' },
      comment: { light: '#374151', dark: '#D4D4D4' },
      meta: { light: '#374151', dark: '#D4D4D4' },
      punctuation: { light: '#1F2937', dark: '#D4D4D4' },
      operator: { light: '#1F2937', dark: '#D4D4D4' },
      variable: { light: '#111827', dark: '#F5F5F5' },
      params: { light: '#030712', dark: '#F5F5F5' },
      addition: { light: '#065F46', dark: '#6EE7B7' },
      deletion: { light: '#991B1B', dark: '#FCA5A5' },
    },
  },

  // Hover and pressed states you can see at a glance.
  derive: { hoverMix: 6, activeMix: 10 },

  icon: { ...base.icon, strokeWidth: 2.5 },

  focusRing: { width: '3px', offset: '2px' },
});
