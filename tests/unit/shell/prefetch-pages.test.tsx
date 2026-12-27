/**
 * Every enabled feature's `prefetch` (its manifest) warms exactly what its page reads: run against the real
 * MockBackend in-process, then open the page in the real router and shell. Each query the prefetch filled must get
 * an observer from the page (same key), and the page must not ask the server again for anything the prefetch
 * fetched (same request, still fresh). Derived from the manifests, so a new feature's scaffolded prefetch is
 * checked without a line here, and a removed one takes nothing with it.
 */
import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { APP_FEATURES, ENABLED_FEATURES } from '../../../src/app/features/registry.ts';
import { createInProcessClient } from '../../../src/app/markdown/inProcess.ts';
import { buildRoutes } from '../../../src/app/router.tsx';
import { paths } from '../../../src/app/route-paths.ts';
import { createQueryClient } from '../../../src/app/services.ts';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from './harness.tsx';

// The Agents page opens on its first module on the page: runs, or spaces where runs is placed elsewhere (the generator
// check moves it to a tab). Both are switched off in the shipped config (cc/shake 5341ec8e, cc/night): pinned on, so
// the page's prefetch is still checked (AGENTS.md rule 7: a test pins its switches, never the default).
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { agents: { runs: true, spaces: true } }),
);

const handles: { dispose(): void }[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

/** How many requests each endpoint has answered so far. */
async function requestCounts(handle: ApiClientHandle): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const entry of await handle.requestLog()) counts.set(entry.endpoint, (counts.get(entry.endpoint) ?? 0) + 1);
  return counts;
}

/** A feature's prefetch as the app derives it: its manifest's, or (a workbench host) its first module's. */
const prefetchOf = (id: string) => APP_FEATURES.prefetchTargets.find((target) => target.routeId === id)?.prefetch;

const withPrefetch = ENABLED_FEATURES.filter((id) => prefetchOf(id) !== undefined);

/** Features with server state of their own: a `queries.ts` (what `pnpm new:feature` writes for a tab with data). */
const withQueries = new Set(
  Object.keys(import.meta.glob('../../../src/features/*/**/queries.ts')).map(
    (file) => file.split('/features/')[1]?.split('/')[0] ?? '',
  ),
);

describe('feature prefetch', () => {
  it('every enabled feature with server state (a queries.ts) declares one', () => {
    expect(withPrefetch).toEqual(ENABLED_FEATURES.filter((id) => withQueries.has(id)));
  });

  it.each(withPrefetch)('%s: warms the queries its page reads, which the page then reuses', async (id) => {
    // The markdown engine in-process (the chat renders through it), fed by the api's deltas like the workers are.
    const markdown = createInProcessClient({
      strings: { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' },
      catalogHash: 'prefetch-test',
      flushDelayMs: 1e9,
    });
    const apiHandle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: (message) => {
        markdown.acceptDelta(message);
      },
      latencyScale: 0,
    });
    handles.push(apiHandle, markdown);
    const services = {
      ...createTestServices({ api: apiHandle.client, apiHandle, queryClient: createQueryClient() }),
      markdown,
    };
    const cache = services.queryClient.getQueryCache();
    await prefetchOf(id)?.({ queryClient: services.queryClient, api: services.api, layout: 'expanded' });

    const warmed = cache.getAll().filter((query) => query.state.status === 'success');
    expect(warmed.length, 'the prefetch filled at least one query').toBeGreaterThan(0);
    const fetched = await requestCounts(apiHandle);

    renderRoutes(buildRoutes(false), {
      services,
      layout: createFakeLayoutController('expanded'),
      initialEntries: [paths.route(id)],
    });
    await waitFor(
      () => {
        for (const query of warmed) expect(query.getObserversCount(), query.queryHash).toBeGreaterThan(0);
      },
      { timeout: 10_000 },
    );
    const after = await requestCounts(apiHandle);
    for (const [endpoint, count] of fetched) expect(after.get(endpoint), endpoint).toBe(count);
  });
});
