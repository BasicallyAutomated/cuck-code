/**
 * A listing that failed is not a fresh one (2026-12-03: the start-up's listing timed out, counted as the last listing,
 * and the AI accounts' models stayed missing for LLM_CATALOGUE_REFRESH_HOURS). It is said in the log, naming the
 * source and never its key, shown in `status()`, and asked again soon, then later each time.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setLiveCatalogue, usableCatalogue } from '@cuckcode/model-routing';
import { loadConfig } from '../config.ts';
import { createLiveCatalogue, RETRY_FIRST_MS, type ListedModel, type VendorSource } from './live-catalogue.ts';

afterEach(() => {
  setLiveCatalogue(null);
});

const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'sqlite::memory:' });
const KEY = `fw_${'d'.repeat(40)}`;
const MODEL = 'accounts/fireworks/models/hy4-flash';
const LISTED: readonly ListedModel[] = [
  { vendorModel: MODEL, kind: 'chat', capabilities: ['tools'], contextTokens: 524_288 },
];

/** An AI account's Fireworks source that fails while `down.value` is true; counts its listings. */
function accountSource(down: { value: boolean }, calls: { count: number }): VendorSource {
  return {
    vendor: 'fireworks',
    prefix: 'fireworks',
    key: 'account:acc-1',
    label: 'HomeLab Fireworks API',
    list: () => {
      calls.count += 1;
      return down.value ? Promise.reject(new Error('This operation was aborted')) : Promise.resolve(LISTED);
    },
  };
}

function logger() {
  const lines: { readonly fields: Record<string, unknown>; readonly message: string }[] = [];
  const add = (fields: Record<string, unknown>, message: string) => {
    lines.push({ fields, message });
  };
  return { lines, log: { warn: add, info: () => undefined } };
}

describe('a failed model listing', () => {
  it('does not count as fresh: asked again after the backoff, and its list lands', async () => {
    let now = new Date('2026-12-03T14:53:00Z');
    const down = { value: true };
    const calls = { count: 0 };
    const { lines, log } = logger();
    const live = createLiveCatalogue(config, { fetch, sources: [], now: () => now, log });
    live.setAccountSources(() => Promise.resolve([accountSource(down, calls)]));

    await live.refresh({ force: true });
    expect(calls.count).toBe(1);
    expect(usableCatalogue().has(`fireworks/${MODEL}`)).toBe(false);
    expect(live.status()).toEqual([
      expect.objectContaining({ source: 'account:acc-1', label: 'HomeLab Fireworks API', models: 0 }),
    ]);
    expect(live.status()[0]?.error).toMatch(/aborted/);
    // Said in the log, naming the account by its label, never its key.
    expect(lines).toEqual([
      expect.objectContaining({ message: 'model lists: HomeLab Fireworks API did not answer' }),
    ]);
    expect(lines[0]?.fields).toMatchObject({ source: 'account:acc-1', error: 'This operation was aborted' });
    expect(JSON.stringify(lines)).not.toContain(KEY);

    // Not before the backoff (a request does not hammer a vendor that is down)…
    await live.ready(50);
    await live.refresh();
    expect(calls.count).toBe(1);
    // …then again, and the list lands.
    down.value = false;
    now = new Date(now.getTime() + RETRY_FIRST_MS);
    await live.refresh();
    expect(calls.count).toBe(2);
    expect(usableCatalogue().get(`fireworks/${MODEL}`)?.contextTokens).toBe(524_288);
    expect(live.status()[0]).toMatchObject({ models: 1, error: null });
    // A listing that worked is fresh for the refresh interval.
    now = new Date(now.getTime() + RETRY_FIRST_MS * 4);
    await live.refresh();
    expect(calls.count).toBe(2);
  });

  it('waits twice as long after each failure in a row', async () => {
    let now = new Date('2026-12-03T14:53:00Z');
    const calls = { count: 0 };
    const live = createLiveCatalogue(config, { fetch, sources: [], now: () => now });
    live.setAccountSources(() => Promise.resolve([accountSource({ value: true }, calls)]));
    await live.refresh({ force: true });
    now = new Date(now.getTime() + RETRY_FIRST_MS);
    await live.refresh();
    expect(calls.count).toBe(2);
    // The second failure: not after one more first interval, after two.
    now = new Date(now.getTime() + RETRY_FIRST_MS);
    await live.refresh();
    expect(calls.count).toBe(2);
    now = new Date(now.getTime() + RETRY_FIRST_MS);
    await live.refresh();
    expect(calls.count).toBe(3);
  });

  it('an account read that throws is said, shown, keeps the accounts’ last lists and is asked again', async () => {
    let now = new Date('2026-12-03T14:53:00Z');
    const calls = { count: 0 };
    let broken = false;
    const { lines, log } = logger();
    const live = createLiveCatalogue(config, { fetch, sources: [], now: () => now, log });
    live.setAccountSources(() =>
      broken
        ? Promise.reject(new Error('the vault could not be opened'))
        : Promise.resolve([accountSource({ value: false }, calls)]),
    );
    await live.refresh({ force: true });
    expect(usableCatalogue().has(`fireworks/${MODEL}`)).toBe(true);

    broken = true;
    await live.refresh({ force: true });
    expect(live.accountsError()).toBe('the vault could not be opened');
    expect(lines.map((line) => line.message)).toContain('model lists: the AI accounts’ keys could not be read');
    // Never an empty list in silence: the account's last list stays.
    expect(usableCatalogue().has(`fireworks/${MODEL}`)).toBe(true);
    expect(live.status()).toHaveLength(1);

    broken = false;
    now = new Date(now.getTime() + RETRY_FIRST_MS);
    await live.refresh();
    expect(live.accountsError()).toBeNull();
  });
});
