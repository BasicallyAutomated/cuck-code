/**
 * A Claude Code run is lent `declare_test_update` (2026-12-09: the same rule and the same declaration on both
 * harnesses): it is its own folder, not the `test-guard` folder whose card tools are held back from a run.
 */
import { describe, expect, it } from 'vitest';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { createTestChangeToolSet, createTestFollowToolSet, DECLARE_TEST_UPDATE } from '@cuckcode/agent-runtime/tools';
import { lendable } from './engine-run-tools.ts';

describe('the declaration a test follows the person’s request, on a Claude Code run', () => {
  it('is lent, while the card tools of test protection are not', () => {
    const context = { ports: fakePorts({ model: scriptedModel([]) }), jsonSchemaOf: () => ({}) };
    const tools = [
      ...createTestFollowToolSet({ declare: () => Promise.resolve({ ok: false, reason: 'x' }) }).create(context),
      ...createTestChangeToolSet({
        propose: () => Promise.resolve({ ok: false, reason: 'x' }),
        list: () => Promise.resolve([]),
      }).create(context),
    ];
    expect(lendable(tools, new Set()).map((tool) => tool.name)).toEqual([DECLARE_TEST_UPDATE]);
  });
});
