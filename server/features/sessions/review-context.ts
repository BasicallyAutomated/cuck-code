/**
 * The session context Auto's reviewer judges an action in (2026-11-25; packages/agent-runtime/src/gate/
 * review-context.ts): the session's goal (its first person message, read here from `agent_turns`), its title and
 * focus, the person's last messages and the agent's last actions (the session store), the person's machines (the
 * machines module's `list_machines` port), the project's folder and the person's strictness (Settings ›
 * Personalization). Each piece that cannot be read is left out, never fatal: the reviewer then judges with less.
 */
import type {
  AgentSession,
  ReviewContext,
  ReviewRequest,
  ReviewerStrictness,
  SessionStorePort,
  Turn,
} from '@cuckcode/agent-runtime';
import { DEFAULT_REVIEWER_STRICTNESS, sessionReviewContext } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { openForCode } from '../code/workspace.ts';
import { machinesToolPortOf } from '../machines/module.ts';
import { actorFor } from '../machines/service.ts';
import { machinesOffFor } from './limits.ts';
import { sessionConfined } from './hosting.ts';
import { reviewerStrictnessFor } from '../settings/module.ts';
import { sessionFocusOf } from './focus.ts';
import { sessionsDb } from './store.ts';

export type ReviewContextLoader = (request: ReviewRequest, signal: AbortSignal) => Promise<ReviewContext | null>;

/** The session's first person message: its oldest turn that was not rewound. */
async function firstInputOf(services: AppServices, sessionId: string): Promise<string | null> {
  const row = await sessionsDb(services.db)
    .selectFrom('agent_turns')
    .select(['turn'])
    .where('session_id', '=', sessionId)
    .where('rewound_at', 'is', null)
    .orderBy('started_at', 'asc')
    .orderBy('id', 'asc')
    .limit(1)
    .executeTakeFirst();
  if (row === undefined) return null;
  const turn: unknown = typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn;
  const input = (turn as { readonly input?: unknown } | null)?.input;
  return typeof input === 'string' ? input : null;
}

/** The session's turn running now (its steps so far), or null. */
async function currentTurnOf(services: AppServices, sessionId: string): Promise<Turn | null> {
  const row = await sessionsDb(services.db)
    .selectFrom('agent_turns')
    .select(['turn'])
    .where('session_id', '=', sessionId)
    .where('status', '=', 'running')
    .where('rewound_at', 'is', null)
    .orderBy('started_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (row === undefined) return null;
  return (typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn) as Turn;
}

/**
 * Each piece of the reviewer's context answers within this, or the reviewer goes on without it (2026-11-26: the
 * machines list waited on AutoHUB while it answered 429, with no deadline, and a reply hung for good at "Checking with
 * the reviewer"). A missing piece makes the review less informed, never stuck.
 */
export const REVIEW_CONTEXT_DEADLINE_MS = 5_000;

export function within<T>(
  promise: Promise<T>,
  fallback: T,
  ms = REVIEW_CONTEXT_DEADLINE_MS,
  onLate?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      onLate?.();
      resolve(fallback);
    }, ms);
  });
  return Promise.race([promise.catch(() => fallback), late]).finally(() => {
    clearTimeout(timer);
  });
}

/** The reviewer's context loader for `principal`'s sessions, over `store` (the runtime's own session store). */
export function reviewContextFor(
  services: AppServices,
  principal: Principal,
  store: Pick<SessionStorePort, 'getSession' | 'listTurns'>,
): ReviewContextLoader {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  // Which piece was late, named in the log, so a slow one is found the first time it happens.
  const named =
    <T>(piece: string) =>
    (promise: Promise<T>, fallback: T): Promise<T> =>
      within(promise, fallback, REVIEW_CONTEXT_DEADLINE_MS, () => {
        services.log.warn(
          { piece, ms: REVIEW_CONTEXT_DEADLINE_MS },
          'reviewer: a context piece did not answer in time',
        );
      });
  return sessionReviewContext({
    sessions: store,
    firstInput: (sessionId) => named<string | null>('first input')(firstInputOf(services, sessionId), null),
    currentTurn: (sessionId) => named<Turn | null>('current turn')(currentTurnOf(services, sessionId), null),
    // Read at each review: the machines module may not be ready when the runtime is built.
    machines: {
      list: async (session) =>
        (await named<Awaited<ReturnType<NonNullable<ReturnType<typeof machinesToolPortOf>>['list']>> | undefined>(
          'machines',
        )(
          Promise.resolve(
            machinesToolPortOf(services, actorFor(principal), {
              offFor: machinesOffFor(services, { userId: principal.userId, orgId: principal.org?.id ?? null }),
            })?.list(session),
          ),
          undefined,
        )) ?? {
          visible: [],
        },
    },
    projectFolder: (session: AgentSession) =>
      named<string | null>('project folder')(
        withTenant(
          services.db,
          owner,
          async (db) => (await openForCode(db, services, principal, session.projectId, 'read')).dir,
        ),
        null,
      ),
    // Whether this session's own commands run in this machine's sandbox (./limits.ts, ./local-sandbox.ts): not Free,
    // the sandbox can be made here, and the session is not placed on another machine or a worker's lease.
    confined: (session: AgentSession) =>
      named<boolean>('confined')(sessionConfined(services, principal, session.id), false),
    focus: (session: AgentSession) =>
      named<string | null>('focus')(
        withTenant(services.db, owner, async (db) => (await sessionFocusOf(db, session.id)).focusPath),
        null,
      ),
    strictness: (): Promise<ReviewerStrictness> =>
      moduleRuns(services, 'settings')
        ? named<ReviewerStrictness>('strictness')(
            reviewerStrictnessFor(services.db, principal.userId),
            DEFAULT_REVIEWER_STRICTNESS,
          )
        : Promise.resolve(DEFAULT_REVIEWER_STRICTNESS),
  });
}
