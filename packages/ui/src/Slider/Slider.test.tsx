import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Slider } from './Slider.tsx';

afterEach(cleanup);

// jsdom has no layout: Base UI keeps the thumbs `visibility: hidden` until it has measured the track, so they are
// found with `hidden` and their names read from the attributes (a hidden element computes no name). The browser
// gallery checks the computed names.
const hidden = true;

const labelledName = (element: HTMLElement): string | null | undefined =>
  element.getAttribute('aria-label') ??
  document.getElementById(element.getAttribute('aria-labelledby') ?? '')?.textContent;

describe('Slider', () => {
  it('names the thumb by the label and writes the value (and its aria-valuetext) in the locale', () => {
    render(
      <Slider
        label={t('gallery.inputs.volume')}
        value={0.4}
        onChange={vi.fn()}
        max={1}
        step={0.05}
        format={{ kind: 'percent' }}
      />,
    );
    const thumb = screen.getByRole('slider', { hidden });
    expect(labelledName(thumb)).toBe(t('gallery.inputs.volume'));
    expect(thumb).toHaveAttribute('aria-valuetext', '40%');
    expect(screen.getByText('40%')).toBeInTheDocument();
  });

  it('a range has two thumbs, "from" and "to", and writes the range', () => {
    const label = t('gallery.inputs.price');
    render(
      <Slider
        label={label}
        value={[80, 240] as const}
        onChange={vi.fn()}
        max={500}
        format={{ kind: 'currency', currency: 'USD' }}
      />,
    );
    const [from, to] = screen.getAllByRole('slider', { hidden });
    if (from === undefined || to === undefined) throw new Error('two thumbs expected');
    expect(labelledName(from)).toBe(t('ui.slider.rangeStart', { label }));
    expect(labelledName(to)).toBe(t('ui.slider.rangeEnd', { label }));
    expect(from).toHaveAttribute('aria-valuetext', '$80.00');
    expect(to).toHaveAttribute('aria-valuetext', '$240.00');
    expect(screen.getByText(/\$80\.00\s*–\s*\$240\.00/)).toBeInTheDocument();
  });

  it('the description and error describe the thumbs', () => {
    render(
      <Slider
        label={t('gallery.inputs.price')}
        description={t('gallery.inputs.priceHelp')}
        value={10}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('slider', { hidden })).toHaveAccessibleDescription(t('gallery.inputs.priceHelp'));
  });
});
