/**
 * The backends' fragment tables (src/api/worker/fragments.ts): every request endpoint is served by exactly one
 * fragment per backend, both backends agree on the boot path (their core entries), a lazy mock fragment's variants
 * are the ones the complete dataset holds (src/mocks/index.ts and the fragment cannot drift), what fragments need of
 * each other has no cycle, and the MockBackend loads a lazy fragment on its first request, once, retrying a failed
 * load.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  ENDPOINT_IDS,
  endpointDef,
  chatApi,
  type FeatureApi,
  type RequestEndpointId,
} from '../../../src/api/contract/index.ts';
import { endpointIdsOf, FragmentTable, core, lazy } from '../../../src/api/worker/fragments.ts';
import { HTTP_FRAGMENTS } from '../../../src/api/worker/http/routes.ts';
import { MOCK_FRAGMENTS } from '../../../src/api/worker/mock/fragments.ts';
import { createCoreMockDataset } from '../../../src/mocks/core.ts';
import { createMockDataset } from '../../../src/mocks/index.ts';
import { backend, ctx, disposeMockBackends } from './mock-harness.ts';

const requestIds = ENDPOINT_IDS.filter((id) => endpointDef(id).kind === 'request') as RequestEndpointId[];

const coreApis = (entries: readonly { readonly kind: string; readonly api: FeatureApi }[]): Set<FeatureApi> =>
  new Set(entries.filter((entry) => entry.kind === 'core').map((entry) => entry.api));

afterEach(() => {
  disposeMockBackends();
});

describe('the fragment tables', () => {
  it('route every request endpoint to exactly one fragment per backend', () => {
    for (const table of [new FragmentTable(MOCK_FRAGMENTS), new FragmentTable(HTTP_FRAGMENTS)]) {
      for (const id of requestIds) expect(() => table.entryOf(id), id).not.toThrow();
    }
  });

  it('agree on the boot path: the same features are core in both backends', () => {
    expect(coreApis(MOCK_FRAGMENTS)).toEqual(coreApis(HTTP_FRAGMENTS));
  });

  it("list each fragment's handlers and routes for its own endpoints only", async () => {
    for (const { entry, fragment } of await new FragmentTable(HTTP_FRAGMENTS).loadAll()) {
      expect(Object.keys(fragment).sort()).toEqual(
        endpointIdsOf(entry.api)
          .filter((id) => endpointDef(id).kind === 'request')
          .sort(),
      );
    }
    for (const { entry, fragment } of await new FragmentTable(MOCK_FRAGMENTS).loadAll()) {
      const own = new Set<string>(endpointIdsOf(entry.api));
      for (const id of Object.keys(fragment.data?.(1) ?? {})) expect(own.has(id), id).toBe(true);
    }
  });

  it("hold the core's variants in src/mocks/core.ts and each lazy fragment's in that fragment, as the dataset does", async () => {
    const whole = createMockDataset(1).endpoints as Readonly<Record<string, unknown>>;
    const served: Record<string, unknown> = { ...createCoreMockDataset(1).endpoints };
    for (const { entry, fragment } of await new FragmentTable(MOCK_FRAGMENTS).loadAll()) {
      if (entry.kind === 'core') expect(fragment.data, 'a core fragment brings no variants').toBeUndefined();
      Object.assign(served, fragment.data?.(1));
    }
    expect(Object.keys(served).sort()).toEqual(Object.keys(whole).sort());
    expect(served).toEqual(whole);
  });

  it('never need each other in a cycle', async () => {
    const fragments = new Map(
      (await new FragmentTable(MOCK_FRAGMENTS).loadAll()).map((each) => [each.entry.api, each]),
    );
    const visit = (api: FeatureApi, path: readonly FeatureApi[]): void => {
      expect(path.includes(api), 'a cycle of needs').toBe(false);
      for (const next of fragments.get(api)?.fragment.needs ?? []) visit(next, [...path, api]);
    };
    for (const api of fragments.keys()) visit(api, []);
  });

  it('load a lazy entry once, and again after a failed load', async () => {
    let calls = 0;
    const table = new FragmentTable([
      lazy(chatApi, () => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve('loaded');
      }),
    ]);
    const entry = table.entryOf(endpointIdsOf(chatApi)[0] ?? 'sendMessage');
    await expect(table.load(entry)).rejects.toThrow('offline');
    await expect(table.load(entry)).resolves.toBe('loaded');
    await expect(table.load(entry)).resolves.toBe('loaded');
    expect(calls).toBe(2);
  });

  it('refuse two fragments for one endpoint', () => {
    expect(() => new FragmentTable([core(chatApi, 1), core(chatApi, 2)])).toThrow(/two fragments serve/);
  });
});

describe('MockBackend', () => {
  it('serves every lazy fragment on its first request, with its variants, needs and lent state', async () => {
    // Generic over the table (no feature named: `pnpm feature:remove` must leave this file alone). Handlers may refuse
    // these empty params; a developer error (no handler, lent state read before its fragment loaded) may not happen.
    const api = backend();
    for (const entry of MOCK_FRAGMENTS.filter((each) => each.kind === 'lazy')) {
      const id = endpointIdsOf(entry.api).find((each) => endpointDef(each).kind === 'request') as RequestEndpointId;
      const outcome = await api.request(id, {}, ctx()).then(
        () => 'ok',
        (error: unknown) =>
          error instanceof Error && error.message.startsWith('MockBackend:') ? error.message : 'answered',
      );
      expect(outcome, id).not.toMatch(/^MockBackend:/);
    }
  });
});
