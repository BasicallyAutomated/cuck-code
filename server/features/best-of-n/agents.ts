/**
 * The real `AttemptAgentPort` (A5.9): each attempt is a code SESSION of the run's opener, working on its lane.
 *
 *  - START: a session through the sessions module's public API (`startSession`, in the lane's mode); the session is
 *    named as the lane's worker (the lanes service's `update`), so everything that asks "which lane is this session
 *    in" (its mode ceiling, `run_tests`, the tool host the session hosting roots on the lane's tree) finds this one.
 *    Its one turn is the task plus the approach, run through `reply` in the background (re-attachable like any turn).
 *  - FINISHED: when the turn is over, what the session left in the lane's tree is committed on the attempt's branch
 *    through the git service (provenance trailers naming the session and the lane); the verifier scores that commit.
 *  - SPEND: the sum of the session's own rows in the ledger (`ai_ledger.session_id`: a subagent's and a reviewer
 *    check's calls roll up to their session), read in the org's tenant transaction. Never estimated.
 *  - STOP: the turn's Stop (`cancelReply`: in this process or in the engine), as a person's Stop button.
 *
 * Nothing here edits the sessions module (server/features/sessions/service.ts is another lane's): it is reached only
 * through `startSession`, `reply` and `cancelReply`.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { GitServiceError } from '../git/errors.ts';
import type { LaneService } from '../lanes/service.ts';
import { cancelReply, reply, startSession } from '../sessions/service.ts';
import type { AttemptAgentPort } from './types.ts';

interface Running {
  readonly runKey: string;
  readonly done: Promise<void>;
}

/** The attempts' turns this app is running, by session (one app, many requests: a later request stops or waits). */
const running = new WeakMap<AppServices, Map<string, Running>>();
const runningOf = (services: AppServices): Map<string, Running> => {
  let found = running.get(services);
  if (found === undefined) {
    found = new Map();
    running.set(services, found);
  }
  return found;
};

/** What the attempt's agent is told: the task, then its approach. */
export function attemptPrompt(
  task: { readonly title: string; readonly instructions: string },
  approach: {
    readonly label: string;
    readonly instructions: string;
  },
): string {
  return [
    `Task: ${task.title}`,
    task.instructions,
    '',
    `Approach (${approach.label}): ${approach.instructions}`,
    'You are one of several attempts at this task, each on its own branch; a verifier scores each against the',
    "project's definition of done. Work only in this tree; your changes are committed when your turn ends.",
  ].join('\n');
}

export interface SessionAttemptAgentsOptions {
  readonly services: AppServices;
  /** The run's opener: the attempts' sessions are theirs, and spend is read in their organisation. */
  readonly principal: Principal;
  readonly lanes: LaneService;
}

export function sessionAttemptAgents(options: SessionAttemptAgentsOptions): AttemptAgentPort {
  const { services, principal, lanes } = options;
  const live = runningOf(services);
  const scope = { userId: principal.userId, orgId: principal.org?.id ?? null };

  async function commitWork(laneId: string, sessionId: string, label: string): Promise<void> {
    const lane = await lanes.get(laneId);
    try {
      await lanes.git.commit({
        worktree: lane.tree.path,
        message: `feat: best-of-n attempt (${
          label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'attempt'
        })`,
        paths: null,
        trailers: { 'Cuck-Session': sessionId, 'Cuck-Lane': laneId },
      });
    } catch (error) {
      // Nothing changed is an answer (the verifier scores the base); a refused commit is said in the log.
      if (error instanceof GitServiceError && error.code === 'nothing_to_commit') return;
      services.log.warn({ err: error, laneId, sessionId }, 'best-of-n: the attempt’s work could not be committed');
    }
  }

  return {
    async start({ task, approach, lane, attemptId }) {
      const session = await startSession(services, principal, lane.projectId, {
        title: `${task.title} · ${approach.label}`,
        mode: lane.mode,
      });
      await lanes.update(lane.id, (current) => ({
        ...current,
        workers: [
          ...current.workers.filter((worker) => worker.id !== attemptId),
          { kind: 'session', id: session.id, name: approach.label },
        ],
      }));
      const runKey = randomUUID();
      const content = attemptPrompt(task, approach);
      const choice = approach.model === null ? {} : { modelId: approach.model };
      const done = (async () => {
        try {
          for await (const _event of reply(
            services,
            principal,
            session.id,
            runKey,
            content,
            new AbortController().signal,
            0,
            choice,
          )) {
            // drained: the turn's own recorder keeps what it said
          }
        } catch (error) {
          services.log.warn({ err: error, sessionId: session.id }, 'best-of-n: the attempt’s turn failed');
        } finally {
          await commitWork(lane.id, session.id, approach.label);
        }
      })();
      live.set(session.id, { runKey, done });
      void done.finally(() => live.delete(session.id));
      return { sessionId: session.id };
    },

    stop(sessionId) {
      const turn = live.get(sessionId);
      if (turn !== undefined) cancelReply(services, sessionId, turn.runKey);
      return Promise.resolve();
    },

    async finished(sessionId, signal) {
      const turn = live.get(sessionId);
      if (turn === undefined) return;
      await new Promise<void>((resolve, reject) => {
        const abort = (): void => {
          reject(new Error('aborted'));
        };
        signal.addEventListener('abort', abort, { once: true });
        void turn.done.finally(() => {
          signal.removeEventListener('abort', abort);
          resolve();
        });
      });
    },

    spentUsd(sessionId) {
      return withTenant(services.db, scope, async (db) => {
        const row = await sql<{ total: string | null }>`
          select cast(sum(cost_usd) as text) as total from ai_ledger where session_id = ${sessionId}`.execute(db);
        return Number(row.rows[0]?.total ?? 0);
      });
    },
  };
}
