/**
 * The runtime's crew (`@cuckcode/agent-runtime/subagents`) as the chat kit's crew bar reads it: each member becomes
 * a `CrewMemberView`, its times as timestamps, and a crew card's pause, resume and stop go back to the crew. The one
 * seam between the two shapes, so the bar, the panel and the walk all read the runtime the same way.
 */
import { workerCardOf, type Crew, type CrewMember, type CrewState } from '@cuckcode/agent-runtime/subagents';
import type { CrewMemberView, CrewSnapshot } from '@cuckcode/chat-ui';
import type { AgentPartAction } from '../../../../api/contract/index.ts';

const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

export function memberView(member: CrewMember): CrewMemberView {
  return {
    subagentId: member.id,
    parentId: member.parentId,
    role: member.role,
    title: member.title,
    mode: member.mode,
    status: member.status,
    modelId: member.modelId,
    modelReason: member.modelReason,
    doingNow: member.doingNow,
    progress: null,
    queuePosition: member.queuePosition,
    machineId: null,
    // Spend with an unpriced call in it is a floor: shown, never as the whole (the card's figure is still the sum).
    costUsd: member.costUsd,
    startedAt: iso(member.startedAt),
    endedAt: iso(member.endedAt),
    supervisor: null,
    paused: member.paused,
    worker: workerCardOf(member),
  };
}

export function crewSnapshotOf(state: CrewState): CrewSnapshot {
  return {
    members: state.members.map(memberView),
    costUsd: state.costUsd,
    allowed: state.limit,
    workerSpend: state.workerSpend,
  };
}

/** A crew card's action on the runtime crew. */
export function actOnCrew(crew: Crew, action: Extract<AgentPartAction, { kind: 'subagent' }>): void {
  if (action.op === 'pause') crew.pause(action.subagentId);
  else if (action.op === 'resume') crew.resume(action.subagentId);
  else crew.stop(action.subagentId);
}
