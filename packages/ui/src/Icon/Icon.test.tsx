import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../src/copy/index.ts';
import { Icon } from './Icon.tsx';
import { BRAND_GLYPHS } from './registry.ts';

afterEach(cleanup);

const svgOf = (container: HTMLElement): SVGSVGElement => {
  const svg = container.querySelector('svg');
  if (!svg) throw new Error('no svg');
  return svg;
};

describe('Icon', () => {
  it('draws a brand glyph from its path data: stroke-only, currentColor, round caps and joins', () => {
    const svg = svgOf(render(<Icon name="send" />).container);
    expect(svg).toHaveAttribute('data-glyph', 'brand');
    expect(svg).toHaveAttribute('data-ui', 'icon');
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(svg).toHaveAttribute('fill', 'none');
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('stroke-linecap', 'round');
    expect(svg).toHaveAttribute('stroke-linejoin', 'round');
    expect(svg).not.toHaveAttribute('stroke-width');
    expect(svg.querySelectorAll('path')).toHaveLength(BRAND_GLYPHS.send?.paths.length ?? -1);
  });

  it('marks only the accent path for the accent ink', () => {
    const svg = svgOf(render(<Icon name="newChat" />).container);
    const accented = [...svg.querySelectorAll('path')].filter((path) => path.getAttribute('class'));
    expect(accented).toHaveLength(1);
  });

  it('falls back to the base set for names without a brand glyph', () => {
    const svg = svgOf(render(<Icon name="close" />).container);
    expect(svg).toHaveAttribute('data-glyph', 'base');
    expect(svg).toHaveAttribute('data-icon', 'close');
  });

  it('is decorative without a label and a named image with one', () => {
    const { container } = render(
      <>
        <Icon name="routeLab" />
        <Icon name="routeLab" label={'Lab' as CopyText} />
      </>,
    );
    const [decorative, named] = [...container.querySelectorAll('svg')];
    expect(decorative).toHaveAttribute('aria-hidden', 'true');
    expect(named).toHaveAttribute('role', 'img');
    expect(named).toHaveAttribute('aria-label', 'Lab');
  });
});
