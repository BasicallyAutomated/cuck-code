/**
 * The spend tripwire on the Spending tab (spend tripwire research 2026-12-02 § 4.5, test 8): each rule as a bar with
 * the billed spend in its window, the subscriptions' equivalent spend said apart; an admin opens the editor from the
 * URL (`?tripwire=edit`), changes a rule and saves it; a member reads it only; a tripped wire says what tripped it and
 * offers Resume to an admin.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../../../src/api/index.ts';
import type { SpendTripwireStatus, UpdateSpendTripwireRequest } from '../../../src/api/contract/index.ts';
import { MOCK_EPOCH_MS } from '../../../src/mocks/chat.mock.ts';
import { SAMPLE_TRIPPED, SAMPLE_TRIPWIRE } from '../../../src/mocks/supervisor-status.mock.ts';
import { SpendTripwire } from '../../../src/app/spend/SpendTripwire.tsx';
import { useSpendView } from '../../../src/app/spend/use-spend.ts';
import { createTestServices, renderRoutes } from '../shell/harness.tsx';

afterEach(() => {
  cleanup();
});

function Section() {
  return <SpendTripwire view={useSpendView(() => MOCK_EPOCH_MS)} />;
}

/** The section against a stand-in for the three tripwire endpoints: the saves it got, and the router. */
function renderTripwire(start: SpendTripwireStatus, url = '/spend') {
  let status = start;
  const saves: UpdateSpendTripwireRequest[] = [];
  let resumes = 0;
  const api = new Proxy({} as ApiClient, {
    get: (_target, property): unknown => {
      if (property === 'subscribe') return () => () => undefined;
      if (property === 'getSpendTripwire') return () => Promise.resolve(status);
      if (property === 'updateSpendTripwire')
        return (body: UpdateSpendTripwireRequest) => {
          saves.push(body);
          status = {
            ...status,
            rules: (body.rules ?? status.rules).map((rule) => ({ ...rule, billedUsd: 0, equivalentUsd: 0 })),
          };
          return Promise.resolve(status);
        };
      if (property === 'resumeSpendTripwire')
        return () => {
          resumes += 1;
          status = { ...status, state: 'armed', trip: null };
          return Promise.resolve(status);
        };
      return () => Promise.reject(new Error(`not stood in: ${String(property)}`));
    },
  });
  const result = renderRoutes([{ path: '/spend', element: <Section /> }], {
    services: createTestServices({ api }),
    initialEntries: [url],
  });
  return { ...result, saves, resumes: () => resumes };
}

const admin: SpendTripwireStatus = { ...SAMPLE_TRIPWIRE, canManage: true };

describe('the spend tripwire on the Spending tab', () => {
  it('shows each rule with its billed spend, and the equivalent spend apart', async () => {
    renderTripwire(admin);
    const fast = await screen.findByText('$15.00 in any 15 minutes');
    expect(fast).toBeInTheDocument();
    expect(screen.getByText('$40.00 in any hour')).toBeInTheDocument();
    expect(screen.getByText(/\$1\.28 billed in the last 15 minutes/)).toBeInTheDocument();
    expect(screen.getByText(/Subscriptions: \$3\.40 equivalent, not counted/)).toBeInTheDocument();
    expect(screen.getByText('Watching')).toBeInTheDocument();
  });

  it('an admin changes a rule in the editor the URL opens, and saves it', async () => {
    const view = renderTripwire(admin);
    await userEvent.click(await screen.findByRole('button', { name: 'Change the tripwire' }));
    expect(view.router.state.location.search).toContain('tripwire=edit');
    const dialog = await screen.findByRole('dialog', { name: 'Spend tripwire' });
    const first = within(dialog).getByRole('group', { name: 'Rule 1' });
    const amount = within(first).getByRole('textbox', { name: /Amount/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await userEvent.selectOptions(within(first).getByRole('combobox', { name: 'Within' }), '30');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Spend tripwire' })).toBeNull();
    });
    expect(view.saves).toHaveLength(1);
    expect(view.saves[0]?.rules?.[0]).toEqual({ id: 'fast', windowMinutes: 30, maxUsd: 20, enabled: true });
    expect(view.saves[0]?.rules?.[1]).toEqual({ id: 'sustained', windowMinutes: 60, maxUsd: 40, enabled: true });
    expect(view.saves[0]?.resumeGraceMinutes).toBe(30);
    expect(await screen.findByText('$20.00 in any 30 minutes')).toBeInTheDocument();
  });

  it('refuses an empty amount, saying why', async () => {
    const view = renderTripwire(admin, '/spend?tripwire=edit');
    const dialog = await screen.findByRole('dialog', { name: 'Spend tripwire' });
    await userEvent.clear(within(within(dialog).getByRole('group', { name: 'Rule 2' })).getByRole('textbox'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findAllByText('Enter an amount above $0.')).not.toHaveLength(0);
    expect(view.saves).toEqual([]);
  });

  it('a member reads it only: no editor, even from the URL', async () => {
    renderTripwire(SAMPLE_TRIPWIRE, '/spend?tripwire=edit');
    expect(await screen.findByText('Only an admin can change the tripwire.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change the tripwire' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('tripped: says what tripped it, and an admin resumes billed work', async () => {
    const view = renderTripwire({ ...SAMPLE_TRIPPED, canManage: true });
    expect(await screen.findByText('Billed AI work is paused')).toBeInTheDocument();
    expect(screen.getByText('$16.40 was billed in 15 minutes, past the $15.00 limit.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Resume billed work' }));
    await waitFor(() => {
      expect(view.resumes()).toBe(1);
    });
    expect(await screen.findByText('Watching')).toBeInTheDocument();
  });
});
