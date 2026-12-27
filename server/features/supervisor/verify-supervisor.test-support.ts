/**
 * verify-supervisor's fixtures (A2b.8): a person with an organisation and a project, and one session per kind of
 * trouble, written straight into the sessions, queue and ledger tables the supervisor reads (system scope, as the
 * runtime and the billing would write them). A scripted model stands in for the cheap judgment (no vendor key): it
 * answers `drifting` for the session whose goal says so, `on_track` for everyone else, and records each request.
 */
import { randomUUID } from 'node:crypto';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { Signed, TestServer } from '../../test/harness.ts';
import { ledgerDb } from '../ledger/repo.ts';
import type { SessionTables } from '../sessions/store.ts';
import { workQueueDb } from '../work-queue/repo.ts';

const MINUTE = 60_000;
export const DRIFT_GOAL = 'Fix the rounding bug (drift me)';

export const KINDS = ['healthy', 'stalled', 'looping', 'unanswered', 'burning', 'drifting'] as const;
export type Kind = (typeof KINDS)[number];

export interface Fixture {
  readonly owner: Signed;
  readonly orgId: string;
  readonly projectId: string;
  readonly sessions: Readonly<Record<Kind, string>>;
  /** A turn queued 15 minutes ago that nothing started (the queue-stuck check). */
  readonly stuckRunId: string;
  /** A running run of the stalled session, under a live lease (the restart rung hands it back). */
  readonly stalledRunId: string;
}

/** The scripted judgment model: what it was asked, and its one-line verdicts. */
export function scriptedJudge(): { readonly port: ModelPort; readonly requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  const port: ModelPort = {
    async *stream(request) {
      requests.push(request);
      const text = request.messages
        .flatMap((message) => message.content)
        .map((part) => (part.type === 'text' ? part.text : ''))
        .join('');
      yield {
        type: 'text.delta',
        text: text.includes('drift me')
          ? 'drifting: it keeps renaming variables instead of fixing the bug'
          : 'on_track: fine',
      };
      await Promise.resolve();
      yield {
        type: 'done',
        stopReason: 'end_turn',
        modelId: 'anthropic/claude-haiku-5-5',
        tier: 'fast',
        usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
        hops: [],
      };
    },
  };
  return { port, requests };
}

let counter = 0;

export async function makeFixture(t: TestServer, _label: string): Promise<Fixture> {
  counter += 1;
  // Local mode (L.11) has one person in the hidden organisation; each fixture is its own project there.
  const owner = t.local;
  const call = (method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
    t.request(method, url, { token: owner.accessToken, ...(body === undefined ? {} : { body }) });
  const orgId = LOCAL_ORG_ID;
  const project = await call('POST', '/v1/code/projects', { name: `S${String(counter)}`, source: { kind: 'empty' } });
  expect(project.statusCode, project.body).toBe(200);
  const projectId = project.json<{ id: string }>().id;
  const sessions = {} as Record<Kind, string>;
  for (const kind of KINDS) {
    const made = await call('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'acceptEdits',
    });
    expect(made.statusCode, made.body).toBe(200);
    sessions[kind] = made.json<{ id: string }>().id;
  }
  const services = t.built.services;
  const db = services.db.$extendTables<SessionTables>();
  const now = services.now().getTime();
  for (const kind of KINDS) {
    await db
      .updateTable('agent_sessions')
      .set({ status: kind === 'unanswered' ? 'waiting' : 'running', title: `The ${kind} session` })
      .where('id', '=', sessions[kind])
      .execute();
    await db
      .insertInto('agent_turns')
      .values({
        id: randomUUID(),
        session_id: sessions[kind],
        user_id: owner.userId,
        status: 'running',
        turn: JSON.stringify({ input: kind === 'drifting' ? DRIFT_GOAL : `Do the ${kind} work` }),
        started_at: new Date(now - 60 * MINUTE),
        updated_at: new Date(now),
        rewound_at: null,
      })
      .execute();
  }
  const fixture: Fixture = {
    owner,
    orgId,
    projectId,
    sessions,
    stuckRunId: randomUUID(),
    stalledRunId: randomUUID(),
  };
  // The stalled session last said something 20 minutes ago, and its turn runs as a queued run under a live lease.
  await event(services, fixture, 'stalled', { type: 'text.delta', text: 'thinking about it' }, now - 20 * MINUTE);
  // The looping session: the same edit failing six times in a row, just now.
  for (let n = 0; n < 6; n += 1) await event(services, fixture, 'looping', failingEdit(), now);
  // The unanswered session: a permission prompt asked 20 minutes ago, and quiet since.
  await db
    .insertInto('agent_pending')
    .values({
      id: randomUUID(),
      session_id: sessions.unanswered,
      turn_id: null,
      user_id: owner.userId,
      kind: 'permission',
      part: JSON.stringify({ type: 'permission_request', id: `perm-${String(counter)}` }),
      status: 'pending',
      created_at: new Date(now - 20 * MINUTE),
      decided_at: null,
    })
    .execute();
  // The burning session changed a file two hours ago and since then only thinks, spending $6 in the last 20 minutes.
  await event(services, fixture, 'burning', edit('ok'), now - 120 * MINUTE);
  for (let n = 0; n < 3; n += 1) await spend(services, fixture, 'burning', 2, now - (20 - n * 5) * MINUTE);
  await queueRun(services, fixture, fixture.stalledRunId, sessions.stalled, 'running', now - 30 * MINUTE);
  await queueRun(services, fixture, fixture.stuckRunId, sessions.healthy, 'queued', now - 15 * MINUTE);
  await ledgerDb(services.db)
    .insertInto('ai_ledger')
    .values(ledgerRow(fixture, 'stalled', 0.01, now - 25 * MINUTE))
    .execute();
  await keepAlive(services, fixture);
  return fixture;
}

let seq = 0;
/** An edit of src/round.ts; `line` makes it a different edit (a session at work changes different lines). */
const edit = (outcome: 'ok' | 'fail', line = 0) => ({
  type: 'step',
  step: {
    kind: 'tool',
    index: 0,
    call: { id: `c${String((seq += 1))}`, name: 'fs.edit', input: { path: 'src/round.ts', old: 'x', new: 'y', line } },
    outcome: outcome === 'ok' ? { ok: true, value: null } : { ok: false, reason: 'failed', message: 'no match for x' },
    decision: 'mode',
    durationMs: 3,
  },
});
const failingEdit = () => edit('fail');

/** One saved turn event of a session, at `at`. */
export async function event(services: AppServices, f: Fixture, kind: Kind, body: unknown, at: number): Promise<void> {
  seq += 1;
  await services.db
    .$extendTables<SessionTables>()
    .insertInto('agent_turn_events')
    .values({
      run_key: `run-${kind}-${f.sessions[kind]}`,
      session_id: f.sessions[kind],
      seq,
      user_id: f.owner.userId,
      event: JSON.stringify(body),
      created_at: new Date(at),
    })
    .execute();
}

/** The healthy and the drifting sessions are working: a message and a passing edit, just now. */
export async function keepAlive(services: AppServices, f: Fixture): Promise<void> {
  const now = services.now().getTime();
  for (const kind of ['healthy', 'drifting'] as const) {
    await event(services, f, kind, { type: 'text.delta', text: 'Renaming the helper.' }, now);
    await event(services, f, kind, edit('ok', (seq += 1)), now);
  }
}

function ledgerRow(f: Fixture, kind: Kind, usd: number, at: number) {
  return {
    id: randomUUID(),
    org_id: f.orgId,
    user_id: f.owner.userId,
    project_id: f.projectId,
    account_id: null,
    account_label: null,
    model_id: 'anthropic/claude-sonnet-5-5',
    role: 'coder',
    tier: 'standard' as const,
    feature: 'coding',
    outcome: 'ok' as const,
    cost_usd: String(usd),
    cost_gap: null,
    pool_level: null,
    pool_owner_id: null,
    pool_position: null,
    hops: '[]',
    created_at: new Date(at),
    context: JSON.stringify({ kind: 'session', projectId: f.projectId, sessionId: f.sessions[kind] }),
    context_kind: 'session' as const,
    session_id: f.sessions[kind],
    task_id: null,
  };
}

async function spend(services: AppServices, f: Fixture, kind: Kind, usd: number, at: number): Promise<void> {
  await ledgerDb(services.db)
    .insertInto('ai_ledger')
    .values(ledgerRow(f, kind, usd, at))
    .execute();
}

async function queueRun(
  services: AppServices,
  f: Fixture,
  id: string,
  sessionId: string,
  state: 'running' | 'queued',
  at: number,
): Promise<void> {
  const running = state === 'running';
  await workQueueDb(services.db)
    .insertInto('work_runs')
    .values({
      id,
      user_id: f.owner.userId,
      org_id: f.orgId,
      project_id: f.projectId,
      work: JSON.stringify({ kind: 'turn', sessionId, input: 'Do the work' }),
      state,
      ledger: JSON.stringify({ kind: 'session', projectId: f.projectId, sessionId }),
      budget: JSON.stringify({ maxCostUsd: null, maxWallMs: null }),
      parked: null,
      named_account_id: null,
      checkpoint: running ? 'turn:started' : null,
      result: null,
      follow_up: null,
      priority: 0,
      attempts: running ? 1 : 0,
      error: null,
      dedupe_key: null,
      holder: running ? 'verify-holder' : null,
      lease_expires_at: running ? new Date(at + 24 * 60 * MINUTE) : null,
      enqueued_at: new Date(at),
      updated_at: new Date(at),
    })
    .execute();
}
