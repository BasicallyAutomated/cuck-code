/**
 * The `knowledge.rerank` switch's off state (config/capabilities.ts; docs/architecture/knowledge-rerank.md): with it
 * off there is no rerank stage at all, so no candidate can leave for a reranker, and nothing (no key, no account, no
 * database) is even looked at. The on state is proven by server/features/knowledge-bases/rerank/
 * verify-knowledge-rerank.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { knowledge: { rerank: false } }),
);
import type { AppServices } from '../../../server/core/module.ts';
import { rerankStageFor } from '../../../server/features/knowledge-bases/rerank-stage.ts';

describe('knowledge.rerank off', () => {
  it('gives no rerank stage and reads nothing to decide it', async () => {
    const touched: string[] = [];
    const services = new Proxy({} as AppServices, {
      get(_target, key) {
        touched.push(String(key));
        throw new Error(`services.${String(key)} was read`);
      },
    });
    const stage = await rerankStageFor(services, { orgId: 'org', projectId: null, userId: 'user' });
    expect(stage).toBeNull();
    expect(touched).toEqual([]);
  });
});
