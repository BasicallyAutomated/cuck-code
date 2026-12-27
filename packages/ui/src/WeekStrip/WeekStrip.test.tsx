import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { WeekStrip } from './WeekStrip.tsx';

afterEach(cleanup);

const label = t('gallery.schedule.labels.strip');
const DAYS = ['2026-10-12', '2026-10-13', '2026-10-14'];

describe('WeekStrip', () => {
  it('presses the picked day, names today and days with events, and reports a new pick', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <WeekStrip
        label={label}
        days={DAYS}
        value="2026-10-13"
        today="2026-10-14"
        markedDates={['2026-10-12']}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('group', { name: label })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tuesday, October 13' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Monday, October 12, has events' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Wednesday, October 14, today' }));
    expect(onChange).toHaveBeenCalledWith('2026-10-14');
  });
});
