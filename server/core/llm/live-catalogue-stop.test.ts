/**
 * A stopped engine asks no vendor any more: `stop()` ends a listing under way (its signal aborts) and nothing is
 * asked after it. A vendor that did not answer the start-up's listing kept the CLI's process alive for the listing's
 * whole timeout after a Ctrl+C had stopped its turn and its in-process engine (packages/cli/test/pty.test.ts).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setLiveCatalogue } from '@cuckcode/model-routing';
import { loadConfig } from '../config.ts';
import { createLiveCatalogue, type VendorSource } from './live-catalogue.ts';

afterEach(() => {
  setLiveCatalogue(null);
});

const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'sqlite::memory:' });

/** A vendor that never answers: its listing ends only when its signal aborts. Counts its listings. */
function silentSource(seen: AbortSignal[]): VendorSource {
  return {
    vendor: 'anthropic',
    prefix: 'anthropic',
    list: (_fetch, signal) => {
      seen.push(signal);
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('This operation was aborted'));
        });
      });
    },
  };
}

describe('a stopped live catalogue', () => {
  it('ends the listing under way and asks no vendor after it', async () => {
    const seen: AbortSignal[] = [];
    const warnings: string[] = [];
    const live = createLiveCatalogue(config, {
      fetch,
      sources: [silentSource(seen)],
      timeoutMs: 60_000,
      log: { warn: (_fields, message) => warnings.push(message), info: () => undefined },
    });
    const listing = live.refresh({ force: true });
    expect(seen).toHaveLength(1);
    live.stop();
    expect(seen[0]?.aborted).toBe(true);
    await listing;
    // A listing the stop ended is not a vendor that failed to answer.
    expect(warnings).toEqual([]);
    await live.refresh({ force: true });
    await live.ready(10);
    expect(seen).toHaveLength(1);
  });
});
