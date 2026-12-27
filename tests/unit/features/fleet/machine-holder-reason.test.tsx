/**
 * Accounts phase 5 (its walk): a person who is not an admin reads why they hold a machine truthfully. On the mock as
 * the member (`?mock=getSession:member`), small-pi (assigned to them by hand) says "Your access: <its level> · An admin
 * assigned it to you.", never "You paired it."; the panel's sentences for the two holds read the catalog.
 */
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { reasonText } from '../../../../src/features/fleet/machines/words.ts';
import { SMALL_PI } from '../../../../src/mocks/machines.mock.ts';
import { machineDetail, renderMachines } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

describe('why a holder holds a machine', () => {
  it('the member’s machine an admin assigned them: “An admin assigned it to you”, not “You paired it”', async () => {
    await renderMachines({ endpoints: { getSession: { variant: 'member' } } });
    await screen.findByText(t('fleet.holder.intro'));
    const detail = await machineDetail(SMALL_PI.name);
    const access = within(detail).getByText(new RegExp(t('machines.level.label', { level: '.*' }), 'u'));
    expect(access.textContent).toContain(t('machines.reason.assigned'));
    expect(within(detail).queryByText(new RegExp(t('machines.reason.owner'), 'u'))).toBeNull();
  });

  it('words each hold from the catalog', () => {
    expect(reasonText('assigned')).toBe('An admin assigned it to you.');
    expect(reasonText('stockyard')).toBe('Assigned to you in Stockyard.');
  });
});
