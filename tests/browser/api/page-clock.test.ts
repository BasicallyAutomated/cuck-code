/**
 * The REAL api.worker's mock backend keeps its clock in step with the page that spawned it (`ApiWorkerInit.pageClockMs`):
 * a page whose `Date` is moved, as every e2e page is (tests/e2e/clock.ts), gets server timestamps on the same clock,
 * although nothing moves the worker's own `Date`. Without it the mock's "now" (mail, calendar, finance… are generated
 * around it) would be the machine's while the page buckets by the pinned one.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkerServices, type WorkerServices } from '../../../src/app/services.ts';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';

/** Weeks away from the machine's clock, so a backend on its own clock cannot pass by accident. */
const PAGE_NOW = Date.UTC(2020, 0, 15, 12, 0, 0);
const live: WorkerServices[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const services of live.splice(0)) {
    services.apiHandle.dispose();
    services.markdown.dispose();
  }
});

describe('api.worker clock', () => {
  it("stamps what the mock creates with the page's clock, not the worker's", async () => {
    // Only this page's Date (frozen at PAGE_NOW); the worker's is the machine's.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(PAGE_NOW);
    const services = createWorkerServices({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      strings: { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' },
      catalogHash: 'page-clock',
      latencyScale: 0,
    });
    live.push(services);
    const created = await services.apiHandle.client.createConversation({ title: 'On the page clock' });
    // The page's clock flows on in the worker from the init (the round trip's time is the error).
    expect(Math.abs(Date.parse(created.createdAt) - PAGE_NOW)).toBeLessThan(60_000);
  });

  it('takes the time the worker took to start out of its clock', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(PAGE_NOW);
    const services = createWorkerServices({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      strings: { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' },
      catalogHash: 'page-clock-start',
      latencyScale: 0,
    });
    live.push(services);
    // The page's clock moves on while the worker starts (a slow start, made long so nothing else can explain it):
    // the init's reading is now that far behind.
    const STARTUP_MS = 10 * 60_000;
    vi.setSystemTime(PAGE_NOW + STARTUP_MS);
    const created = await services.apiHandle.client.createConversation({ title: 'After a slow start' });
    expect(Math.abs(Date.parse(created.createdAt) - (PAGE_NOW + STARTUP_MS))).toBeLessThan(60_000);
  });
});
