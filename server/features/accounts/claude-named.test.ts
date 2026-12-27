/**
 * The account a Claude Code subagent's parent names (./claude-named.ts `accountNamed`, 2026-12-07): among the
 * accounts the person may use in the project (./claude-chat.ts `chatAccountChoices`), by id or name, any case; anything
 * else refused with the names they may use. Negative controls: another person's subscription and an organisation's key
 * by their exact names are refused, as an unknown name is.
 */
import { describe, expect, it } from 'vitest';
import { chatAccountChoices, type ChatAccountFacts } from './claude-chat.ts';
import { accountNamed } from './claude-named.ts';
import type { AccountRow } from './repo.ts';

const ME = 'user-me';
const NOW = new Date('2026-12-07T12:00:00Z');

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

const alex = row({ label: 'Studiovfx' });
const homelab = row({ label: 'HomeLab' });
const key = row({ label: 'My key', kind: 'api-key' });
const theirs = row({ label: 'TheirMax', owner_user_id: 'user-other' });
const orgKey = row({ label: 'Org key', scope: 'organization', owner_user_id: null, kind: 'api-key' });
const facts: ChatAccountFacts = {
  own: [alex, homelab, key, theirs, orgKey],
  project: key,
  whenOut: 'stop',
  pooled: new Set([orgKey.id]),
  now: NOW,
};
const choices = chatAccountChoices(facts, { userId: ME });

describe('the Claude account a subagent’s parent names', () => {
  it('finds a usable linked account by name or id, any case, with how it bills', () => {
    expect(accountNamed(choices, '  HomeLab ')).toEqual({
      ok: true,
      id: homelab.id,
      label: 'HomeLab',
      billing: 'subscription',
    });
    expect(accountNamed(choices, alex.id.toUpperCase())).toMatchObject({ ok: true, id: alex.id });
    expect(accountNamed(choices, 'my KEY')).toMatchObject({ ok: true, id: key.id, billing: 'api' });
  });

  it('refuses an unknown name, another person’s account and an organisation’s key, listing the usable ones', () => {
    for (const asked of ['nope', 'TheirMax', theirs.id, 'Org key']) {
      const answer = accountNamed(choices, asked);
      expect(answer.ok).toBe(false);
      if (answer.ok) continue;
      expect(answer.message).toContain(`"${asked}" is not a Claude account you linked`);
      expect(answer.message).toContain('Yours: "Studiovfx", "HomeLab", "My key".');
    }
    expect(accountNamed([], 'Studiovfx')).toMatchObject({ ok: false });
  });

  it('asks for the id when a name fits two accounts', () => {
    const twin = row({ label: 'studiovfx' });
    const answer = accountNamed([alex, twin], 'STUDIOVFX');
    expect(answer).toMatchObject({ ok: false });
    expect(answer.ok ? '' : answer.message).toContain(`(${twin.id})`);
    expect(accountNamed([alex, twin], twin.id)).toMatchObject({ ok: true, id: twin.id });
  });
});
