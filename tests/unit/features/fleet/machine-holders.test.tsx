/**
 * A machine's People, for this app's admins (accounts phase 5, 2026-12-06;
 * src/features/fleet/machines/MachineHolders.tsx), on the mock: who it is assigned to with how ("Assigned", or
 * "Stockyard" and the hub it follows) and since when; Unassign asks first and, for a Stockyard holder, says truthfully
 * that it comes back while Stockyard still assigns it; "Assign to…" offers the people of this app who are neither
 * disabled, nor admins (who use every machine), nor holding it, without a role, and lists them once assigned. Someone
 * who is not an admin never sees it.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SMALL_PI, KIOSK, VEGA } from '../../../../src/mocks/machines.mock.ts';
import { MOCK_HUBS } from '../../../../src/mocks/organizations.mock.ts';
import { machineDetail, renderMachines } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

/** The page as an admin sees it (its intro says the person is in), then one machine's People. */
async function peopleOf(name: string, endpoints = {}) {
  await renderMachines({ endpoints });
  await screen.findByText(t('fleet.intro'));
  const detail = await machineDetail(name);
  return within(detail).findByRole('region', { name: t('machines.holders.title') });
}

/** The People section's list of holders (each row has its own facts list too). */
const holderList = (people: HTMLElement, machine: string) =>
  within(people).findByRole('list', { name: t('machines.holders.listLabel', { machine }) });

const rowOf = (people: HTMLElement, name: string): HTMLElement => {
  const row = within(people).getByText(name).closest('li');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
};

describe('a machine’s People', () => {
  it('lists who it is assigned to by hand: Assigned, since when', async () => {
    const people = await peopleOf(SMALL_PI.name);
    const list = await within(people).findByRole('list', {
      name: t('machines.holders.listLabel', { machine: SMALL_PI.name }),
    });
    const alan = rowOf(list, 'Alan Turing');
    expect(within(alan).getByText(t('machines.holders.origin.manual'))).toBeInTheDocument();
    expect(within(alan).getByText(t('machines.holders.since'))).toBeInTheDocument();
    expect(within(alan).queryByText(t('machines.holders.origin.stockyard'))).toBeNull();
  });

  it('a Stockyard holder: says so, and Unassign warns it comes back while Stockyard assigns it', async () => {
    const user = userEvent.setup();
    const people = await peopleOf(KIOSK.name);
    const grace = rowOf(await holderList(people, KIOSK.name), 'Grace Hopper');
    expect(within(grace).getByText(t('machines.holders.origin.stockyard'))).toBeInTheDocument();
    const hub = t('machines.holders.hub', { name: MOCK_HUBS.first.hubName });
    expect(within(grace).getByText(t('machines.holders.follows', { hub }))).toBeInTheDocument();

    await user.click(within(grace).getByRole('button', { name: t('machines.holders.unassign.button') }));
    const question = await screen.findByRole('alertdialog');
    expect(
      within(question).getByText(t('machines.holders.unassign.title', { machine: KIOSK.name, name: 'Grace Hopper' })),
    ).toBeInTheDocument();
    expect(within(question).getByText(t('machines.holders.unassign.stockyard', { hub }))).toBeInTheDocument();
    await user.click(within(question).getByRole('button', { name: t('machines.holders.unassign.confirm') }));
    expect(
      await screen.findByText(t('machines.holders.unassign.done', { machine: KIOSK.name, name: 'Grace Hopper' })),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(within(people).getByText(t('machines.holders.empty.title'))).toBeInTheDocument();
    });
  });

  it('an assignment by hand: Unassign asks with the plain words, and keeps it on No', async () => {
    const user = userEvent.setup();
    const people = await peopleOf(SMALL_PI.name);
    const alan = rowOf(await holderList(people, SMALL_PI.name), 'Alan Turing');
    await user.click(within(alan).getByRole('button', { name: t('machines.holders.unassign.button') }));
    const question = await screen.findByRole('alertdialog');
    expect(within(question).getByText(t('machines.holders.unassign.description'))).toBeInTheDocument();
    expect(within(question).queryByText(/Stockyard/u)).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(within(people).getByText('Alan Turing')).toBeInTheDocument();
  });

  it('Assign to… offers only who may hold it, with no role, and lists them once assigned', async () => {
    const user = userEvent.setup();
    const people = await peopleOf(VEGA.name);
    expect(await within(people).findByText(t('machines.holders.empty.title'))).toBeInTheDocument();
    await user.click(within(people).getByRole('button', { name: t('machines.holders.assign.button') }));
    const dialog = await screen.findByRole('dialog', {
      name: t('machines.holders.assign.title', { machine: VEGA.name }),
    });
    expect(within(dialog).queryByText(t('ui.work.memberPicker.role'))).toBeNull();
    await user.click(within(dialog).getByRole('combobox', { name: t('machines.holders.assign.peopleLabel') }));
    const options = (await screen.findAllByRole('option')).map((option) => option.textContent);
    // Alan only: the owner and Grace are admins (they use every machine), Ada is disabled.
    expect(options).toHaveLength(1);
    expect(options[0]).toContain('Alan Turing');
    await user.click(screen.getByRole('option', { name: /Alan Turing/u }));
    await user.click(within(dialog).getByRole('button', { name: t('machines.holders.assign.submit') }));
    expect(
      await screen.findByText(t('machines.holders.assign.done.one', { machine: VEGA.name, name: 'Alan Turing' })),
    ).toBeInTheDocument();
    const list = await holderList(people, VEGA.name);
    expect(within(rowOf(list, 'Alan Turing')).getByText(t('machines.holders.origin.manual'))).toBeInTheDocument();
  });

  it('is never shown to someone who is not an admin', async () => {
    await renderMachines({ endpoints: { getSession: { variant: 'member' } } });
    await screen.findByText(t('fleet.holder.intro'));
    const detail = await machineDetail(SMALL_PI.name);
    expect(within(detail).getByText(t('machines.leases.title'))).toBeInTheDocument();
    expect(within(detail).queryByRole('region', { name: t('machines.holders.title') })).toBeNull();
    expect(within(detail).queryByRole('button', { name: t('machines.holders.assign.button') })).toBeNull();
  });
});
