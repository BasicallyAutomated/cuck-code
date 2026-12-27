/**
 * Billing switched off (`billing.enabled` false): no settings sections, every plan gate allowed, no limit notice,
 * no plans dialog — and not one billing request.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlansHost } from '../../../src/app/billing/PlansHost.tsx';
import { useEntitlement, useUsageLimitNotice } from '../../../src/app/billing/use-billing.tsx';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { renderBilling, requested } from './render.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    billing: { enabled: false, invoices: true, limits: true },
  }),
);

afterEach(cleanup);

function Gates() {
  const attachments = useEntitlement('attachments');
  const limit = useUsageLimitNotice(['messages', 'storage']);
  return (
    <>
      <output data-testid="allowed">{String(attachments.allowed)}</output>
      <output data-testid="blocked">{String(limit.blocked)}</output>
      {limit.notice}
    </>
  );
}

describe('billing switched off', () => {
  it('contributes no settings section', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).not.toContain('billing-plan');
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).not.toContain('billing-account');
  });

  it('allows every gate, shows no notice and makes no request', async () => {
    const view = renderBilling(<Gates />, {
      // Even a plan without files and a spent meter would not matter: nothing is asked.
      scenario: { global: null, endpoints: { getEntitlements: { variant: 'empty' } } },
    });
    expect(await screen.findByTestId('allowed')).toHaveTextContent('true');
    expect(screen.getByTestId('blocked')).toHaveTextContent('false');
    expect(document.querySelector('[data-ui="limit-notice"]')).toBeNull();
    expect(
      (await requested(view.handle)).filter((id) => /plan|subscription|entitlement|invoice|billing/i.test(id)),
    ).toEqual([]);
  });

  it('the shell mounts no plans dialog (PlansHost is never rendered); on its own it stays inert without ?plans', async () => {
    const view = renderBilling(<PlansHost />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await requested(view.handle)).toEqual([]);
  });
});
