/**
 * What a server session reads and tells at its edges, beyond its tools (A2b.2, A2b.8):
 *
 *  - `documentSections`: the project's documents (brief, plan, decision log, handoff) as the opening context of each
 *    turn, as the session's person may see them; wrapped as notes, never instructions (../memory/documents/session.ts
 *    › `startContext`);
 *  - `turnEnded`: the handoff written when a turn ends, unless the agent wrote its own during it (`sessionEnded`);
 *    a Claude Code engine turn (./on-claude-code.ts) and a terminal's turns read in (./claude-transcripts.ts) end
 *    the same way;
 *  - `superviseSoon`: the supervisor checks the session now, on a permission prompt or a failed turn, instead of at
 *    its next minute's pass (../supervisor/module.ts › `superviseSessionNow`);
 *  - `supervisorModel`: the stronger model the supervisor's ladder picked for the session, which its next turn runs
 *    on unless the person picked one for the message;
 *  - `sessionTestsWiring`: the session's TESTS port (`run_tests`, `get_test_job`; A2.29), so a turn that ran tests
 *    ends with their report in its `known_unknowns` part, and the session's lease beaten while the turn runs, so
 *    the fleet knows the owner of its test jobs is alive (A3.27: when it dies, a run still finishes and keeps its
 *    result; when the next turn beats again, the orphan is re-attached).
 *
 * Each is best effort: a module missing from this build, or a failure, never stops a turn (it is logged).
 */
import type { AgentSession, ContextSection, Turn } from '@cuckcode/agent-runtime';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import { attachHostExtension, RUNNER_OUTPUT, TESTS, type TestsToolPort } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { callerOf } from '../memory/engine.ts';
import { documentsDb } from '../memory/documents/repo.ts';
import { ProjectDocumentsService } from '../memory/documents/service.ts';
import { sessionEnded, startContext, type SessionEnd } from '../memory/documents/session.ts';
import { queueSessionLearning } from '../memory/learning/queue.ts';
import { projectIdsFromMembership } from '../memory/project-membership.ts';
import { fleetOf } from '../fleet/module.ts';
import { sessionLeaseId, sessionTestsPort } from '../lanes/tool-ports.ts';
import { superviseSessionNow } from '../supervisor/module.ts';
import { takeoverSections } from '../claude-transfer/takeover.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { supervisorDb } from '../supervisor/repo.ts';

const HANDOFF_LABEL = 'Project documents';

function documentsFor(services: AppServices, principal: Principal) {
  const orgId = principal.org?.id;
  if (orgId === undefined) return null;
  return {
    service: new ProjectDocumentsService(documentsDb(services.db), orgId, services.now),
    caller: async () => callerOf(principal, await projectIdsFromMembership(principal, services)),
  };
}

/** The project's documents as a turn's opening context (none when the person may see none). */
export function documentSections(
  services: AppServices,
  principal: Principal,
): (session: AgentSession) => Promise<readonly ContextSection[]> {
  return async (session) => {
    const docs = documentsFor(services, principal);
    if (docs === null) return [];
    const takeover = await claudeTakeover(services, principal, session);
    try {
      const text = await startContext(docs.service, await docs.caller(), session.projectId);
      return [...takeover, ...(text === null ? [] : [{ kind: 'handoff' as const, label: HANDOFF_LABEL, text }])];
    } catch (error) {
      services.log.warn({ err: error, sessionId: session.id }, 'sessions: the project documents could not be read');
      return takeover;
    }
  };
}

/** A "Continue from Claude Code" session's opening context (../claude-transfer/takeover.ts), first; else none. */
async function claudeTakeover(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
): Promise<readonly ContextSection[]> {
  if (!moduleRuns(services, 'claude-transfer')) return [];
  try {
    return await takeoverSections(services, principal, session);
  } catch (error) {
    services.log.warn({ err: error, sessionId: session.id }, 'sessions: the Claude Code takeover could not be read');
    return [];
  }
}

const EDITING = /^(write|edit|create|delete|move|rename|apply)_/;
/** Claude Code's own editing tools (a relayed turn's or a terminal transcript's). */
const ENGINE_EDITING = /^(Edit|Write|MultiEdit|NotebookEdit)$/;

/** The paths a turn's tools changed (the edits it made), in order, once each: this app's tools and Claude Code's. */
export function changedPaths(turn: Turn): readonly string[] {
  const paths = new Set<string>();
  for (const step of turn.steps) {
    if (step.kind !== 'tool' || !step.outcome.ok) continue;
    const input = step.call.input as Readonly<Record<string, unknown>> | null;
    if (EDITING.test(step.call.name) && typeof input?.['path'] === 'string') paths.add(input['path']);
    else if (ENGINE_EDITING.test(step.call.name)) {
      // A relayed turn keeps the target (../engines/relay.ts); a terminal's transcript keeps Claude Code's own input.
      const file = [input?.['target'], input?.['file_path'], input?.['notebook_path']].find(
        (value): value is string => typeof value === 'string' && value !== '',
      );
      if (file !== undefined) paths.add(file);
    }
  }
  return [...paths];
}

/** The last thing the agent said in a turn. */
export function lastText(turn: Turn): string {
  for (let index = turn.steps.length - 1; index >= 0; index -= 1) {
    const step = turn.steps[index];
    if (step?.kind === 'model' && step.text.trim() !== '') return step.text;
  }
  return '';
}

/**
 * A finished turn writes the project's handoff (unless the agent wrote its own in this session); with `order` (turns
 * read in after the fact), only when no newer session's handoff holds the place.
 */
export async function turnEnded(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  turn: Turn,
  order?: SessionEnd['order'],
): Promise<'written' | 'kept' | null> {
  queueSessionLearning(services, principal, session, turn);
  if (turn.status !== 'done') return null;
  const docs = documentsFor(services, principal);
  if (docs === null) return null;
  try {
    return await sessionEnded(docs.service, await docs.caller(), {
      projectId: session.projectId,
      sessionId: session.id,
      lastText: lastText(turn),
      openItems: [],
      changedPaths: changedPaths(turn),
      ...(order === undefined ? {} : { order }),
    });
  } catch (error) {
    services.log.warn({ err: error, sessionId: session.id }, 'sessions: the handoff could not be written');
    return null;
  }
}

/** The supervisor checks `sessionId` now (fire and forget). */
export function superviseSoon(services: AppServices, sessionId: string): void {
  superviseSessionNow(services, sessionId).catch((error: unknown) => {
    services.log.warn({ err: error, sessionId }, 'sessions: the supervisor could not check the session');
  });
}

/** The model the supervisor's "stronger model" step set for the session, or null. */
export async function supervisorModel(services: AppServices, sessionId: string): Promise<string | null> {
  try {
    const row = await supervisorDb(services.db)
      .selectFrom('supervisor_targets')
      .select('model_override')
      .where('target_key', '=', `session:${sessionId}`)
      .executeTakeFirst();
    return row?.model_override ?? null;
  } catch (error) {
    services.log.warn({ err: error, sessionId }, 'sessions: the supervisor model could not be read');
    return null;
  }
}

/** How often a running turn beats its session's lease (the fleet's heartbeat book keeps an owner alive for 30 s). */
export const SESSION_BEAT_MS = 10_000;

/** A turn's tests: what it attaches to the runtime's ports, and `close()` when the turn ends. */
export interface SessionTestsWiring {
  attach(ports: RuntimePorts): void;
  close(): void;
}

/**
 * The session's TESTS port for one turn (A2.29), and its lease beaten until `close()` (A3.27). `port` is the default
 * hosting's (../lanes/tool-ports.ts › `sessionTestsPort`); null attaches none (the turn's part then says no test
 * verifier is configured).
 */
export function sessionTestsWiring(
  services: AppServices,
  sessionId: string,
  port: TestsToolPort | null,
  beatMs: number = SESSION_BEAT_MS,
): SessionTestsWiring {
  const lease = sessionLeaseId(sessionId);
  const beat = (): void => {
    fleetOf(services)?.heartbeats.beat(lease);
  };
  beat();
  const timer = setInterval(beat, beatMs);
  timer.unref();
  return {
    attach(ports) {
      if (port !== null) attachHostExtension(ports, TESTS, port);
      // Round two's runner output (lane HYGIENE): the switch and the log folder `run_tests` and `run_command` read.
      if (port?.output !== undefined) attachHostExtension(ports, RUNNER_OUTPUT, port.output);
    },
    close() {
      clearInterval(timer);
    },
  };
}

/** The default hosting's TESTS port for `principal`'s session in `projectId`. */
export function defaultSessionTests(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'projectId'>,
): TestsToolPort {
  return sessionTestsPort(services, principal, session.projectId);
}
