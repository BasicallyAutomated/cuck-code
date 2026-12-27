import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { formatBytes } from '../../Chat/format.ts';
import { formatCount } from '../../lib/count.ts';
import { UsageMeter } from './UsageMeter.tsx';

afterEach(cleanup);

describe('UsageMeter', () => {
  it('shows "used of limit", the caption, and no level while under the warning share', () => {
    render(
      <UsageMeter
        label={t('gallery.billing.usageMeter.messages')}
        used={312}
        limit={1000}
        caption={t('gallery.billing.usageMeter.resets')}
      />,
    );
    expect(
      screen.getByText(t('ui.usage.valueOf', { used: formatCount(312), limit: formatCount(1000) })),
    ).toBeInTheDocument();
    expect(screen.getByText(t('gallery.billing.usageMeter.resets'))).toBeInTheDocument();
    expect(screen.queryByText(t('ui.usage.level.warning'))).toBeNull();
  });

  it('says the level in words when it warns or is reached, and writes bytes as sizes', () => {
    render(<UsageMeter label={t('gallery.billing.usageMeter.storage')} used={1e9} limit={1e9} format="bytes" />);
    expect(screen.getByText(t('ui.usage.level.reached'))).toBeInTheDocument();
    expect(
      screen.getByText(t('ui.usage.valueOf', { used: formatBytes(1e9), limit: formatBytes(1e9) })),
    ).toBeInTheDocument();
  });

  it('reads "Unlimited" without a limit', () => {
    render(<UsageMeter label={t('gallery.billing.usageMeter.seats')} used={6} limit={null} />);
    expect(screen.getByText(t('ui.usage.unlimited', { used: formatCount(6) }))).toBeInTheDocument();
  });
});
