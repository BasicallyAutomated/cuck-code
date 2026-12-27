/**
 * Low-contrast fixture: the reference brand with a few colors that miss the WCAG bars. validateBrand
 * (and therefore `brand:check` and the Vite build) must fail on it — one miss per contrast rule family.
 * Built on the frozen reference fixture, not the editable default brand, so its expected ratios never move.
 */
import { defineBrand } from '../../../brand/types.ts';
import { brand as base } from './reference.ts';

export const brand = defineBrand({
  ...base,
  color: {
    ...base.color,
    // Body text: light-grey subtle text on a near-white page, dark grey on a near-black one.
    fgSubtle: { light: '#bdb8c9', dark: '#4e475f' },
    // Text on fill: label colors close to the accent they sit on.
    accentFg: { light: '#93519f', dark: '#b98bc9' },
    // Non-text indicator: a focus ring almost the color of the surfaces.
    focusRing: { light: '#efedf5', dark: '#221e2b' },
    syntax: {
      ...base.color.syntax,
      // Syntax: comments that disappear into the code background.
      comment: { light: '#d4d0de', dark: '#2c2738' },
    },
  },
});
