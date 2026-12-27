import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ageState } from './age.ts';
import { CaseAge } from './CaseAge.tsx';

afterEach(cleanup);

const NOW = Date.parse('2026-10-01T12:00:00Z');
const at = (hours: number): string => new Date(NOW + hours * 3_600_000).toISOString();

describe('CaseAge', () => {
  it('on time, due soon in the last half of the window, overdue after it, closed', () => {
    expect(ageState(at(-2), at(20), false, NOW)).toBe('onTime');
    expect(ageState(at(-6), at(2), false, NOW)).toBe('dueSoon');
    expect(ageState(at(-9), at(-1), false, NOW)).toBe('overdue');
    expect(ageState(at(-9), at(-1), true, NOW)).toBe('closed');
  });

  it('the words carry the state; the deadline is a <time>', () => {
    const { container } = render(<CaseAge since={at(-9)} dueAt={at(-1)} now={NOW} />);
    const age = container.querySelector('[data-ui="case-age"]');
    expect(age).toHaveAttribute('data-state', 'overdue');
    expect(container.querySelector('time')).toHaveAttribute('dateTime', at(-1));
    expect(age?.textContent).toMatch(/overdue/i);
  });
});
