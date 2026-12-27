import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { IllustrationName } from '../types.ts';
import { Illustration } from './Illustration.tsx';
import { SPOTS } from './spots.ts';

afterEach(cleanup);

const NAMES = Object.keys(SPOTS) as IllustrationName[];

describe('Illustration', () => {
  it('is decorative, stamped line art by default', () => {
    const { container } = render(<Illustration name="empty" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-ui', 'illustration');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
    expect(svg).toHaveAttribute('viewBox', '0 0 96 96');
  });

  it('becomes a named image with a label', () => {
    const { getByRole } = render(<Illustration name="welcome" label={t('gallery.illustrations.labelled')} />);
    expect(getByRole('img', { name: t('gallery.illustrations.labelled') })).toBeInTheDocument();
  });

  it.each(NAMES)('%s keeps to the palette: the mark with one thread (its iris), depth only by opacity', (name) => {
    const { container } = render(<Illustration name={name} />);
    const paths = [...container.querySelectorAll('path')];
    expect(paths).toHaveLength(SPOTS[name].length);
    expect(paths.filter((path) => path.hasAttribute('data-thread'))).toHaveLength(1);
    for (const path of paths) {
      expect(path).not.toHaveAttribute('fill');
      expect(path).not.toHaveAttribute('stroke');
    }
  });

  it('gives every size its own width class', () => {
    const { container } = render(
      <>
        <Illustration name="empty" size="sm" />
        <Illustration name="empty" size="md" />
        <Illustration name="empty" size="lg" />
      </>,
    );
    const classes = [...container.querySelectorAll('svg')].map((svg) => svg.getAttribute('class'));
    expect(new Set(classes).size).toBe(3);
  });
});
