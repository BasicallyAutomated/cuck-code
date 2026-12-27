import { describe, expect, it } from 'vitest';
import { providerForAccount } from '../../core/llm/account-provider.ts';
import { httpFailure, ProviderError } from '../../core/llm/types.ts';
import { Secret } from '../../core/secrets/index.ts';
import { statusOf, windowEnd, windowStart, type AccountRow } from './repo.ts';
import { usableBy } from './service.ts';

const row = (over: Partial<AccountRow>): AccountRow => ({
  id: 'a',
  org_id: 'o',
  owner_user_id: null,
  scope: 'organization',
  label: 'A',
  kind: 'api-key',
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
  created_at: new Date(0),
  ...over,
});

describe('account rules (DENY wins)', () => {
  const me = { userId: 'u1', roleId: 'member' };
  it('open when there are no rules', () => {
    expect(usableBy([], me)).toBe(true);
  });
  it('a deny for me closes it, even beside an allow for everyone', () => {
    expect(
      usableBy(
        [
          { subject: 'everyone', subjectId: null, effect: 'allow' },
          { subject: 'person', subjectId: 'u1', effect: 'deny' },
        ],
        me,
      ),
    ).toBe(false);
  });
  it('an allow list closes it to everyone it does not name', () => {
    expect(usableBy([{ subject: 'person', subjectId: 'u2', effect: 'allow' }], me)).toBe(false);
    expect(usableBy([{ subject: 'role', subjectId: 'member', effect: 'allow' }], me)).toBe(true);
  });
});

describe('status and budget windows', () => {
  const now = new Date('2026-11-12T10:00:00Z');
  it('a limit ends by itself at its time', () => {
    const limited = row({
      status: 'limited',
      limited_until: new Date('2026-11-12T10:02:00Z'),
      limited_reason: 'rate-limit',
    });
    expect(statusOf(limited, now).kind).toBe('limited');
    expect(statusOf(limited, new Date('2026-11-12T10:03:00Z')).kind).toBe('active');
    expect(statusOf(row({ status: 'revoked' }), now).kind).toBe('revoked');
  });
  it('windows are UTC days, Monday weeks and calendar months', () => {
    expect(windowStart('day', now).toISOString()).toBe('2026-11-12T00:00:00.000Z');
    expect(windowStart('week', now).toISOString()).toBe('2026-11-09T00:00:00.000Z');
    expect(windowStart('month', now).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(windowEnd('month', windowStart('month', now)).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('providers', () => {
  it('a vendor that needs a key gets none from an empty account', () => {
    expect(providerForAccount({ vendor: 'anthropic', secret: null })).toBeNull();
    expect(providerForAccount({ vendor: 'fireworks', secret: null })).toBeNull();
    expect(providerForAccount({ vendor: 'fireworks', secret: new Secret('fw_abcdefghijklmnopqrstu') })?.id).toBe(
      'fireworks',
    );
    expect(providerForAccount({ vendor: 'ollama', secret: null })?.id).toBe('ollama');
    expect(providerForAccount({ vendor: 'local', secret: null })).toBeNull();
  });
  it('an HTTP failure keeps the retry hints but scrubs a key the vendor echoed', async () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123';
    const response = new Response(`invalid x-api-key ${key}`, {
      status: 429,
      headers: { 'retry-after': '30', 'set-cookie': 'a=b' },
    });
    const error = await httpFailure('anthropic', response);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.failure).toBe('rate_limited');
    expect(error.message).not.toContain(key);
    expect(error.evidence.message).not.toContain(key);
    expect(error.evidence.headers).toEqual({ 'retry-after': '30' });
  });
});
