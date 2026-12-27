/**
 * The rule for which Claude accounts a chat may pick (./claude-chat.ts `chatAccountChoices`): the person's own
 * subscriptions (not revoked), subscriptions first, then their own Anthropic keys (not revoked; 2026-12-09:
 *); never
 * another person's account, an organisation's key or another vendor's key. Negative controls: each "not offered" case
 * below is the same key or account as an offered one with one fact changed.
 */
import { describe, expect, it } from 'vitest';
import { chatAccountChoices, type ChatAccountFacts } from './claude-chat.ts';
import type { AccountRow } from './repo.ts';

const ME = 'user-me';
const NOW = new Date('2026-11-29T12:00:00Z');

let made = 0;
function row(overrides: Partial<AccountRow>): AccountRow {
  made += 1;
  return {
    id: `acct-${String(made)}`,
    org_id: 'org-1',
    owner_user_id: ME,
    scope: 'person',
    label: `Account ${String(made)}`,
    kind: 'claude-subscription',
    vendor: 'anthropic',
    base_url: null,
    serves: [],
    status: 'active',
    limited_until: null,
    limited_reason: null,
    last_limit_at: null,
    last_limit_reason: null,
    last_limit_until: null,
    budget_limit: null,
    budget_window: null,
    created_at: NOW,
    ...overrides,
  };
}

const facts = (own: readonly AccountRow[], more: Partial<ChatAccountFacts> = {}): ChatAccountFacts => ({
  own,
  project: null,
  now: NOW,
  ...more,
});

const ids = (rows: readonly AccountRow[]): string[] => rows.map((account) => account.id);

describe('the accounts a chat may pick', () => {
  const alex = row({ label: 'Studiovfx' });
  const homelab = row({ label: 'HomeLab' });
  const precision = row({ label: 'Precision' });
  const key = row({ label: 'My key', kind: 'api-key' });

  it('offers the person’s subscriptions, subscriptions first, keeping their order, then their own key', () => {
    const choices = chatAccountChoices(facts([key, alex, homelab, precision], { project: alex }), {
      userId: ME,
    });
    expect(ids(choices)).toEqual([alex.id, homelab.id, precision.id, key.id]);
  });

  it('offers an account that is out of usage (it shows as out), never a revoked one', () => {
    const out = row({ label: 'Out', status: 'limited', limited_until: new Date('2026-11-29T15:56:00Z') });
    const revoked = row({ label: 'Gone', status: 'revoked' });
    expect(ids(chatAccountChoices(facts([out, revoked]), { userId: ME }))).toEqual([out.id]);
  });

  it('never offers another person’s subscription, or an organisation’s account', () => {
    const theirs = row({ owner_user_id: 'user-other' });
    const orgKey = row({ scope: 'organization', owner_user_id: null, kind: 'api-key' });
    const orgOpenAi = row({ scope: 'organization', owner_user_id: null, kind: 'api-key', vendor: 'openai-compatible' });
    const choices = chatAccountChoices(facts([theirs, orgKey, orgOpenAi, alex], { project: alex }), {
      userId: ME,
    });
    expect(ids(choices)).toEqual([alex.id]);
  });

  it('offers the person’s own Anthropic key whatever the project bills (2026-12-09)', () => {
    // The project's own Claude account is a subscription, it stops when it runs out, and its pool names nothing.
    expect(ids(chatAccountChoices(facts([key, alex], { project: alex }), { userId: ME }))).toEqual([
      alex.id,
      key.id,
    ]);
    // The project's own Claude account IS the key: offered (after the subscriptions), as before.
    expect(ids(chatAccountChoices(facts([key, alex], { project: key }), { userId: ME }))).toEqual([
      alex.id,
      key.id,
    ]);
  });

  it('does not offer another vendor’s key of the person’s, or a revoked key', () => {
    const openAi = row({ kind: 'api-key', vendor: 'openai-compatible' });
    expect(ids(chatAccountChoices(facts([openAi, alex], { project: alex }), { userId: ME }))).toEqual([alex.id]);
    // A revoked key that is the project's own account.
    const revokedKey = row({ kind: 'api-key', status: 'revoked' });
    expect(ids(chatAccountChoices(facts([revokedKey, alex], { project: revokedKey }), { userId: ME }))).toEqual([
      alex.id,
    ]);
  });
});
