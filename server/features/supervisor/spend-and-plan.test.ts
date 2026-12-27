/**
 * The supervisor and money (2026-12-20, the "Security Cam Upgrade" chat: a Plan-mode feasibility question read
 * code for 12 minutes, the burn check saw, nudged twice,
 * then RESTARTED it: the reply was stopped and a turn was queued, which read as the person's message sent again).
 *
 *   P1  in Plan mode, reading and searching are progress (writing files is off there): no burn; the same spend and
 *       reads outside Plan mode still burn (the control)
 *   P2  a burn alone never stops a reply: after its nudge it goes to the person (reassign), never restart, a stronger
 *       model or a pause; every other signal keeps its rung
 *   P3  a restart's turn opens as the supervisor's status check with its reason, the person's goal under it
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupervisorActionKind, SupervisorSignal, Turn } from '@cuckcode/agent-runtime';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { goalUnder, isSupervisorInput, SUPERVISOR_CHECK } from '../sessions/system-notes.ts';
import type { SessionTables } from '../sessions/store.ts';
import { mechanicalSignal } from './checks.ts';
import { restartMessage } from './effects.ts';
import { rungForSignal } from './ladder.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';
import { sessionSnapshot, watchedSessions } from './snapshot.ts';

const MINUTE = 60_000;

describe('P1: the burn check in Plan mode', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let seq = 0;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-plan-burn-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const project = await t.request('POST', '/v1/code/projects', { body: { name: 'Burn', source: { kind: 'empty' } } });
    expect(project.statusCode, project.body).toBe(200);
    projectId = project.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const db = () => t.built.services.db.$extendTables<SessionTables>();
  const now = () => t.now().getTime();

  /** A running session in `mode` whose running turn read code for minutes and spent $5, with no edit, test or text. */
  async function researching(mode: 'plan' | 'acceptEdits'): Promise<string> {
    const made = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      body: { toolHost: 'server', permissionMode: 'acceptEdits' },
    });
    expect(made.statusCode, made.body).toBe(200);
    const sessionId = made.json<{ id: string }>().id;
    await db().updateTable('agent_sessions').set({ status: 'running', mode }).where('id', '=', sessionId).execute();
    const turnId = randomUUID();
    const startedAt = now() - 12 * MINUTE;
    const saved: Turn = {
      id: turnId,
      sessionId,
      status: 'running',
      input: 'How feasible is it?',
      steps: [],
      startedAt,
      endedAt: null,
      error: null,
    };
    await db()
      .insertInto('agent_turns')
      .values({
        id: turnId,
        session_id: sessionId,
        user_id: t.local.userId,
        status: 'running',
        turn: JSON.stringify(saved),
        started_at: new Date(startedAt),
        updated_at: new Date(startedAt),
        rewound_at: null,
      })
      .execute();
    const runKey = `run-plan-burn-${turnId}`;
    const event = async (body: unknown, at: number) => {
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
    };
    await event({ type: 'turn.started', turnId, sessionId }, startedAt);
    const reads = ['read_file', 'grep', 'glob', 'read_file'];
    for (const [index, name] of reads.entries())
      await event(
        {
          type: 'step',
          turnId,
          step: {
            kind: 'tool',
            index,
            call: { id: `c${String((seq += 1))}`, name, input: { path: `src/cams/${String(index)}.ts` } },
            outcome: { ok: true, value: 'text' },
            decision: 'auto',
            durationMs: 5,
          },
        },
        now() - (10 - index * 2) * MINUTE,
      );
    await ledgerDb(t.built.services.db)
      .insertInto('ai_ledger')
      .values({
        id: randomUUID(),
        org_id: LOCAL_ORG_ID,
        user_id: t.local.userId,
        project_id: projectId,
        account_id: null,
        account_label: null,
        model_id: 'anthropic/claude-sonnet-5-5',
        role: 'coder',
        tier: 'standard',
        feature: 'coding',
        outcome: 'ok',
        cost_usd: '5',
        cost_gap: null,
        pool_level: null,
        pool_owner_id: null,
        pool_position: null,
        hops: '[]',
        created_at: new Date(now() - MINUTE),
        context: JSON.stringify({ kind: 'session', projectId, sessionId }),
        context_kind: 'session',
        session_id: sessionId,
        task_id: null,
      })
      .execute();
    return sessionId;
  }

  async function signalOf(sessionId: string): Promise<SupervisorSignal | null> {
    const row = (await watchedSessions(t.built.services)).find((candidate) => candidate.id === sessionId);
    if (row === undefined) throw new Error('the session is not watched');
    const snapshot = await sessionSnapshot(t.built.services, row, DEFAULT_THRESHOLDS);
    expect(snapshot.windowSpendUsd, 'the turn spent $5').toBe(5);
    return mechanicalSignal(snapshot, DEFAULT_THRESHOLDS, now());
  }

  it('a Plan-mode reply that reads and searches is not burning money for nothing', async () => {
    expect(await signalOf(await researching('plan'))).toBeNull();
  });

  it('control: the same spend and reads outside Plan mode still burn', async () => {
    expect((await signalOf(await researching('acceptEdits')))?.kind).toBe('budget_burn');
  });
});

describe('P2: a burn alone never stops a reply', () => {
  const STOPPING: readonly SupervisorActionKind[] = ['restart_from_checkpoint', 'stronger_model', 'pause'];

  it('after its nudge a burn goes to the person, never a restart, a stronger model or a pause', () => {
    expect(rungForSignal('nudge', 'budget_burn')).toBe('nudge');
    for (const rung of STOPPING) expect(rungForSignal(rung, 'budget_burn'), rung).toBe('reassign');
    expect(rungForSignal('reassign', 'budget_burn')).toBe('reassign');
  });

  it('every other signal keeps its rung', () => {
    for (const kind of ['looping', 'stalled', 'drifting', 'unanswered_prompt', 'queue_stuck'] as const)
      for (const rung of [...STOPPING, 'nudge', 'reassign'] as const)
        expect(rungForSignal(rung, kind), `${kind} ${rung}`).toBe(rung);
  });
});

describe('P3: a restart says why, as the supervisor', () => {
  const goal = 'same on verticals. Transcripts, security cameras, snapshots, everything can reach AI';
  const evidence = 'the same browser_act call 6 times in the last 30 steps';

  it('opens with the status check and its reason; the person’s goal is under it, never first', () => {
    const message = restartMessage(goal, evidence, 'acceptEdits');
    expect(message.startsWith(`${SUPERVISOR_CHECK}${evidence}.`)).toBe(true);
    expect(message).toContain('It stopped this reply and started it again.');
    expect(message).toContain('Continue from where you stopped.');
    expect(message.startsWith(goal)).toBe(false);
    expect(isSupervisorInput(message)).toBe(true);
    expect(goalUnder(message)).toBe(goal);
    // A restart of a restart still names the person's goal, not the supervisor's last note.
    expect(goalUnder(restartMessage(message, evidence, 'acceptEdits'))).toBe(goal);
  });

  it('in Plan mode it names the way out (submit_plan), not code', () => {
    const message = restartMessage(goal, evidence, 'plan');
    expect(message).toContain('submit_plan');
    expect(goalUnder(message)).toBe(goal);
  });
});
