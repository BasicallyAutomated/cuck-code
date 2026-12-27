/**
 * A crew member's record at its start, and the status a finished turn leaves it in (A2.6).
 */
import type { AgentSession, SubagentSpec, Turn } from '../types.ts';
import type { CrewMember, SubagentOutcome } from './types.ts';
import { claudeCodeOf, claudeCodeReason, workerTierOf } from './worker.ts';

/** A Claude Code subagent's card line, or null. */
const claudeCodeLine = (spec: SubagentSpec): string | null => {
  const choice = claudeCodeOf(spec);
  return choice === null ? null : claudeCodeReason(choice);
};

/** The ladder entry its parent named (./ladder.ts › LadderSpec, read here: ladder.ts imports this module). */
const entryOf = (spec: SubagentSpec): { entry?: string } => {
  const entry = (spec as SubagentSpec & { readonly entry?: string | null }).entry ?? null;
  return entry === null ? {} : { entry };
};

export type LiveMember = { -readonly [K in keyof CrewMember]: CrewMember[K] };
export type MemberRecord = Omit<LiveMember, 'costUsd' | 'unpricedCalls' | 'queuePosition' | 'ownCostUsd' | 'tokens'>;

export function newMember(
  session: AgentSession,
  spec: SubagentSpec,
  place: { readonly rootSessionId: string; readonly parentId: string | null; readonly depth: number },
  now: number,
): MemberRecord {
  return {
    id: session.id,
    ...place,
    role: spec.role,
    title: spec.title,
    mode: session.mode,
    status: 'starting',
    stopCause: null,
    doingNow: null,
    paused: false,
    modelId: null,
    tier: null,
    modelReason: claudeCodeLine(spec) ?? workerTierOf(spec)?.reason ?? spec.tier?.reason ?? null,
    steps: 0,
    worker: spec.worker ?? null,
    ...entryOf(spec),
    rounds: 1,
    escalation: spec.escalation ?? null,
    worktree: null,
    startedAt: now,
    endedAt: null,
    summary: null,
    error: null,
  };
}

/**
 * How a member ended: a turn that never ran is `stopped` when it was stopped and `failed` otherwise; a turn that
 * ended any way but `done` is `stopped` when someone (a budget, a person, its parent) stopped it, else `failed`.
 */
export function endStatus(turn: Turn | null, member: MemberRecord, aborted: boolean): SubagentOutcome['status'] {
  if (turn === null) return aborted ? 'stopped' : 'failed';
  if (turn.status === 'done') return 'done';
  return turn.status === 'stopped' || member.stopCause !== null ? 'stopped' : 'failed';
}

/** Its final words: the last model step's text, or null. */
export function finalText(turn: Turn | null): string | null {
  const last = turn?.steps.filter((step) => step.kind === 'model').at(-1);
  const text = last?.text ?? '';
  return text === '' ? null : text;
}
