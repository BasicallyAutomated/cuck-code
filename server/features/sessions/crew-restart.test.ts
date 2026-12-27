/**
 * Workers a restart cut off (backlog killed-background-work, no-resume-checkpoint): at the next start every worker
 * round still recorded as running is ended as interrupted, saying why, and the session at the top of its tree is told
 * at its next turn which workers stopped. A worker a crew of this process still runs is left alone. Before: a worker's
 * round stayed `running` (or, for a Claude Code worker, was never recorded), and its parent was never told.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentSession, SubagentSpec, Turn } from '@cuckcode/agent-runtime';
import type { Crew } from '@cuckcode/agent-runtime/subagents';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { crewsOf } from './crew.ts';
import { interruptWorkersAtStart, WORKER_RESTART_REASON } from './crew-restart.ts';
import { ownerOf } from './service.ts';
import { pgSessionStore, sessionsDb } from './store.ts';
import { turnNotesFor } from './turn-notes.ts';

const TOKEN = randomBytes(24).toString('hex');

const spec = (title: string): SubagentSpec => ({
  role: 'coder',
  title,
  task: title,
  mode: 'ask',
  budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
  lane: null,
  tier: null,
});

describe('workers a restart cut off', () => {
  let t: TestServer;
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'crew-restart-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: folder }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(folder, { recursive: true, force: true });
  });

  it('are ended as interrupted, and their session is told at its next turn', async () => {
    const project = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Restart', source: { kind: 'empty' } },
    });
    const projectId = project.json<{ id: string }>().id;
    const started = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      token: TOKEN,
      body: { toolHost: 'server', permissionMode: 'ask', title: 'root' },
    });
    const rootId = started.json<CodeSession>().id;
    const services = t.built.services;
    const principal = await localPrincipal(t.handle.db, t.now());
    const owner = ownerOf(principal);
    const store = pgSessionStore({ services, owner, newId: randomUUID });
    const worker = (parentId: string, title: string) =>
      store.createSession({ projectId, profile: 'code', mode: 'ask', title, parentId, subagent: spec(title) });
    const running = (sessionId: string): Turn => ({
      id: randomUUID(),
      sessionId,
      status: 'running',
      input: 'go',
      steps: [],
      startedAt: t.now().getTime(),
      endedAt: null,
      error: null,
    });
    const top = await worker(rootId, 'build the page');
    const nested = await worker(top.id, 'check a link');
    const live = await worker(rootId, 'still running here');
    for (const id of [top.id, nested.id, live.id]) await store.saveTurn(running(id));
    // One worker a crew of this process still runs.
    crewsOf(services).attach({ id: rootId } as AgentSession, owner, {
      has: (id: string) => id === rootId || id === live.id,
      snapshot: () => ({ rootSessionId: rootId, members: [] }),
      subscribe: () => () => undefined,
    } as unknown as Crew);

    expect(await interruptWorkersAtStart(services)).toBe(2);
    const statuses = await sessionsDb(services.db)
      .selectFrom('agent_turns')
      .select(['session_id', 'status', 'turn'])
      .where('session_id', 'in', [top.id, nested.id, live.id])
      .execute();
    const statusOf = (id: string) => statuses.find((row) => row.session_id === id)?.status;
    expect([statusOf(top.id), statusOf(nested.id), statusOf(live.id)]).toEqual([
      'interrupted',
      'interrupted',
      'running',
    ]);
    const saved = statuses.find((row) => row.session_id === top.id)?.turn;
    const turn = (typeof saved === 'string' ? JSON.parse(saved) : saved) as Turn;
    expect(turn.error).toBe(WORKER_RESTART_REASON);

    // The session at the top of the tree hears it once, before the person's words.
    const notes = await turnNotesFor(services, rootId, 'hello');
    expect(notes.content).toContain('“build the page”');
    expect(notes.content).toContain('“check a link”');
    expect(notes.content).not.toContain('still running here');
    expect(notes.content.endsWith('hello')).toBe(true);
    await notes.delivered();
    expect((await turnNotesFor(services, rootId, 'hello')).content).toBe('hello');
  });
});
