import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Watcher } from './Watcher.tsx';

afterEach(cleanup);

const label = t('gallery.mascot.watcher.working');

describe('Watcher', () => {
  it('is a polite status named by its label, the watcher itself hidden', () => {
    const { container } = render(<Watcher label={label} />);
    expect(screen.getByRole('status')).toHaveTextContent(label);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('is decorative without a label: the tag eye watching (its tags as lid and line, the iris as the pupil)', () => {
    const { container } = render(<Watcher />);
    expect(screen.queryByRole('status')).toBeNull();
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-ui', 'watcher');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('data-state', 'watching');
    expect(svg?.querySelectorAll('path')).toHaveLength(4);
    expect(svg?.querySelectorAll('circle')).toHaveLength(1);
  });

  it('watches on a loop by default, once for a brand moment, and holds still when still', () => {
    const { container } = render(
      <>
        <Watcher />
        <Watcher once />
        <Watcher once still />
      </>,
    );
    const motions = [...container.querySelectorAll('svg')].map((svg) => svg.getAttribute('data-motion'));
    expect(motions).toEqual(['loop', 'once', 'still']);
  });

  it('gives every size its own class', () => {
    const { container } = render(
      <>
        <Watcher size="inline" />
        <Watcher size="sm" />
        <Watcher size="md" />
        <Watcher size="lg" />
      </>,
    );
    const classes = [...container.querySelectorAll('svg')].map((svg) => svg.getAttribute('class'));
    expect(new Set(classes).size).toBe(4);
  });
});
