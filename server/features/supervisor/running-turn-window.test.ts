/**
 * A running turn's loop check reads that turn's steps only (found 2026-11-29 on apphost, one session: it held
 * 1,715 turns read in from a Claude Code transcript and earlier turns of its own, the loop window read the session's
 * last 30 steps whatever turn made them, and a turn that made no Edit call at all was called looping on "the same Edit
 * call 5 times", nudged, then stopped). Against the real database, through the real snapshot:
 *
 *  - earlier turns with the same Edit five times, a turn read in from a transcript with it too, and a running turn
 *    with none: no signal (the negative control, the old session-wide window, calls it looping);
 *  - the same five Edits INSIDE the running turn: looping, whether the turn is found by this process's live turns or
 *    by its saved `turn.started`;
 *  - the burn check's spend and progress are the running turn's: an earlier turn's spend is not this turn's burn.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Turn } from '@cuckcode/agent-runtime';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import type { SessionTables } from '../sessions/store.ts';
import { mechanicalSignal } from './checks.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';
import { sessionSnapshot, watchedSessions } from './snapshot.ts';

const MINUTE = 60_000;

describe('the supervisor reads the running turn, not the session’s history', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let seq = 0;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-window-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const project = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Window', source: { kind: 'empty' } },
    });
    expect(project.statusCode, project.body).toBe(200);
    projectId = project.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const db = () => t.built.services.db.$extendTables<SessionTables>();
  const now = () => t.now().getTime();

  async function session(): Promise<string> {
    const made = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      body: { toolHost: 'server', permissionMode: 'acceptEdits' },
    });
    expect(made.statusCode, made.body).toBe(200);
    const id = made.json<{ id: string }>().id;
    await db().updateTable('agent_sessions').set({ status: 'running' }).where('id', '=', id).execute();
    return id;
  }

  async function turn(sessionId: string, status: Turn['status'], startedAt: number, steps: Turn['steps'] = []) {
    const id = randomUUID();
    const saved: Turn = { id, sessionId, status, input: `turn ${id}`, steps, startedAt, endedAt: null, error: null };
    await db()
      .insertInto('agent_turns')
      .values({
        id,
        session_id: sessionId,
        user_id: t.local.userId,
        status,
        turn: JSON.stringify(saved),
        started_at: new Date(startedAt),
        updated_at: new Date(startedAt),
        rewound_at: null,
      })
      .execute();
    return id;
  }

  async function event(sessionId: string, runKey: string, body: unknown, at: number): Promise<void> {
    seq += 1;
    await db()
      .insertInto('agent_turn_events')
      .values({
        run_key: runKey,
        session_id: sessionId,
        seq,
        user_id: t.local.userId,
        event: JSON.stringify(body),
        created_at: new Date(at),
      })
      .execute();
  }

  /** A Claude Code turn's Edit step (its input is only the file: ../sessions/relayed-turn.ts). */
  const edit = (turnId: string) => ({
    type: 'step',
    turnId,
    step: {
      kind: 'tool',
      index: 0,
      call: { id: `peer_${String((seq += 1))}`, name: 'Edit', input: { target: 'src/round.ts' } },
      outcome: { ok: true, value: { target: 'src/round.ts' } },
      decision: 'host',
      durationMs: 0,
    },
  });

  async function signalOf(sessionId: string) {
    const row = (await watchedSessions(t.built.services)).find((candidate) => candidate.id === sessionId);
    if (row === undefined) throw new Error('the session is not watched');
    const snapshot = await sessionSnapshot(t.built.services, row, DEFAULT_THRESHOLDS);
    return { snapshot, signal: mechanicalSignal(snapshot, DEFAULT_THRESHOLDS, now()) };
  }

  /** Earlier turns that made the same Edit six times, and a turn read in from a transcript that made it six times too. */
  async function history(sessionId: string): Promise<void> {
    const earlier = await turn(sessionId, 'done', now() - 20 * MINUTE);
    for (let n = 0; n < 6; n += 1) await event(sessionId, `run-old-${earlier}`, edit(earlier), now() - 15 * MINUTE);
    const imported = Array.from({ length: 6 }, (_, index) => ({
      kind: 'tool' as const,
      index,
      call: { id: `t${String(index)}`, name: 'Edit', input: { target: 'src/round.ts' } },
      outcome: { ok: true as const, value: null },
      decision: 'host' as const,
      durationMs: 0,
    }));
    await turn(sessionId, 'done', now() - 10 * MINUTE, imported);
  }

  it('leaves a running turn with no repeat alone, whatever earlier turns did; its own repeats are a loop', async () => {
    const sessionId = await session();
    await history(sessionId);
    const running = await turn(sessionId, 'running', now() - 2 * MINUTE);
    const runKey = `run-now-${running}`;
    await event(sessionId, runKey, { type: 'turn.started', turnId: running, sessionId }, now() - 2 * MINUTE);
    await event(sessionId, runKey, { type: 'text.delta', turnId: running, text: 'Writing the report.' }, now());
    const quiet = await signalOf(sessionId);
    expect(quiet.snapshot.toolSteps, 'no step of an earlier turn').toEqual([]);
    expect(quiet.signal, 'no signal: the running turn made no Edit').toBeNull();

    for (let n = 0; n < 5; n += 1) await event(sessionId, runKey, edit(running), now());
    const looping = await signalOf(sessionId);
    expect(looping.signal?.kind, 'its own five Edits are a loop').toBe('looping');
    expect(looping.signal?.evidence).toBe('the same Edit call 5 times in the last 5 steps');
  });

  it('finds the running turn by this process’s live turns too', async () => {
    const sessionId = await session();
    await history(sessionId);
    const runKey = `live-${randomUUID()}`;
    liveTurnsOf(t.built.services).open(runKey, sessionId, { userId: t.local.userId, orgId: null });
    try {
      const turnId = randomUUID();
      await event(sessionId, runKey, { type: 'turn.started', turnId, sessionId }, now());
      expect((await signalOf(sessionId)).signal).toBeNull();
      for (let n = 0; n < 5; n += 1) await event(sessionId, runKey, edit(turnId), now());
      expect((await signalOf(sessionId)).signal?.kind).toBe('looping');
    } finally {
      liveTurnsOf(t.built.services).end(runKey);
    }
  });

  it('counts the burn from the running turn’s start: an earlier turn’s spend is not this turn’s', async () => {
    const sessionId = await session();
    const ledgerRow = (usd: number, at: number) => ({
      id: randomUUID(),
      org_id: LOCAL_ORG_ID,
      user_id: t.local.userId,
      project_id: projectId,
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
      context: JSON.stringify({ kind: 'session', projectId, sessionId }),
      context_kind: 'session' as const,
      session_id: sessionId,
      task_id: null,
    });
    // The earlier turn spent $5 ten minutes ago; the running turn began two minutes ago and has not spoken yet.
    await ledgerDb(t.built.services.db)
      .insertInto('ai_ledger')
      .values(ledgerRow(5, now() - 10 * MINUTE))
      .execute();
    const running = await turn(sessionId, 'running', now() - 2 * MINUTE);
    const runKey = `run-burn-${running}`;
    await event(sessionId, runKey, { type: 'turn.started', turnId: running, sessionId }, now() - MINUTE);
    const fresh = await signalOf(sessionId);
    expect(fresh.snapshot.windowSpendUsd, 'only what this turn spent').toBe(0);
    expect(fresh.signal).toBeNull();
    // Control: the same $5 spent inside the running turn, with nothing to show for it, is a burn.
    await ledgerDb(t.built.services.db)
      .insertInto('ai_ledger')
      .values(ledgerRow(5, now() - MINUTE))
      .execute();
    expect((await signalOf(sessionId)).signal?.kind).toBe('budget_burn');
  });
});
