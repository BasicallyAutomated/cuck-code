import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ElapsedTime } from './ElapsedTime.tsx';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ElapsedTime', () => {
  it('is a named timer that ticks every second', () => {
    vi.useFakeTimers();
    let now = 61_000;
    render(<ElapsedTime since={0} now={() => now} label={t('gallery.calls.elapsedTime.label')} />);
    const timer = screen.getByRole('timer', { name: t('gallery.calls.elapsedTime.label') });
    expect(timer).toHaveTextContent('1:01');
    now = 62_000;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(timer).toHaveTextContent('1:02');
  });
});
