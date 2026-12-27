/**
 * The api client adopts the worker the route-preload script started (src/api/early-worker.ts): once, never one
 * whose script failed to load, and only from the page's own global.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeEarlyWorker } from '../../../src/api/early-worker.ts';

const terminate = vi.fn();
const fakeWorker = () => ({ terminate }) as unknown as Worker;

afterEach(() => {
  delete window.__earlyWorkers;
  terminate.mockClear();
});

describe('takeEarlyWorker', () => {
  it('hands over the early worker once; a respawn gets none', () => {
    const worker = fakeWorker();
    window.__earlyWorkers = { api: { worker, failed: false } };
    expect(takeEarlyWorker('api')).toBe(worker);
    expect(takeEarlyWorker('api')).toBeUndefined();
  });

  it('terminates and refuses a worker whose script failed to load, so the client spawns its own', () => {
    const worker = fakeWorker();
    window.__earlyWorkers = { api: { worker, failed: true } };
    expect(takeEarlyWorker('api')).toBeUndefined();
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('is undefined without the preload script (dev, tests) or for another worker', () => {
    expect(takeEarlyWorker('api')).toBeUndefined();
    window.__earlyWorkers = { api: { worker: fakeWorker(), failed: false } };
    expect(takeEarlyWorker('markdown')).toBeUndefined();
  });
});
