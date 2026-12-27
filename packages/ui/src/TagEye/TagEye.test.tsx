/**
 * TagEye in jsdom (no cascade, so no motion: ./TagEye.browser.test.tsx measures the morph and reduced motion): one
 * decorative drawing that is the logo at rest and the eye while watching, the same element across the change (its
 * strokes transition; a remount would jump), in the logo's inks or one ink, and nothing without a host logo.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { installKitBrand, kitBrand } from '../adapters/brand.ts';
import { TagEye } from './TagEye.tsx';

afterEach(cleanup);

const eye = (container: HTMLElement) => container.querySelector('svg[data-ui="tag-eye"]');

describe('TagEye', () => {
  it('is the logo at rest: the two tags (two strokes each) around the iris, decorative', () => {
    const { container } = render(<TagEye />);
    const svg = eye(container);
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('data-state', 'rest');
    expect(svg).toHaveAttribute('data-ink', 'brand');
    expect(svg).toHaveAttribute('data-motion', 'loop');
    // The logo's own shapes (brand/assets/logo.svg): < and > from their corners, the iris at the centre.
    expect([...(svg?.querySelectorAll('path') ?? [])].map((path) => path.getAttribute('d'))).toEqual([
      'M2.5 12 8 6.5',
      'M2.5 12 8 17.5',
      'M21.5 12 16 6.5',
      'M21.5 12 16 17.5',
    ]);
    const iris = svg?.querySelector('circle');
    expect([iris?.getAttribute('cx'), iris?.getAttribute('cy'), iris?.getAttribute('r')]).toEqual(['12', '12', '2.6']);
    expect(container.textContent).toBe('');
  });

  it('watches while asked, and stays the same element across the change (its strokes transition)', () => {
    const { container, rerender } = render(<TagEye />);
    const atRest = eye(container);
    rerender(<TagEye watching />);
    expect(eye(container)).toBe(atRest);
    expect(atRest).toHaveAttribute('data-state', 'watching');
    rerender(<TagEye />);
    expect(eye(container)).toBe(atRest);
    expect(atRest).toHaveAttribute('data-state', 'rest');
  });

  it('keeps its ink in both states, and still swaps them without motion', () => {
    const { container } = render(
      <>
        <TagEye ink="accent" watching />
        <TagEye ink="ink" />
        <TagEye still watching />
      </>,
    );
    const svgs = [...container.querySelectorAll('svg[data-ui="tag-eye"]')];
    expect(svgs.map((svg) => svg.getAttribute('data-ink'))).toEqual(['accent', 'ink', 'brand']);
    expect(svgs.map((svg) => svg.getAttribute('data-motion'))).toEqual(['loop', 'loop', 'still']);
  });

  it("gives every size its own class, as BrandMark's boxes", () => {
    const { container } = render(
      <>
        <TagEye size="sm" />
        <TagEye size="md" />
        <TagEye size="lg" />
      </>,
    );
    const classes = [...container.querySelectorAll('svg')].map((svg) => svg.getAttribute('class'));
    expect(new Set(classes).size).toBe(3);
  });

  it('draws nothing when the host installs no logo, like BrandMark', () => {
    const installed = kitBrand();
    installKitBrand({ ...installed, logoUrl: '' });
    try {
      const { container } = render(<TagEye watching />);
      expect(container.firstChild).toBeNull();
    } finally {
      installKitBrand(installed);
    }
  });
});
