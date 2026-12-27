/**
 * The plans dialog and the plan sections against the mock backend: the current plan, a downgrade (confirmed,
 * applied, toasted, billing refetched), the limit notice that the new plan's usage brings, the checkout outcome
 * (the provider's page opens), and the settings sections (plan, meters, payment method, invoices).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECKOUT_URL, PORTAL_URL } from '../../../src/mocks/billing.mock.ts';
import { t } from '../../../src/copy/index.ts';
import { PlansHost } from '../../../src/app/billing/PlansHost.tsx';
import { Component as PlanSection } from '../../../src/app/billing/PlanSection.tsx';
import { Component as BillingSection } from '../../../src/app/billing/BillingSection.tsx';
import { useUsageLimitNotice } from '../../../src/app/billing/use-billing.tsx';
import { usePlansDialog } from '../../../src/app/billing/plans-dialog.ts';
import { renderBilling, requested } from './render.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    billing: { enabled: true, invoices: true, limits: true },
    flags: { remote: false },
  }),
);

afterEach(cleanup);

function ChatLimit() {
  const { notice, blocked } = useUsageLimitNotice(['messages', 'tokens']);
  const plans = usePlansDialog();
  return (
    <>
      {notice}
      <output data-testid="blocked">{String(blocked)}</output>
      {plans.open ? null : (
        // A stand-in for the app's own entry points (settings' Change plan).
        <button
          type="button"
          onClick={() => {
            plans.show('settings');
          }}
        >
          open plans
        </button>
      )}
    </>
  );
}

describe('plans dialog', () => {
  it('shows the plans with the current one marked; a downgrade asks, applies and brings the new plan’s limits', async () => {
    const user = userEvent.setup();
    const view = renderBilling(
      <>
        <PlansHost />
        <ChatLimit />
      </>,
    );
    expect(await screen.findByTestId('blocked')).toHaveTextContent('false');
    await user.click(screen.getByRole('button', { name: 'open plans' }));
    const dialog = await screen.findByRole('dialog', { name: t('billing.plans.title') });
    expect(view.search()).toContain('plans=settings');
    const plans = await within(dialog).findByRole('list', { name: t('billing.plans.label') });
    expect(within(plans).getAllByRole('article')).toHaveLength(3);
    expect(within(dialog).getByRole('button', { name: t('billing.plans.action.current') })).toBeDisabled();

    await user.click(
      within(dialog).getByRole('button', { name: t('billing.plans.action.downgrade', { plan: 'Free' }) }),
    );
    const confirm = await screen.findByRole('alertdialog', {
      name: t('billing.plans.confirmDowngrade.title', { plan: 'Free' }),
    });
    await user.click(within(confirm).getByRole('button', { name: t('billing.plans.confirmDowngrade.confirm') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('billing.plans.title') })).toBeNull();
    });
    // Free's fixture: the messages meter is spent — the hard stop, with Upgrade.
    // (The title is in the notice and, once, in the announcer's live region.)
    expect(
      await screen.findAllByText(t('billing.limit.reached.title', { meter: t('billing.meters.messages') })),
    ).not.toHaveLength(0);
    expect(screen.getByTestId('blocked')).toHaveTextContent('true');
    expect(await requested(view.handle)).toContain('changePlan');

    await user.click(screen.getByRole('button', { name: t('billing.limit.upgrade') }));
    expect(view.search()).toContain('plans=messages');
    expect(
      await screen.findByText(t('billing.plans.reason.meter', { meter: t('billing.meters.messages') })),
    ).toBeVisible();
  });

  it('a paid plan without a card on file goes to the provider’s checkout', async () => {
    const user = userEvent.setup();
    const view = renderBilling(<PlansHost />, {
      url: '/?plans',
      scenario: { global: null, endpoints: { getSubscription: { variant: 'empty' } } },
    });
    const dialog = await screen.findByRole('dialog', { name: t('billing.plans.title') });
    await user.click(
      await within(dialog).findByRole('button', { name: t('billing.plans.action.upgrade', { plan: 'Plus' }) }),
    );
    await waitFor(() => {
      expect(view.platform.mocks.openExternal).toHaveBeenCalledWith(CHECKOUT_URL);
    });
  });
});

describe('settings sections', () => {
  it('Plan and usage: the subscription and every meter', async () => {
    renderBilling(<PlanSection />);
    expect(await screen.findByRole('region', { name: 'Plus' })).toBeInTheDocument();
    const meters = screen.getByRole('list', { name: t('billing.settings.plan.usage') });
    expect(within(meters).getAllByRole('meter')).toHaveLength(4);
  });

  it('Billing: the card on file opens the portal; invoices list and page', async () => {
    const user = userEvent.setup();
    const view = renderBilling(<BillingSection />);
    await user.click(await screen.findByRole('button', { name: t('billing.settings.billing.manage') }));
    await waitFor(() => {
      expect(view.platform.mocks.openExternal).toHaveBeenCalledWith(PORTAL_URL);
    });
    const table = await screen.findByRole('table', { name: t('billing.settings.billing.invoices') });
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);
    expect(await requested(view.handle)).toContain('listInvoices');
  });
});
