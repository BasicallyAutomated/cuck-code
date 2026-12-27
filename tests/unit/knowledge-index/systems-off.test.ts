/**
 * `knowledge.systems` off (A5.39's half): the Knowledge panel keeps its Index tab and loses Systems
 * (`knowledgeIndexTabs`), so it never lists or changes a system; no tag request is queued and the tag job touches
 * nothing. The session half (no system-aware tools) is server/features/knowledge-bases/tools/tools-off.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    knowledge: { codeIndex: true, systems: false, rerank: true },
  }),
);
import { knowledgeIndexTabs } from '../../../src/features/code/views/knowledge/index-tabs.ts';
import { enqueueTagSystems, tagSystemsJob } from '../../../server/features/knowledge-bases/systems-hook.ts';

/** A handle or services object whose every property access throws. */
const untouchable = new Proxy(
  {},
  {
    get(_target, key) {
      if (key === 'then') return undefined;
      throw new Error(`touched ${String(key)} while the switch is off`);
    },
  },
) as never;

describe('knowledge.systems off', () => {
  it('the Knowledge panel keeps Index and has no Systems tab', () => {
    expect(knowledgeIndexTabs()).toEqual(['index']);
  });

  it('no tag request is queued, and the tag job does nothing', async () => {
    await expect(enqueueTagSystems(untouchable, 'b', { full: true })).resolves.toBeUndefined();
    await expect(tagSystemsJob(untouchable, { baseId: 'b', fileIds: null })).resolves.toBeUndefined();
  });
});
