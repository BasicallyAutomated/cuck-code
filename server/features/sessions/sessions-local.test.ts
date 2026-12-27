/**
 * Agent sessions in LOCAL mode (SQLite, LOCAL_MODULES, the one person; L.4): the session endpoints and a turn through
 * the same service as the old hosted build, with a scripted model and a memory tool host (the real vendor, sandbox and
 * relaunches are ./verify-local-agent-loop.test.ts):
 *
 *  - the tables migrate on SQLite and a turn runs to its end, its events and its turn saved;
 *  - a permission prompt (a command in Ask) is filed as an approval (with its in-app notification), and deciding the approval answers
 *    the card (the call goes through, the card reads allowed);
 *  - answering the card on the Code tab instead cancels the approval;
 *  - the in-process engine records the reply while it runs, journals the turn, and forgets the run at its end;
 *  - the orphaned-turn sweep runs on SQLite (a turn nobody runs is ended as interrupted), and never while an update
 *    holds the sessions (D.7).
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost, type MemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  AppNotification,
  ApprovalRequest,
  CodeSession,
  CursorPage,
  Message,
  PermissionRequestPart,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { localEngineOf } from '../engine/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { filePrompt } from './local-approvals.ts';
import { reply } from './service.ts';
import { sessionsDb } from './store.ts';
import { savedCards } from './cards.ts';
import { settleEndedCards } from './settle-cards.ts';
import { ORPHANED_REASON, recoverOrphanedTurns, sweepOrphanedTurns } from './sweep.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

/** One command (`touch a.md`: a prompt in Ask), then "Done." once its result is back. */
const model: ModelPort = {
  async *stream(request) {
    const results = request.messages.flatMap((m) => m.content).filter((part) => part.type === 'tool_result');
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (results.length === 0) {
      yield { type: 'tool_use', id: `c-${String(Date.now())}`, name: 'run_command', input: { command: 'touch a.md' } };
      yield done('tool_use');
    } else {
      yield { type: 'text.delta', text: 'Done.' };
      yield done('end_turn');
    }
  },
};

describe('sessions (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let host: MemoryToolHost;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-sessions-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    host = createMemoryToolHost({ files: {} });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Local', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  const pendingCard = (event: StreamEvent): PermissionRequestPart | null =>
    event.type === 'message.part' && event.part.type === 'permission_request' && event.part.status === 'pending'
      ? event.part
      : null;

  const agentApprovals = async (): Promise<readonly ApprovalRequest[]> =>
    (await call<CursorPage<ApprovalRequest>>('GET', '/v1/approvals?state=all&source=agent&limit=50')).data;

  /** Runs one reply to its end; `onCard` answers its prompt (the card's id, its approval). */
  async function turn(
    sessionId: string,
    runKey: string,
    onCard: (card: PermissionRequestPart) => Promise<void>,
  ): Promise<StreamEvent[]> {
    const principal = await localPrincipal(t.handle.db, new Date());
    const seen: StreamEvent[] = [];
    for await (const event of reply(
      t.built.services,
      principal,
      sessionId,
      runKey,
      'touch a.md',
      new AbortController().signal,
    )) {
      seen.push(event);
      const card = pendingCard(event);
      if (card !== null) await onCard(card);
    }
    return seen;
  }

  const approvalFor = async (card: PermissionRequestPart): Promise<ApprovalRequest> => {
    for (let i = 0; i < 100; i += 1) {
      const found = (await agentApprovals()).find(
        (approval) => (approval.meta as { permissionRequestId?: string }).permissionRequestId === card.id,
      );
      if (found !== undefined) return found;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('no approval was filed for the card');
  };

  it('a prompt is filed as an approval with a notification; deciding the approval answers the card', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const engine = localEngineOf(t.built.services);
    expect(engine).not.toBeNull();
    let recordedWhileRunning = false;
    const events = await turn(session.id, 'run-approve', async (card) => {
      recordedWhileRunning = engine?.runOf(session.id)?.runKey === 'run-approve';
      const approval = await approvalFor(card);
      expect(approval.status).toBe('pending');
      expect(approval.actions.map((action) => action.id)).toEqual(['allow_once', 'allow_session', 'deny']);
      const notes = await call<CursorPage<AppNotification>>('GET', '/v1/notifications?limit=50');
      expect(notes.data.some((note) => note.subject?.id === approval.id)).toBe(true);
      await call('POST', `/v1/approvals/${approval.id}/decision`, {
        actionId: 'allow_once',
        argsHash: approval.argsHash,
      });
    });
    expect(recordedWhileRunning).toBe(true);
    expect(events.some((event) => event.type === 'message.completed')).toBe(true);
    const answered = events.flatMap((event) =>
      event.type === 'message.part' && event.part.type === 'permission_request' ? [event.part] : [],
    );
    expect(answered.at(-1)?.status).toBe('allowed');
    expect(host.fs.text('a.md')).toBe('');
    // The engine forgot the run at its end; the journal holds the turn from its start to its end.
    for (let i = 0; i < 100 && engine?.runOf(session.id) !== null; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(engine?.runOf(session.id)).toBeNull();
    const messages = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${session.id}/messages?limit=50`);
    expect(messages.data.at(-1)?.status).toBe('complete');
  });

  it('the approval and its notification say why the reviewer asked', async () => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const why = 'the command touches a port outside the project';
    const part: PermissionRequestPart = {
      type: 'permission_request',
      id: 'reviewer-reason-card',
      action: 'execute',
      tool: 'cmd.run',
      target: `nc host 22 (reviewer: ${why})`,
      cwd: null,
      sessionRule: '',
      options: ['allow_once', 'allow_session', 'deny'],
      status: 'pending',
      decision: null,
    };
    const filed = await filePrompt(t.built.services, principal, { id: 'reviewer-reason', title: 'Why' }, part);
    try {
      const approval = await approvalFor(part);
      expect(approval.reason).toContain(`Reviewer: ${why}`);
      expect(approval.reason).toContain('asks to run nc host 22.');
      const notes = await call<CursorPage<AppNotification>>('GET', '/v1/notifications?limit=50');
      expect(notes.data.find((note) => note.subject?.id === approval.id)?.body).toContain(`Reviewer: ${why}`);
    } finally {
      filed.abandon();
    }
  });

  it('a card with `reason` says why the reviewer asked, the target staying clean', async () => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const why = 'the command touches a port outside the project';
    const part: PermissionRequestPart = {
      type: 'permission_request',
      id: 'reviewer-reason-card-2',
      action: 'execute',
      tool: 'cmd.run',
      target: 'nc host 22',
      reason: why,
      cwd: null,
      sessionRule: '',
      options: ['allow_once', 'allow_session', 'deny'],
      status: 'pending',
      decision: null,
    };
    const filed = await filePrompt(t.built.services, principal, { id: 'reviewer-reason-2', title: 'Why' }, part);
    try {
      const approval = await approvalFor(part);
      expect(approval.reason).toContain(`Reviewer: ${why}`);
      expect(approval.reason).toContain('asks to run nc host 22.');
      expect(approval.reason).not.toContain('(reviewer');
      const notes = await call<CursorPage<AppNotification>>('GET', '/v1/notifications?limit=50');
      expect(notes.data.find((note) => note.subject?.id === approval.id)?.body).toContain(`Reviewer: ${why}`);
    } finally {
      filed.abandon();
    }
  });

  it('a long command keeps the reviewer’s whole verdict: first in the reason, and uncut in meta', async () => {
    // apphost, 2026-11-25: 13 cards lost their reason behind a long command at the 500-character cap.
    const principal = await localPrincipal(t.handle.db, new Date());
    const why = `the command reaches a host the person does not own ${'and more detail '.repeat(30)}`.trim();
    const part: PermissionRequestPart = {
      type: 'permission_request',
      id: 'reviewer-reason-card-3',
      action: 'execute',
      tool: 'cmd.run',
      target: `node -e "${'x'.repeat(900)}"`,
      reason: why,
      cwd: null,
      sessionRule: '',
      options: ['allow_once', 'allow_session', 'deny'],
      status: 'pending',
      decision: null,
    };
    const filed = await filePrompt(t.built.services, principal, { id: 'reviewer-reason-3', title: 'Why' }, part);
    try {
      const approval = await approvalFor(part);
      expect(approval.reason?.startsWith('Reviewer: the command reaches a host')).toBe(true);
      expect((approval.meta as Record<string, unknown>)['reviewer']).toBe(why);
    } finally {
      filed.abandon();
    }
  });

  it('answering the card on the Code tab cancels the approval', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    let approvalId = '';
    const events = await turn(session.id, 'run-card', async (card) => {
      approvalId = (await approvalFor(card)).id;
      await call('POST', `/v1/code/sessions/${session.id}/permissions/${card.id}`, { decision: 'allow_once' });
    });
    expect(events.some((event) => event.type === 'message.completed')).toBe(true);
    let status = 'pending';
    for (let i = 0; i < 100 && status === 'pending'; i += 1) {
      status = (await call<ApprovalRequest>('GET', `/v1/approvals/${approvalId}`)).status;
      if (status === 'pending') await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(status).toBe('cancelled');
  });

  it('a page opened mid-turn gets the turn in flight: its words, the reply so far and the waiting card (overnight 2026-11-19)', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    let seenWhileWaiting: readonly Message[] = [];
    let answering: string | undefined;
    await turn(session.id, 'run-midturn', async (card) => {
      seenWhileWaiting = (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${session.id}/messages?limit=50`))
        .data;
      answering = (
        await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${projectId}/sessions?limit=50`)
      ).data.find((listed) => listed.id === session.id)?.answeringReplyId;
      await call('POST', `/v1/code/sessions/${session.id}/permissions/${card.id}`, { decision: 'allow_once' });
    });
    expect(answering).toBe('run-midturn');
    expect(seenWhileWaiting.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(seenWhileWaiting[0]?.content).toBe('touch a.md');
    const reply = seenWhileWaiting[1];
    expect(reply).toMatchObject({ id: 'run-midturn', replyId: 'run-midturn', status: 'streaming' });
    expect(reply?.parts?.some((part) => part.type === 'permission_request' && part.status === 'pending')).toBe(true);
    // Once it ends, the saved turn takes its place (no second copy).
    const after = (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${session.id}/messages?limit=50`)).data;
    expect(after.filter((message) => message.role === 'assistant')).toHaveLength(1);
    // The first message named the session.
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).title).toBe('touch a.md');
  });

  it('stopping a turn with a card waiting settles the card as expired, live and in the saved transcript', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    let cardId = '';
    const events = await turn(session.id, 'run-stopped', async (card) => {
      cardId = card.id;
      await call('POST', `/v1/code/sessions/${session.id}/messages/run-stopped/cancel`, undefined, 204);
    });
    const cards = events.flatMap((event) =>
      event.type === 'message.part' && event.part.type === 'permission_request' ? [event.part] : [],
    );
    expect(cards.at(-1)).toMatchObject({ id: cardId, status: 'expired', decision: null });
    expect(cards.at(-1)?.endedReason).toBeTruthy();
    const saved = (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${session.id}/messages?limit=50`)).data;
    const parts = saved.flatMap((message) => message.parts ?? []).filter((part) => part.type === 'permission_request');
    expect(parts.map((part) => part.status)).toEqual(['expired']);
    // The card is gone from the server: answering it is a 404 (what the client turns into "expired").
    await call('POST', `/v1/code/sessions/${session.id}/permissions/${cardId}`, { decision: 'allow_once' }, 404);
  });

  it('the boot repair settles a pending card of a turn that already ended, once, and leaves a running one alone', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const db = sessionsDb(t.handle.db);
    const userId = (await localPrincipal(t.handle.db, new Date())).userId;
    const old = new Date(Date.now() - 60 * 60_000);
    const seed = async (runKey: string, turnId: string, status: string): Promise<void> => {
      const card = {
        type: 'permission_request',
        id: `card-${runKey}`,
        action: 'execute',
        tool: 'cmd.run',
        target: 'x',
        cwd: null,
        sessionRule: '',
        options: ['allow_once', 'deny'],
        status: 'pending',
        decision: null,
      };
      const events = [
        { type: 'turn.started', turnId },
        { type: 'part', turnId: runKey, part: card },
      ];
      for (const [index, event] of events.entries())
        await db
          .insertInto('agent_turn_events')
          .values({
            run_key: runKey,
            session_id: session.id,
            seq: index + 1,
            user_id: userId,
            event: JSON.stringify(event),
            created_at: old,
          })
          .execute();
      await db
        .insertInto('agent_turns')
        .values({
          id: turnId,
          session_id: session.id,
          user_id: userId,
          status: status as 'running',
          turn: JSON.stringify({ id: turnId, sessionId: session.id, status, input: 'x', steps: [] }),
          started_at: old,
          updated_at: new Date(),
        })
        .execute();
    };
    await seed('run-ended', '22222222-2222-4222-8222-222222222222', 'stopped');
    await seed('run-alive', '33333333-3333-4333-8333-333333333333', 'running');
    const lastCard = async (runKey: string): Promise<{ status: string; endedReason?: string }> => {
      const rows = await db
        .selectFrom('agent_turn_events')
        .select('event')
        .where('run_key', '=', runKey)
        .orderBy('seq', 'desc')
        .execute();
      return (JSON.parse(rows[0]?.event ?? '{}') as { part: { status: string; endedReason?: string } }).part;
    };
    expect(await settleEndedCards(t.built.services, () => false)).toBe(1);
    expect(await lastCard('run-ended')).toMatchObject({ status: 'expired' });
    expect((await lastCard('run-ended')).endedReason).toBeTruthy();
    // A running turn's card (negative control) and a second pass (idempotent) change nothing.
    expect((await lastCard('run-alive')).status).toBe('pending');
    expect(await settleEndedCards(t.built.services, () => false)).toBe(0);
    // A turn this process answers is never touched, whatever its row says.
    await db
      .updateTable('agent_turns')
      .set({ status: 'stopped' })
      .where('id', '=', '33333333-3333-4333-8333-333333333333')
      .execute();
    expect(await settleEndedCards(t.built.services, () => true)).toBe(0);
    expect((await lastCard('run-alive')).status).toBe('pending');
    // The saved transcript reads the repaired card back expired.
    const cards = await savedCards(t.built.services, { userId, orgId: null }, session.id);
    expect(cards.get('22222222-2222-4222-8222-222222222222')).toMatchObject([
      { id: 'card-run-ended', status: 'expired' },
    ]);
    expect(cards.get('33333333-3333-4333-8333-333333333333')).toMatchObject([
      { id: 'card-run-alive', status: 'pending' },
    ]);
  });

  it('the orphaned-turn sweep runs on SQLite', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const db = sessionsDb(t.handle.db);
    const old = new Date(Date.now() - 60 * 60_000);
    const turnRow = {
      id: '11111111-1111-4111-8111-111111111111',
      sessionId: session.id,
      status: 'running',
      input: 'x',
      steps: [],
      startedAt: old.getTime(),
      endedAt: null,
      error: null,
    };
    await db
      .insertInto('agent_turns')
      .values({
        id: turnRow.id,
        session_id: session.id,
        user_id: (await localPrincipal(t.handle.db, new Date())).userId,
        status: 'running',
        turn: JSON.stringify(turnRow),
        started_at: old,
        updated_at: old,
      })
      .execute();
    // D.7: while an update holds the sessions the periodic sweep ends nothing (a drained turn is not live here yet).
    expect(
      await sweepOrphanedTurns(
        t.built.services,
        () => false,
        () => true,
      ),
    ).toBe(0);
    const kept = await db.selectFrom('agent_turns').selectAll().where('id', '=', turnRow.id).executeTakeFirstOrThrow();
    expect(kept.status).toBe('running');
    // Negative control: released, the same sweep ends it.
    expect(
      await sweepOrphanedTurns(
        t.built.services,
        () => false,
        () => false,
      ),
    ).toBe(1);
    const row = await db.selectFrom('agent_turns').selectAll().where('id', '=', turnRow.id).executeTakeFirstOrThrow();
    expect(row.status).toBe('interrupted');
    expect(await recoverOrphanedTurns(t.built.services, () => false)).toBe(0);
    expect((row.turn as { error?: string }).error).toBe(ORPHANED_REASON);
  });
});
