/**
 * `metrics.webVitals` off: even in a production build, starting the real-user metrics observes nothing and never
 * loads the observers' chunk (src/app/metrics/web-vitals.ts). The observers themselves: web-vitals.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { metrics: { webVitals: false } }),
);

const loaded = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../src/app/metrics/web-vitals.ts', () => {
  loaded.count += 1;
  return { observeWebVitals: () => () => undefined };
});

import { startWebVitals } from '../../../src/app/metrics/start.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('metrics.webVitals off', () => {
  it('a production start observes nothing and loads no observer chunk', async () => {
    vi.stubEnv('PROD', true);
    const report = vi.fn();
    await expect(startWebVitals(report)).resolves.toBeUndefined();
    expect(loaded.count).toBe(0);
    expect(report).not.toHaveBeenCalled();
  });

  it('the seam still starts them when asked (so the switch is what kept them out)', async () => {
    const stop = await startWebVitals(vi.fn(), true);
    expect(stop).toBeTypeOf('function');
    expect(loaded.count).toBe(1);
  });
});
