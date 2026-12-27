/**
 * The mock agent's `crew` turn (A2.7): plays `AGENT_SCRIPT.crew` on a ./crew.ts `MockCrew` — six nested subagents,
 * the deepest asking in the parent, each finishing deepest first once any pause is lifted, results back as cards.
 */
import type { PermissionDecision, PermissionRequestPart, SubagentNode } from '../../api/contract/index.ts';
import type { AgentTurnIo } from './agent.ts';
import type { MockCrew, MockParentPrice } from './crew.ts';
import { AGENT_SCRIPT } from './script.ts';

/** What the crew scenario needs from the turn beyond the agent's own io (the workspace provides it). */
export interface CrewTurnIo {
  /**
   * The session's crew for this turn (empty), whose changes go out as `code.crew`; `parent` prices the parent-alone
   * estimate when the turn names workers (parent by request).
   */
  begin(allowed: number | null, parent?: MockParentPrice): MockCrew;
  /** Asks the person in the PARENT's transcript (a permission card); answers the decision. */
  ask(part: PermissionRequestPart): Promise<PermissionDecision>;
  /** Waits `ms` (paced like the rest of the turn; throws when the turn is stopped). */
  pace(ms: number): Promise<void>;
  readonly signal: AbortSignal;
}

/** Plays the `crew` scenario: six nested subagents, one asking in the parent, results back as cards. */
export async function crewTurn(io: AgentTurnIo, crewIo: CrewTurnIo): Promise<void> {
  const script = AGENT_SCRIPT.crew;
  await io.say(script.intro);
  const crew = crewIo.begin(script.allowed);
  const ids = new Map<string, string>();
  const nodes = new Map<string, SubagentNode>();
  for (const member of script.members) {
    const parentId = member.parent === null ? null : (ids.get(member.parent) ?? null);
    const node = crew.start({
      parentId,
      role: member.role,
      title: member.title,
      task: member.task,
      modelId: member.modelId,
      modelReason: member.modelReason,
    });
    ids.set(member.key, node.subagentId);
    nodes.set(member.key, node);
    crew.update(node.subagentId, { doingNow: member.doing }, script.costUsd / 2);
    if (member.parent === null) await crewIo.pace(script.stepMs);
  }
  const summary = (node: SubagentNode) => ({
    subagentId: node.subagentId,
    role: node.role,
    title: node.title,
    mode: node.mode,
    modelId: node.modelId,
    modelReason: node.modelReason,
    status: node.status,
  });
  const roots = script.members.filter((member) => member.parent === null).map((member) => member.key);
  await io.part({
    type: 'subagent_started',
    id: io.newId(),
    subagents: roots.flatMap((key) => {
      const node = nodes.get(key);
      return node === undefined ? [] : [summary(node)];
    }),
  });

  // The deepest subagent asks: its card waits on you, the question shows in the parent, labelled with who asked.
  const askerId = ids.get(script.asks.key) ?? '';
  const asker = script.members.find((member) => member.key === script.asks.key);
  crew.update(askerId, { status: 'waiting_on_you' });
  const decision = await crewIo.ask({
    type: 'permission_request',
    id: io.newId(),
    action: 'edit',
    tool: script.asks.tool,
    target: script.askedTarget(script.asks.path, asker?.title ?? ''),
    cwd: null,
    sessionRule: 'edits',
    options: ['allow_once', 'allow_session', 'deny'],
    status: 'pending',
    decision: null,
  });
  crew.update(askerId, { status: 'working' });

  // Deepest first: each finishes once any pause is lifted; one a person stopped stays stopped.
  for (const member of [...script.members].reverse()) {
    const id = ids.get(member.key) ?? '';
    await crewIo.pace(script.stepMs);
    const denied = member.key === script.asks.key && decision === 'deny';
    await crew.finish(
      id,
      denied ? 'failed' : 'done',
      denied ? script.denied : member.summary,
      script.costUsd,
      crewIo.signal,
    );
  }
  const listed = crew.list().data;
  for (const key of roots) {
    const node = listed.find((entry) => entry.subagentId === ids.get(key));
    if (node === undefined) continue;
    const member = script.members.find((entry) => entry.key === key);
    await io.part({
      type: 'subagent_result',
      id: io.newId(),
      subagent: summary(node),
      summary: node.status === 'done' ? (member?.summary ?? '') : script.stopped,
      costUsd: node.costUsd,
      durationMs: null,
    });
  }
  await io.say(decision === 'deny' ? script.denied : script.summary);
}
