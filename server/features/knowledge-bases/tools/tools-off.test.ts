/**
 * `knowledge.systems` off (the server half): a session's knowledge tool set offers `search_knowledge_bases` only,
 * never the five system-aware tools, even when the host gives index access. Negative control: the same set with the
 * switch on (tools.test.ts, the default) holds all six.
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../../tests/setup/capabilities.ts')).withSwitches(importOriginal, {
    knowledge: { codeIndex: true, systems: false, rerank: true },
  }),
);
import { createKnowledgeToolSet, SEARCH_KNOWLEDGE_BASES, type KnowledgeSearchAccess } from '../tool.ts';
import type { KnowledgeIndexAccess } from './access.ts';

describe('knowledge.systems off', () => {
  it('the tool set is the search alone', () => {
    const search: KnowledgeSearchAccess = () => Promise.resolve({ ok: true, searched: [], hits: [], truncated: false });
    const index: KnowledgeIndexAccess = () => Promise.resolve({ ok: false, reason: 'gap', message: 'unused' });
    const tools = createKnowledgeToolSet(search, index).create({ ports: {} as never, jsonSchemaOf: () => ({}) });
    expect(tools.map((tool) => tool.name)).toEqual([SEARCH_KNOWLEDGE_BASES]);
  });
});
