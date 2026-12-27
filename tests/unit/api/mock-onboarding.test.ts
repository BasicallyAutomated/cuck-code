/**
 * The mock's first-run onboarding (src/api/worker/mock/auth.ts › getOnboarding). Found by the e2e gate on ci-a
 * (2026-12-01): a page's empty state (`?mock=empty`, every endpoint its empty variant) answered "onboarding is due",
 * so the onboarding screen stood instead of every page's empty state. A global `empty` is a set-up machine with
 * nothing in it; only `?mock=getOnboarding:empty`, asked for by name, is a fresh install.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { backend, ctx, disposeMockBackends } from './mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

describe('the mock first-run onboarding', () => {
  it('is done on the sample machine', async () => {
    await expect(backend().getOnboarding(ctx())).resolves.toEqual({ required: false });
  });

  it('stays done under a page’s empty state (the global `empty`)', async () => {
    await expect(backend({ mock: 'empty' }).getOnboarding(ctx())).resolves.toEqual({ required: false });
  });

  it('is due only when asked for by name', async () => {
    await expect(backend({ mock: 'getOnboarding:empty' }).getOnboarding(ctx())).resolves.toEqual({ required: true });
  });
});
