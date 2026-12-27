import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { usageLevel } from '../format.ts';
import { UsageBar } from './UsageBar.tsx';

afterEach(cleanup);

describe('UsageBar', () => {
  it('is a named meter with its value and the level from the used share', () => {
    render(
      <UsageBar
        label={t('gallery.billing.usageBar.label')}
        used={860}
        limit={1000}
        valueText={t('ui.usage.valueOf', { used: '860', limit: '1,000' })}
      />,
    );
    const meter = screen.getByRole('meter', { name: t('gallery.billing.usageBar.label') });
    expect(meter).toHaveAttribute('aria-valuenow', '860');
    expect(meter).toHaveAttribute('aria-valuemax', '1000');
    expect(meter).toHaveAttribute('aria-valuetext', t('ui.usage.valueOf', { used: '860', limit: '1,000' }));
    expect(meter).toHaveAttribute('data-level', 'warning');
  });

  it('levels: ok below the warning share, warning from it, reached at the limit; unlimited is ok', () => {
    expect(usageLevel(79, 100)).toBe('ok');
    expect(usageLevel(80, 100)).toBe('warning');
    expect(usageLevel(100, 100)).toBe('reached');
    expect(usageLevel(120, 100)).toBe('reached');
    expect(usageLevel(5_000, null)).toBe('ok');
    expect(usageLevel(50, 100, 0.5)).toBe('warning');
  });
});
