/**
 * The mock agent's `parent` turn (parent by request, A5.63): plays ./parent-script.ts on a ./crew.ts `MockCrew`. The
 * parent names Qwen as the worker, checks each round itself, sends corrections for a second round, then escalates to
 * a stronger model with its reason (the second worker's card says whom it took over from, and why), and closes with
 * the results back as cards and the bar's savings line.
 */
import type { SubagentEscalation, SubagentNode } from '../../api/contract/index.ts';
import type { AgentTurnIo } from './agent.ts';
import type { CrewTurnIo } from './crew-turn.ts';
import type { MockCrew } from './crew.ts';
import { PARENT_SCRIPT, type ParentScriptWorker } from './parent-script.ts';

const summaryOf = (node: SubagentNode) => ({
  subagentId: node.subagentId,
  role: node.role,
  title: node.title,
  mode: node.mode,
  modelId: node.modelId,
  modelReason: node.modelReason,
  status: node.status,
});

/** Starts one scripted worker on its first round. */
function startWorker(crew: MockCrew, script: ParentScriptWorker, escalation: SubagentEscalation | null): SubagentNode {
  const [first] = script.rounds;
  return crew.start({
    parentId: null,
    role: script.role,
    title: script.title,
    task: first.message,
    modelId: script.modelId,
    modelReason: script.modelReason,
    worker: {
      ...script.worker,
      rounds: 1,
      tokens: first.tokens,
      escalation,
    },
  });
}

/** Plays one round: its doing-now line, then its finish (once any pause is lifted). */
async function playRound(
  crew: MockCrew,
  crewIo: CrewTurnIo,
  id: string,
  round: ParentScriptWorker['rounds'][number],
): Promise<void> {
  crew.update(id, { doingNow: round.doing });
  await crewIo.pace(PARENT_SCRIPT.stepMs);
  await crew.finish(id, 'done', round.summary, round.costUsd, crewIo.signal);
}

export async function parentTurn(io: AgentTurnIo, crewIo: CrewTurnIo): Promise<void> {
  const script = PARENT_SCRIPT;
  await io.say(script.intro);
  const crew = crewIo.begin(script.allowed, script.parent);

  // The cheap worker, named by the parent: round 1, then the parent's corrections as round 2.
  const first = startWorker(crew, script.first, null);
  await io.part({ type: 'subagent_started', id: io.newId(), subagents: [summaryOf(first)] });
  for (const [index, round] of script.first.rounds.entries()) {
    if (index > 0) crew.followUp(first.subagentId, round.message, round.tokens);
    await playRound(crew, crewIo, first.subagentId, round);
    await io.say(script.checked[index] ?? '');
  }

  // Out of its depth after two rounds: the parent escalates to a stronger model of its choosing, its reason recorded.
  const second = startWorker(crew, script.second, {
    fromSubagentId: first.subagentId,
    fromModelId: script.first.modelId,
    fromTier: 'fast',
    toModelId: script.second.modelId,
    toTier: script.escalation.toTier,
    reason: script.escalation.reason,
    frontierEntry: null,
  });
  await io.part({ type: 'subagent_started', id: io.newId(), subagents: [summaryOf(second)] });
  await playRound(crew, crewIo, second.subagentId, script.second.rounds[0]);

  const listed = crew.list().data;
  for (const [node, worker] of [
    [first, script.first],
    [second, script.second],
  ] as const) {
    const done = listed.find((entry) => entry.subagentId === node.subagentId);
    if (done === undefined) continue;
    await io.part({
      type: 'subagent_result',
      id: io.newId(),
      subagent: summaryOf(done),
      summary: worker.rounds[worker.rounds.length - 1]?.summary ?? '',
      costUsd: done.costUsd,
      durationMs: null,
    });
  }
  await io.say(script.summary);
}
