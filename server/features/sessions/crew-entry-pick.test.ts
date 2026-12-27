/**
 * A subagent its parent started with `entry` (start_subagent's ladder entry) keeps that entry's model on a reply pinned
 * to the person's pick. Found 2026-12-04 (Puzzle Site 2, one session): the reply was pinned to GLM 5.3 Flash,
 * three designers started with entry claude-opus-5-5 were assigned Opus by the ladder, and every call went to GLM:
 * `SessionCrews.parentChose` counted a named model or an escalation, never a named entry, so `helperOnPick` moved
 * them onto the pick. A worker named by `model` kept Opus in the same reply.
 */
import type { AgentSession, ModelRequest, SubagentSpec } from '@cuckcode/agent-runtime';
import type { Crew, CrewMember, CrewState } from '@cuckcode/agent-runtime/subagents';
import { describe, expect, it } from 'vitest';
import { newMember } from '../../../packages/agent-runtime/src/subagents/member.ts';
import type { BilledRequest } from '../accounts/billing.ts';
import type { AppServices } from '../../core/module.ts';
import { withLedgerReply } from '../ledger/reply-scope.ts';
import { SessionCrews } from './crew.ts';
import { helperOnPick } from './hosting.ts';

const GLM = 'fireworks/glm-5p3-flash';
const OPUS = 'anthropic/claude-opus-5-5';

const session = (id: string): AgentSession => ({ id, mode: 'auto' }) as unknown as AgentSession;

const spec = (extra: Record<string, unknown>): SubagentSpec => ({
  role: 'designer',
  title: 'Option F brand bible + logo',
  task: 'a logo',
  mode: 'auto',
  budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
  lane: null,
  tier: null,
  ...extra,
});

function crewOf(members: readonly CrewMember[]): Crew {
  const state = { rootSessionId: 'root', members } as unknown as CrewState;
  return { snapshot: () => state, subscribe: () => () => undefined } as unknown as Crew;
}

const member = (id: string, extra: Record<string, unknown>): CrewMember => ({
  ...newMember(session(id), spec(extra), { rootSessionId: 'root', parentId: null, depth: 1 }, 0),
  ownCostUsd: 0,
  costUsd: 0,
  unpricedCalls: 0,
  queuePosition: null,
  tokens: { input: 0, output: 0 },
});

describe('a named ladder entry on a pinned reply', () => {
  it('keeps the entry’s model; a subagent nobody chose a model for still runs on the pick', () => {
    const crews = new SessionCrews({} as AppServices);
    crews.attach(
      session('root'),
      { userId: 'u', orgId: 'o' },
      crewOf([member('named-entry', { entry: 'claude-opus-5-5' }), member('unnamed', {})]),
    );
    const call = (subagentId: string): ModelRequest => ({
      ledger: { kind: 'subagent', projectId: 'p', sessionId: 'root', subagentId },
      tier: { tier: 'strong', reason: "the agent's pick" },
      modelId: OPUS,
      system: '',
      messages: [],
      tools: [],
      signal: new AbortController().signal,
    });
    const billed: BilledRequest = {
      role: 'coder',
      projectId: 'p',
      messages: [],
      maxOutputTokens: 1,
      signal: new AbortController().signal,
    };
    const pinned = { sessionId: 'root', replyId: 'r', askedModelId: GLM, pinnedModelId: GLM };
    const seen = withLedgerReply(pinned, () => ({
      namedEntry: helperOnPick(call('named-entry'), billed, (id) => crews.parentChose(id)),
      unnamed: helperOnPick(call('unnamed'), billed, (id) => crews.parentChose(id)),
    }));
    // null: no pick put in its place, so the call goes on the entry's model (Opus).
    expect(seen).toEqual({ namedEntry: null, unnamed: GLM });
  });
  it('holds a worker to the model its parent named (by model, escalation or entry), never one nobody named', () => {
    const QWEN = 'openai/qwen4-35b-a3b';
    const worker = { modelId: QWEN, displayName: 'Qwen4 35B-A3B', tier: 'standard', asked: QWEN, effort: null };
    const escalation = {
      fromSubagentId: 'named',
      fromModelId: QWEN,
      fromTier: 'standard',
      toModelId: OPUS,
      toTier: 'strong',
      reason: 'two rounds failed',
      frontierEntry: null,
    };
    const crews = new SessionCrews({} as AppServices);
    crews.attach(
      session('root'),
      { userId: 'u', orgId: 'o' },
      crewOf([
        member('named', { worker }),
        member('escalated', { escalation }),
        member('named-entry', { entry: 'claude-opus-5-5' }),
        member('unnamed', {}),
      ]),
    );
    expect({
      named: crews.parentNamed('named', QWEN),
      namedOther: crews.parentNamed('named', OPUS),
      escalated: crews.parentNamed('escalated', OPUS),
      escalatedOther: crews.parentNamed('escalated', GLM),
      entry: crews.parentNamed('named-entry', OPUS),
      unnamed: crews.parentNamed('unnamed', GLM),
      unknown: crews.parentNamed('nobody', QWEN),
    }).toEqual({
      named: true,
      namedOther: false,
      escalated: true,
      escalatedOther: false,
      entry: true,
      unnamed: false,
      unknown: false,
    });
  });
});
