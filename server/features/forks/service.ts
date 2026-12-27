/**
 * What the fork and replay routes answer (A5.13). Every read of the source goes through ../sessions/service.ts ›
 * `sessionFor` (its project must be one the caller may open, accounts phase 3b), so anyone else's session is `not_found`. A fork's or a replay's
 * mode is the source's held to the caller's own ceiling. A replay is saved as a NEW session whose one turn holds what
 * the replay model said and the recorded answers it got: the source is never changed and nothing is executed.
 */
import { randomUUID } from 'node:crypto';
import type { AgentSession, SessionStorePort, Step, Turn } from '@cuckcode/agent-runtime';
import type {
  CodeReplay,
  CodeSessionFork,
  CodeSessionLineage,
  CodeSessionStep,
  ForkCodeSessionRequest,
  ReplayRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { lowerMode } from '../../core/modes.ts';
import { hostingOf } from '../sessions/hosting.ts';
import { ceilingOf, ownerOf, sessionFor } from '../sessions/service.ts';
import { asOwner, pgSessionStore } from '../sessions/store.ts';
import { copyAccountPicks } from '../sessions/account-pick-store.ts';
import { copySessionChoice } from '../sessions/choice.ts';
import { copySessionLimits } from '../sessions/limits.ts';
import { effectOfStep, effectsOfRecording } from './effects.ts';
import { projectToolExecutor } from './live.ts';
import { MAX_TURNS, recordingsOf } from './recordings.ts';
import { replayTools, routedReplayModel, type ReplayModelStep } from './replay-model.ts';
import type { ReplayedCall } from './replay.ts';
import { forksCore } from './seams.ts';
import { lineageOf, recordLineage } from './store.ts';

type ToolStep = Extract<Step, { kind: 'tool' }>;

const storeOf = (services: AppServices, principal: Principal): SessionStorePort =>
  pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID });

async function sourceOf(services: AppServices, principal: Principal, sessionId: string): Promise<AgentSession> {
  if (!isUuid(sessionId)) throw notFound('The session');
  return sessionFor(services, principal, sessionId);
}

const toolSteps = (turns: readonly Turn[]): ToolStep[] =>
  turns.flatMap((turn) => turn.steps.filter((step): step is ToolStep => step.kind === 'tool'));

export async function lineageView(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<CodeSessionLineage> {
  const store = storeOf(services, principal);
  const session = await sourceOf(services, principal, sessionId);
  const turns = await store.listTurns(session.id, { limit: MAX_TURNS });
  const steps: CodeSessionStep[] = turns.flatMap((turn, at) =>
    turn.steps
      .filter((step): step is ToolStep => step.kind === 'tool')
      .map((step) => ({
        turnId: turn.id,
        turnNumber: at + 1,
        stepIndex: step.index,
        tool: step.call.name,
        effect: effectOfStep(step),
      })),
  );
  // System scope, for the made sessions' titles; lineageOf keeps only sessions the caller holds.
  const { parent, children } = await lineageOf(services.db, session.id, principal.userId);
  const models = services.models.models.map((model) => ({ id: model.id, name: model.name }));
  return { sessionId: session.id, steps, parent, children, models };
}

export async function forkVia(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  request: ForkCodeSessionRequest,
): Promise<CodeSessionFork> {
  const store = storeOf(services, principal);
  const source = await sourceOf(services, principal, sessionId);
  const outcome = await forksCore(services).forkSession(
    store,
    {
      sourceSessionId: source.id,
      turnId: request.turnId,
      stepIndex: request.stepIndex,
      modeCeiling: ceilingOf(principal).max,
      ...(request.title === undefined ? {} : { title: request.title }),
    },
    randomUUID,
  );
  if (!outcome.ok) throw outcome.reason === 'no_session' ? notFound('The session') : conflict(outcome.reason);
  // The fork answers with the model and effort its source was set to (sessions/choice.ts).
  const forkedId = outcome.session.id;
  await asOwner(services, ownerOf(principal), async (db) => {
    await copySessionChoice(db, source.id, forkedId);
    await copySessionLimits(db, source.id, forkedId);
  });
  await copyAccountPicks(services, ownerOf(principal), source.id, forkedId);
  await recordLineage(
    services.db,
    {
      sessionId: outcome.session.id,
      sourceSessionId: source.id,
      kind: 'fork',
      fromTurnId: request.turnId,
      fromStepIndex: request.stepIndex,
      modelId: null,
      matched: null,
    },
    services.now(),
  );
  return {
    sessionId: outcome.session.id,
    title: outcome.session.title,
    mode: outcome.session.mode,
    lowered: outcome.session.mode !== source.mode,
    turns: outcome.turns,
    steps: outcome.steps,
  };
}

/** The replay turn: each model step, then the recorded answers to its calls, in order. */
function replayTurn(
  id: string,
  sessionId: string,
  prompt: string,
  modelSteps: readonly ReplayModelStep[],
  calls: readonly ReplayedCall[],
  stopped: boolean,
  at: { readonly started: number; readonly ended: number },
): Turn {
  const steps: Step[] = [];
  let next = 0;
  for (const said of modelSteps) {
    steps.push({
      kind: 'model',
      index: steps.length + 1,
      text: said.text,
      toolCalls: said.toolCalls,
      stopReason: said.toolCalls.length === 0 ? 'end_turn' : 'tool_use',
      modelId: said.modelId,
      tier: null,
    });
    for (let n = 0; n < said.toolCalls.length && next < calls.length; n += 1, next += 1) {
      const answered = calls[next];
      if (answered === undefined) break;
      steps.push({
        kind: 'tool',
        index: steps.length + 1,
        call: answered.call,
        outcome: answered.outcome,
        decision: answered.effect === null ? 'read' : 'mode',
        durationMs: 0,
      });
    }
  }
  return {
    id,
    sessionId,
    status: stopped ? 'stopped' : 'done',
    input: prompt,
    steps,
    startedAt: at.started,
    endedAt: at.ended,
    error: stopped ? 'The replay stopped at a call the recording has no answer for.' : null,
  };
}

export async function replayVia(
  services: AppServices,
  principal: Principal,
  request: ReplayRequest,
): Promise<CodeReplay> {
  const store = storeOf(services, principal);
  const source = await sourceOf(services, principal, request.sourceSessionId);
  const turns = await store.listTurns(source.id, { limit: MAX_TURNS });
  const until =
    request.untilTurnId === null ? null : { turnId: request.untilTurnId, stepIndex: request.untilStepIndex };
  if (until !== null && !turns.some((turn) => turn.id === until.turnId)) throw conflict('no_turn');
  const recordings = recordingsOf(turns, until);
  const prompt = request.prompt ?? turns[0]?.input ?? '';
  const modelName = request.modelId === null ? null : (services.models.find(request.modelId)?.name ?? request.modelId);
  const replay = await store.createSession({
    projectId: source.projectId,
    profile: source.profile,
    mode: lowerMode(source.mode, ceilingOf(principal).max),
    title: `${source.title} (replay${modelName === null ? '' : ` with ${modelName}`})`,
    parentId: null,
    subagent: null,
  });
  const started = services.now().getTime();
  const model = routedReplayModel({
    model: hostingOf(services).model(principal),
    modelId: request.modelId,
    ledger: replay.ledger,
    tools: replayTools(recordings),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  const result = await forksCore(services).runReplay({
    recordings,
    model,
    prompt,
    onUnmatched: request.onUnmatched,
    effectOf: effectsOfRecording(toolSteps(turns)),
    live: projectToolExecutor(services, principal, source.projectId, replay.id),
  });
  const turnId = randomUUID();
  await store.saveTurn(
    replayTurn(turnId, replay.id, prompt, model.steps, result.calls, result.stoppedAt !== null, {
      started,
      ended: services.now().getTime(),
    }),
  );
  await recordLineage(
    services.db,
    {
      sessionId: replay.id,
      sourceSessionId: source.id,
      kind: 'replay',
      fromTurnId: request.untilTurnId,
      fromStepIndex: request.untilStepIndex,
      modelId: request.modelId,
      matched: result.matched,
    },
    services.now(),
  );
  return {
    sessionId: replay.id,
    sourceSessionId: source.id,
    matched: result.matched,
    stoppedAt: result.stoppedAt === null ? null : { turnId, stepIndex: result.stoppedAt.stepIndex + 1 },
    title: replay.title,
    modelId: model.steps.at(-1)?.modelId ?? result.modelId,
    writesAnswered: result.writesAnswered,
    steps: result.steps,
  };
}
