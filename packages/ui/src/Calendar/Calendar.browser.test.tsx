/**
 * The date and number pickers in a real engine (layout, real key events, computed names):
 *  - Calendar: the APG grid keys move real focus, mirrored in right-to-left text; the grid fits a phone-width
 *    column at 200% text without spilling sideways; a range draws one continuous band;
 *  - Slider: the thumbs carry computed names and values, and the keyboard steps them;
 *  - OtpField: six boxes stay on one line inside a phone-width column at 200% text.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import type { DateRange, IsoDate } from '../types.ts';
import { formatDate } from '../lib/dates.ts';
import { OtpField } from '../OtpField/OtpField.tsx';
import otpStyles from '../OtpField/OtpField.module.css';
import { Slider } from '../Slider/Slider.tsx';
import { Calendar } from './Calendar.tsx';

const TODAY: IsoDate = '2026-10-14';

afterEach(async () => {
  document.documentElement.style.fontSize = '';
  await cleanup();
});

const day = (date: IsoDate): HTMLElement => {
  const element = document.querySelector<HTMLElement>(`[aria-label^="${formatDate(date, 'full')}"]`);
  if (element === null) throw new Error(`day ${date} missing`);
  return element;
};

function Single({ dir }: { readonly dir?: 'rtl' }) {
  const [value, setValue] = useState<IsoDate | null>(TODAY);
  return (
    <div dir={dir}>
      <Calendar label={t('gallery.inputs.calendar')} today={TODAY} value={value} onChange={setValue} />
    </div>
  );
}

/** A phone-width column (the compact layout's narrowest width). */
function Narrow({ children }: { readonly children: ReactNode }) {
  return <div style={{ inlineSize: '20rem', overflow: 'auto' }}>{children}</div>;
}

describe('Calendar in a real engine', () => {
  it('moves real focus with the grid keys and turns the month', async () => {
    await render(<Single />);
    day(TODAY).focus();
    await userEvent.keyboard('{ArrowRight}{ArrowDown}');
    expect(document.activeElement).toBe(day('2026-10-22'));
    await userEvent.keyboard('{PageDown}');
    expect(document.activeElement).toBe(day('2026-11-22'));
    await userEvent.keyboard('{Enter}');
    expect(day('2026-11-22').closest('td')?.getAttribute('aria-selected')).toBe('true');
  });

  it('mirrors the horizontal arrows in right-to-left text', async () => {
    await render(<Single dir="rtl" />);
    day(TODAY).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(day('2026-10-15'));
  });

  it('fits a phone-width column at 200% text', async () => {
    document.documentElement.style.fontSize = '200%';
    await render(
      <Narrow>
        <Calendar label={t('gallery.inputs.calendar')} today={TODAY} value={null} onChange={() => undefined} />
      </Narrow>,
    );
    const grid = document.querySelector('[role="grid"]');
    const calendar = document.querySelector('[data-ui="calendar"]');
    if (grid === null || calendar === null) throw new Error('calendar missing');
    // The month never clips: the grid is as wide as the calendar's box (the column scrolls if it must).
    expect(grid.getBoundingClientRect().width).toBeLessThanOrEqual(calendar.getBoundingClientRect().width + 0.5);
  });

  it('draws a range as one band from the start day’s middle to the end day’s middle', async () => {
    function Range() {
      const [value, setValue] = useState<DateRange>({ start: '2026-10-12', end: '2026-10-16' });
      return <Calendar mode="range" label={t('gallery.inputs.stay')} today={TODAY} value={value} onChange={setValue} />;
    }
    await render(<Range />);
    const background = (date: IsoDate): string => getComputedStyle(day(date).closest('td') as Element).backgroundColor;
    const transparent = 'rgba(0, 0, 0, 0)';
    expect(background('2026-10-14')).not.toBe(transparent);
    expect(background('2026-10-18')).toBe(transparent);
    const startCell = day('2026-10-12').closest('td') as Element;
    expect(getComputedStyle(startCell, '::before').backgroundColor).toBe(background('2026-10-14'));
  });
});

describe('Slider in a real engine', () => {
  it('names each thumb and steps it with the keyboard', async () => {
    function Range() {
      const [value, setValue] = useState<readonly [number, number]>([80, 240]);
      return (
        <Slider
          label={t('gallery.inputs.price')}
          value={value}
          onChange={setValue}
          max={500}
          step={10}
          format={{ kind: 'currency', currency: 'USD' }}
        />
      );
    }
    const screen = await render(<Range />);
    const label = t('gallery.inputs.price');
    const from = screen.getByRole('slider', { name: t('ui.slider.rangeStart', { label }) });
    await expect.element(from).toHaveAttribute('aria-valuetext', '$80.00');
    (from.element() as HTMLElement).focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(from).toHaveAttribute('aria-valuetext', '$90.00');
    await expect
      .element(screen.getByRole('slider', { name: t('ui.slider.rangeEnd', { label }) }))
      .toHaveAttribute('aria-valuetext', '$240.00');
  });
});

describe('OtpField in a real engine', () => {
  it('keeps six boxes on one line in a phone-width column at 200% text', async () => {
    document.documentElement.style.fontSize = '200%';
    await render(
      <Narrow>
        <OtpField label={t('gallery.inputs.otp.label')} value="" onChange={() => undefined} />
      </Narrow>,
    );
    // The slots, not Base UI's hidden validation input.
    const boxes = [...document.querySelectorAll(`.${otpStyles['slot'] ?? ''}`)];
    expect(boxes).toHaveLength(6);
    const tops = new Set(boxes.map((box) => Math.round(box.getBoundingClientRect().top)));
    expect(tops.size).toBe(1);
    const column = document.querySelector('[data-ui="otp-field"]');
    const last = boxes.at(-1);
    if (column === null || last === undefined) throw new Error('otp field missing');
    expect(last.getBoundingClientRect().right).toBeLessThanOrEqual(column.getBoundingClientRect().right + 0.5);
  });
});
