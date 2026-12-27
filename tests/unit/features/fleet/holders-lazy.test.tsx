/**
 * A machine's People is an admin's alone (accounts phase 5), and its own chunk: the Assign to… picker (AddMembersDialog,
 * MemberPicker, Combobox, TagInput) made the Machines page 26.7 kB heavier for everyone, a holder too, who never gets
 * the section. src/features/fleet/detail/MachineDetail.tsx loads machines/MachineHolders.tsx only when it shows it: an
 * admin's details load it; a holder's details, and the page itself, never do. Loaded on its own, its list no longer
 * starts with the people directory's read: it waits for their names rather than show the holders' ids first.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SMALL_PI } from '../../../../src/mocks/machines.mock.ts';
import { machineDetail, renderMachines } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

/** How many times the People section's module was loaded (its factory runs on the first import only). */
const loads = vi.hoisted(() => ({ holders: 0 }));
vi.mock('../../../../src/features/fleet/machines/MachineHolders.tsx', async (importOriginal) => {
  loads.holders += 1;
  return importOriginal();
});

describe('a machine’s People, its own chunk', () => {
  it('is never loaded for a holder, and loads with an admin’s details', async () => {
    // Loading the page (its route module and everything it imports) has not loaded it.
    expect(loads.holders).toBe(0);

    await renderMachines({ endpoints: { getSession: { variant: 'member' } } });
    await screen.findByText(t('fleet.holder.intro'));
    const theirs = await machineDetail(SMALL_PI.name);
    expect(within(theirs).getByText(t('machines.leases.title'))).toBeInTheDocument();
    expect(within(theirs).queryByRole('region', { name: t('machines.holders.title') })).toBeNull();
    expect(loads.holders).toBe(0);
    cleanup();

    await renderMachines();
    await screen.findByText(t('fleet.intro'));
    const detail = await machineDetail(SMALL_PI.name);
    expect(await within(detail).findByRole('region', { name: t('machines.holders.title') })).toBeInTheDocument();
    expect(loads.holders).toBe(1);
  });
});

describe('its list', () => {
  const region = (detail: HTMLElement) =>
    within(detail).findByRole('region', { name: t('machines.holders.regionLabel', { machine: SMALL_PI.name }) });

  it('waits for the people’s names: never a holder’s id while the directory is on its way', async () => {
    await renderMachines({ endpoints: { listPeople: { variant: 'loading' } } });
    const people = await region(await machineDetail(SMALL_PI.name));
    // The holders are in (the empty state would say so); the names are not: still loading, no id shown.
    await waitFor(() => {
      expect(people).toHaveAttribute('data-state', 'loading');
    });
    expect(within(people).queryByText('user-alan')).toBeNull();
    expect(within(people).queryByRole('list')).toBeNull();
  });

  it('a failed directory leaves the ids: the list still shows', async () => {
    await renderMachines({ endpoints: { listPeople: { variant: 'error' } } });
    const people = await region(await machineDetail(SMALL_PI.name));
    expect(await within(people).findByText('user-alan')).toBeInTheDocument();
    expect(within(people).getByText(t('machines.holders.origin.manual'))).toBeInTheDocument();
  });
});
