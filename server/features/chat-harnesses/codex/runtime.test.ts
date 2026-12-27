/**
 * Which account a Codex turn runs as (./runtime.ts `codexTurnAccount`, pure): a ChatGPT plan first (a flat price), else
 * the OpenAI key the project's pool bills, else the person's own key; a held or revoked account never; none: null.
 */
import { describe, expect, it } from 'vitest';
import type { AccountRow } from '../../accounts/repo.ts';
import { codexTurnAccount } from './runtime.ts';

const NOW = new Date('2026-11-29T12:00:00Z');
const row = (id: string, kind: AccountRow['kind'], extra: Partial<AccountRow> = {}): AccountRow => ({
  id,
  org_id: 'org',
  owner_user_id: 'me',
  scope: 'person',
  label: id,
  kind,
  vendor: 'openai-compatible',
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
  ...extra,
});

describe('the account a Codex turn runs as', () => {
  it('takes a ChatGPT plan first, else the billed key, else the person’s own key', () => {
    const plan = row('plan', 'chatgpt-subscription');
    const own = row('own-key', 'api-key');
    const billed = row('billed-key', 'api-key');
    expect(codexTurnAccount([own, billed, plan], 'billed-key', NOW)?.id).toBe('plan');
    expect(codexTurnAccount([own, billed], 'billed-key', NOW)?.id).toBe('billed-key');
    expect(codexTurnAccount([own], null, NOW)?.id).toBe('own-key');
  });

  it('passes over a plan out of usage (control: the same plan, active, is taken)', () => {
    const out = row('plan', 'chatgpt-subscription', {
      status: 'limited',
      limited_until: new Date('2026-11-29T15:00:00Z'),
      limited_reason: 'usage-limit',
    });
    expect(codexTurnAccount([out, row('key', 'api-key')], null, NOW)?.id).toBe('key');
    expect(codexTurnAccount([row('plan', 'chatgpt-subscription')], null, NOW)?.id).toBe('plan');
    expect(codexTurnAccount([out], null, NOW)).toBeNull();
  });
});
