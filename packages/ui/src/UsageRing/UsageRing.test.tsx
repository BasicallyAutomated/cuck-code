import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { usageTone } from './usage.ts';
import { UsageRing } from './UsageRing.tsx';

afterEach(cleanup);

describe('UsageRing', () => {
  it('is a meter whose value text is its label', () => {
    render(<UsageRing value={30} max={100} label={t('gallery.agents.sample.ring30')} />);
    const meter = screen.getByRole('meter', { name: t('gallery.agents.sample.ring30') });
    expect(meter).toHaveAttribute('aria-valuenow', '30');
    expect(meter).toHaveAttribute('aria-valuetext', t('gallery.agents.sample.ring30'));
  });

  it('is hidden when decorative', () => {
    render(<UsageRing value={30} max={100} label={t('gallery.agents.sample.ring30')} decorative />);
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('warns from 80% and turns danger from 95%', () => {
    expect(usageTone(0.5)).toBe('accent');
    expect(usageTone(0.8)).toBe('warning');
    expect(usageTone(0.95)).toBe('danger');
  });
});
