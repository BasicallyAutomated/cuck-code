/**
 * Billing on, its optional parts off: `billing.invoices` false (no invoice list, no listInvoices request) and
 * `billing.limits` false (no notice and nothing blocked, even on a spent meter).
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/copy/index.ts';
import { Component as BillingSection } from '../../../src/app/billing/BillingSection.tsx';
import { useUsageLimitNotice } from '../../../src/app/billing/use-billing.tsx';
import { renderBilling, requested } from './render.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    billing: { enabled: true, invoices: false, limits: false },
  }),
);

afterEach(cleanup);

function Limit() {
  const limit = useUsageLimitNotice(['messages']);
  return <output data-testid="blocked">{String(limit.blocked)}</output>;
}

describe('billing parts switched off', () => {
  it('invoices off: the payment method shows, no invoice list, no listInvoices request', async () => {
    const view = renderBilling(<BillingSection />);
    expect(await screen.findByRole('region', { name: t('ui.paymentMethod.title') })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(await requested(view.handle)).not.toContain('listInvoices');
  });

  it('limits off: no notice and nothing blocked, without asking for the entitlements', async () => {
    const view = renderBilling(<Limit />);
    expect(await screen.findByTestId('blocked')).toHaveTextContent('false');
    expect(document.querySelector('[data-ui="limit-notice"]')).toBeNull();
    expect(await requested(view.handle)).not.toContain('getEntitlements');
  });
});
