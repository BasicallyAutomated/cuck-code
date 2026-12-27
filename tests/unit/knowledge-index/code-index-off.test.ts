/**
 * `knowledge.codeIndex` off (A5.39's half: the UI): the Knowledge panel offers neither the Index nor the Systems tab
 * (`knowledgeIndexTabs`, the panel's one read of the switches), so it makes no index or systems request.
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    knowledge: { codeIndex: false, systems: true, rerank: true },
  }),
);
import { knowledgeIndexTabs } from '../../../src/features/code/views/knowledge/index-tabs.ts';

describe('knowledge.codeIndex off', () => {
  it('the Knowledge panel has no Index and no Systems tab', () => {
    expect(knowledgeIndexTabs()).toEqual([]);
  });
});
