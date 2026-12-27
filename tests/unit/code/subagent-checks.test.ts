/**
 * A subagent's planned checks on its crew card (A2b.16, cc392): `SubagentNode.checks` in the contract, its zod schema
 * (the HTTP backend keeps it, and refuses a malformed one), the mock's sample card, and the contract's node feeding
 * the chat kit's `CrewMemberView` as it is.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type { CrewMemberView } from '@cuckcode/chat-ui';
import type { SubagentChecks, SubagentNode } from '../../../src/api/contract/index.ts';
import { subagentChecksSchema } from '../../../src/api/worker/http/check-budget.ts';
import { subagentListSchema, subagentNodeSchema } from '../../../src/api/worker/http/code.ts';
import { createCodeMocks } from '../../../src/mocks/code.mock.ts';

const checks: SubagentChecks = {
  preset: 'conservative',
  risk: 'high',
  checks: [
    { kind: 'reviewer', run: true, required: true, cause: 'required_action', requiredBy: 'push' },
    { kind: 'mutation', run: false, required: false, cause: 'switch_off', requiredBy: null },
  ],
  summary: 'conservative · high risk (risky action push) · runs reviewer (required by push) · skips mutation',
};

const node: SubagentNode = {
  subagentId: 's1',
  sessionId: 's1',
  parentId: null,
  role: 'coder',
  title: 'Part a',
  mode: 'acceptEdits',
  modelId: 'm',
  modelReason: null,
  status: 'working',
  doingNow: null,
  progress: null,
  queuePosition: null,
  machineId: null,
  costUsd: 0,
  startedAt: '2026-11-18T00:00:00.000Z',
  endedAt: null,
  supervisor: null,
  paused: false,
  checks,
  worker: null,
};

describe('SubagentNode.checks', () => {
  it('the schema infers the contract type', () => {
    expectTypeOf<z.infer<typeof subagentChecksSchema>>().toEqualTypeOf<SubagentChecks>();
    expectTypeOf<z.infer<typeof subagentNodeSchema>['checks']>().toEqualTypeOf<SubagentChecks | null>();
  });

  it('a card keeps its checks over HTTP, and an unplanned one says null', () => {
    expect(subagentNodeSchema.parse(node).checks).toEqual(checks);
    expect(subagentNodeSchema.parse({ ...node, checks: null }).checks).toBeNull();
  });

  it('refuses a card without the field or with a malformed plan', () => {
    const { checks: _dropped, ...without } = node;
    expect(subagentNodeSchema.safeParse(without).success).toBe(false);
    expect(subagentNodeSchema.safeParse({ ...node, checks: { ...checks, risk: 'extreme' } }).success).toBe(false);
    expect(
      subagentNodeSchema.safeParse({ ...node, checks: { ...checks, checks: [{ kind: 'astrology', run: true }] } })
        .success,
    ).toBe(false);
  });

  it('the mock lists its sample card with checks that validate', () => {
    const parsed = subagentListSchema.parse(createCodeMocks().listCodeSubagents.populated);
    expect(parsed.data.some((entry) => entry.checks !== null)).toBe(true);
  });

  it('the contract node is the chat kit’s crew member, checks included', () => {
    expectTypeOf<SubagentNode>().toExtend<CrewMemberView>();
    const member: CrewMemberView = node;
    expect(member.checks?.checks.map((check) => check.kind)).toEqual(['reviewer', 'mutation']);
  });
});
