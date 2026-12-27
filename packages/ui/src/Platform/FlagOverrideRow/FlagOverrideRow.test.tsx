import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { FlagState } from '../../types.ts';
import { FlagOverrideRow } from './FlagOverrideRow.tsx';

afterEach(cleanup);

const FLAG: FlagState = {
  name: 'billing.annualPlans',
  description: 'Yearly prices.',
  defaultValue: true,
  remoteValue: null,
  override: null,
  value: true,
};

describe('FlagOverrideRow', () => {
  it('shows the flag, its default, server and effective values, and overrides it', async () => {
    const user = userEvent.setup();
    const onOverride = vi.fn();
    render(<FlagOverrideRow flag={FLAG} onOverride={onOverride} />);
    expect(screen.getByText('billing.annualPlans')).toBeInTheDocument();
    expect(screen.getByText(t('ui.flagOverrides.defaultValue.on'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.flagOverrides.remoteValue.none'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.flagOverrides.effective.on'))).toBeInTheDocument();
    await user.click(screen.getByText(t('ui.flagOverrides.choice.off')));
    expect(onOverride).toHaveBeenCalledWith('billing.annualPlans', false);
  });
});
