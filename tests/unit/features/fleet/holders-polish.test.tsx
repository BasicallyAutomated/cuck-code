/**
 * A machine's People and the Machines list after the phase 5 walk (accounts phase 5): "Assigned to nobody" is a quiet
 * line under the section's heading, not a page's empty state larger than the heading; "Assigned" and "Stockyard" (and a
 * machine's "From AutoHUB") are the same quiet chip; a holder's and a machine row's facts are icon-led with no dot to
 * leave at a phone line's end.
 */
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SMALL_PI, KIOSK, VEGA } from '../../../../src/mocks/machines.mock.ts';
import { machineDetail, machineRow, renderMachines } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

const DOT = t('ui.metaLine.separator');

async function peopleOf(name: string) {
  await renderMachines();
  await screen.findByText(t('fleet.intro'));
  const detail = await machineDetail(name);
  return { detail, people: await within(detail).findByRole('region', { name: t('machines.holders.title') }) };
}

const rowOf = async (people: HTMLElement, name: string): Promise<HTMLElement> => {
  const row = (await within(people).findByText(name)).closest('li');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
};

describe('a machine’s People', () => {
  it('assigned to nobody: a quiet line under the heading, no empty-state picture or tile', async () => {
    const { people } = await peopleOf(VEGA.name);
    const heading = within(people).getByRole('heading', { name: t('machines.holders.title') });
    const nobody = await within(people).findByText(t('machines.holders.empty.title'));
    expect(within(people).getByText(t('machines.holders.empty.description'))).toBeInTheDocument();
    // Words after the heading (and its description), never the empty state's tile and its icon over a title.
    expect(heading.compareDocumentPosition(nobody) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const region = within(people).getByRole('region', {
      name: t('machines.holders.regionLabel', { machine: VEGA.name }),
    });
    expect(region.querySelector('svg')).toBeNull();
    expect(within(people).queryByRole('list')).toBeNull();
  });

  it('"Assigned" and "Stockyard" are the same quiet chip; a holder’s facts have no dots', async () => {
    const { people } = await peopleOf(KIOSK.name);
    const grace = await rowOf(people, 'Grace Hopper');
    const stockyard = within(grace).getByText(t('machines.holders.origin.stockyard'));
    expect(stockyard.className).toMatch(/neutral/u);
    expect(stockyard.className).not.toMatch(/accent/u);
    const facts = within(grace).getByRole('list');
    expect(within(facts).getAllByRole('listitem')).toHaveLength(2);
    expect(within(facts).queryByText(DOT)).toBeNull();
  });
});

describe('the Machines list and a machine’s header', () => {
  it('a row’s facts are icon-led, with no dot to leave at a line’s end', async () => {
    await renderMachines();
    const row = machineRow(SMALL_PI.name);
    const facts = within(row).getAllByRole('list').at(-1);
    if (facts === undefined) throw new Error('no facts');
    // Its level and its capacity at least, each led by its icon.
    expect(within(facts).getAllByRole('listitem').length).toBeGreaterThanOrEqual(2);
    expect(within(facts).queryByText(DOT)).toBeNull();
    expect(facts.querySelectorAll('svg').length).toBe(within(facts).getAllByRole('listitem').length);
  });

  it('"From AutoHUB" on a machine is the quiet chip too', async () => {
    const { detail } = await peopleOf(SMALL_PI.name);
    const chip = within(detail).getAllByText(t('machines.badge.fromHub'))[0];
    expect(chip?.className).toMatch(/neutral/u);
  });
});
