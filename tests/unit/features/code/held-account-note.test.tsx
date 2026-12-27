/**
 * The turn error's account line (2026-12-03: top up, press Retry, it works): an account held for billing is
 * named with why and until when, and its Resume account button lifts the hold (`checkAiAccountKey`) and runs the turn
 * again. A refusal to lift says so and runs nothing; no billing hold shows nothing.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiAccount, AiAccountKeyCheck, AiAccountList } from '../../../../src/api/contract/index.ts';
import type { ApiClient } from '../../../../src/api/index.ts';
import { LOCALE, t } from '../../../../src/copy/index.ts';
import { HeldAccountNote } from '../../../../src/app/ai-accounts/HeldAccountNote.tsx';
import { billingHolds } from '../../../../src/app/ai-accounts/held-accounts.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

const UNTIL = new Date(Date.now() + 2 * 60_000).toISOString();

function account(status: AiAccount['status'], label = 'HomeLab Fireworks API'): AiAccount {
  return {
    id: `acct-${label}`,
    label,
    kind: 'api-key',
    vendor: 'fireworks',
    scope: 'person',
    ownerUserId: 'u1',
    secretHint: '…cccc',
    baseUrl: null,
    serves: [],
    status,
    budget: null,
    rules: [],
    createdAt: '2026-12-01T00:00:00.000Z',
  };
}

const held = account({ kind: 'limited', reason: 'billing', until: UNTIL, since: new Date().toISOString() });

function open(accounts: readonly AiAccount[], cleared = true) {
  const onResumed = vi.fn();
  const checkAiAccountKey = vi.fn((id: string): Promise<AiAccountKeyCheck> =>
    Promise.resolve({
      account: { ...held, id, status: cleared ? { kind: 'active' } : held.status },
      check: { outcome: 'unknown', status: null, detail: 'no answer in 5 s', at: new Date().toISOString() },
      cleared,
    }),
  );
  const api = {
    listAiAccounts: (): Promise<AiAccountList> => Promise.resolve({ accounts }),
    checkAiAccountKey,
    subscribe: () => () => undefined,
  } as unknown as ApiClient;
  render(
    <TestProviders services={createTestServices({ api, platform: createFakePlatform() })}>
      <HeldAccountNote onResumed={onResumed} />
    </TestProviders>,
  );
  return { onResumed, checkAiAccountKey };
}

const time = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' }).format(new Date(UNTIL));

describe('the turn error’s held account line', () => {
  it('names the account out of credit and until when; Resume account lifts the hold and runs the turn again', async () => {
    const { onResumed, checkAiAccountKey } = open([held, account({ kind: 'active' }, 'Anthropic key')]);
    expect(
      await screen.findByText(t('code.agent.heldAccount.line', { label: 'HomeLab Fireworks API', time })),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Anthropic key/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('code.agent.heldAccount.resume') }));
    await vi.waitFor(() => {
      expect(onResumed).toHaveBeenCalledTimes(1);
    });
    expect(checkAiAccountKey).toHaveBeenCalledWith(held.id);
  });

  it('a hold that is not lifted says so and runs nothing', async () => {
    const { onResumed } = open([held], false);
    fireEvent.click(await screen.findByRole('button', { name: t('code.agent.heldAccount.resume') }));
    expect(
      await screen.findByText(t('code.agent.heldAccount.resumeFailed', { label: 'HomeLab Fireworks API' })),
    ).toBeInTheDocument();
    expect(onResumed).not.toHaveBeenCalled();
  });

  it('only a live billing hold counts (a key hold, a rate limit, an active account or an ended hold are not this)', () => {
    const now = Date.now();
    const ended = account({ kind: 'limited', reason: 'billing', until: new Date(now - 1000).toISOString() }, 'd');
    expect(
      billingHolds(
        [
          account({ kind: 'active' }, 'a'),
          account({ kind: 'limited', reason: 'rate-limit', until: UNTIL }, 'b'),
          account({ kind: 'limited', reason: 'key-rejected', until: UNTIL }, 'c'),
          ended,
        ],
        now,
      ),
    ).toEqual([]);
    expect(billingHolds([held], now)).toEqual([{ account: held, until: UNTIL }]);
  });
});
