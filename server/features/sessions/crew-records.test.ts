/**
 * A session's workers are visible after the reply that started them (backlog killed-background-work,
 * no-resume-checkpoint): with no crew of the session in memory (after a restart), the crew bar reads them back from
 * their records (./crew-records.ts) with their task's title, role, model and how their round ended. And a reply that
 * ends with workers still running says so as it ends (`endingNote`). Before: the list was empty, and nothing was said.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentSession, SubagentSpec } from '@cuckcode/agent-runtime';
import type { Crew, CrewMember, CrewState } from '@cuckcode/agent-runtime/subagents';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { newMember } from '../../../packages/agent-runtime/src/subagents/member.ts';
import type { AppServices } from '../../core/module.ts';
import { localPrincipal } from '../auth/local.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { crewsOf, SessionCrews } from './crew.ts';
import { ownerOf } from './service.ts';
import { pgSessionStore } from './store.ts';

const TOKEN = randomBytes(24).toString('hex');

const spec = (title: string, extra: Partial<SubagentSpec> = {}): SubagentSpec => ({
  role: 'coder',
  title,
  task: `do ${title}`,
  mode: 'ask',
  budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
  lane: null,
  tier: null,
  ...extra,
});

describe('a session’s workers from their records', () => {
  let t: TestServer;
  let folder: string;
  let projectId: string;

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'crew-records-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: folder }, LOCAL_MODULES);
    const response = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Records', source: { kind: 'empty' } },
    });
    expect(response.statusCode, response.body).toBe(200);
    projectId = response.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(folder, { recursive: true, force: true });
  });

  it('lists each worker, nested ones included, with its model and how its round ended', async () => {
    const services = t.built.services;
    const principal = await localPrincipal(t.handle.db, t.now());
    const owner = ownerOf(principal);
    const store = pgSessionStore({ services, owner, newId: randomUUID });
    const started = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      token: TOKEN,
      body: { toolHost: 'server', permissionMode: 'ask', title: 'root' },
    });
    expect(started.statusCode, started.body).toBe(200);
    const rootId = started.json<CodeSession>().id;
    const worker = (parentId: string, title: string, extra: Partial<SubagentSpec> = {}) =>
      store.createSession({ projectId, profile: 'code', mode: 'ask', title, parentId, subagent: spec(title, extra) });
    const done = await worker(rootId, 'fix the date test', {
      worker: {
        modelId: 'qwen/qwen-3.8',
        displayName: 'Qwen 3.8',
        tier: 'cheap',
        asked: 'qwen',
        reason: null,
      } as unknown as NonNullable<SubagentSpec['worker']>,
    });
    const cut = await worker(rootId, 'write the docs');
    const nested = await worker(cut.id, 'check a link');
    const at = t.now().getTime();
    await store.saveTurn({
      id: randomUUID(),
      sessionId: done.id,
      status: 'done',
      input: 'do it',
      steps: [],
      startedAt: at,
      endedAt: at + 1000,
      error: null,
    });
    await store.saveTurn({
      id: randomUUID(),
      sessionId: cut.id,
      status: 'interrupted',
      input: 'do it',
      steps: [],
      startedAt: at,
      endedAt: at + 2000,
      error: 'restarted',
    });

    const listed = await crewsOf(services).list(owner, rootId);
    expect(
      listed.data.map((node) => ({
        id: node.subagentId,
        parentId: node.parentId,
        title: node.title,
        status: node.status,
        modelId: node.modelId,
      })),
    ).toEqual([
      { id: done.id, parentId: null, title: 'fix the date test', status: 'done', modelId: 'qwen/qwen-3.8' },
      { id: cut.id, parentId: null, title: 'write the docs', status: 'stopped', modelId: null },
      { id: nested.id, parentId: cut.id, title: 'check a link', status: 'stopped', modelId: null },
    ]);

    // Someone else's session lists nothing of these.
    const other = await crewsOf(services).list({ userId: randomUUID(), orgId: null }, rootId);
    expect(other.data).toEqual([]);
  });
});

describe('a reply ending with workers still running', () => {
  const session = (id: string): AgentSession => ({ id, mode: 'auto' }) as unknown as AgentSession;
  const member = (id: string, title: string, ended: boolean, parentId: string | null = null): CrewMember => ({
    ...newMember(session(id), spec(title), { rootSessionId: 'root', parentId, depth: 1 }, 0),
    endedAt: ended ? 1 : null,
    modelId: 'm-1',
    ownCostUsd: 0,
    costUsd: 0,
    unpricedCalls: 0,
    queuePosition: null,
    tokens: { input: 0, output: 0 },
  });
  const crewOf = (members: readonly CrewMember[]): Crew => {
    const state = { rootSessionId: 'root', members } as unknown as CrewState;
    return { snapshot: () => state, subscribe: () => () => undefined } as unknown as Crew;
  };

  it('names the top-level workers still running, and says nothing when none runs', () => {
    const crews = new SessionCrews({} as AppServices);
    crews.attach(
      session('root'),
      { userId: 'u', orgId: null },
      crewOf([member('a', 'build the page', false), member('b', 'review it', true), member('c', 'nested', false, 'a')]),
    );
    expect(crews.endingNote('root')).toContain('“build the page” (coder, m-1)');
    expect(crews.endingNote('root')).not.toContain('review it');
    expect(crews.endingNote('root')).not.toContain('nested');

    const idle = new SessionCrews({} as AppServices);
    idle.attach(session('root'), { userId: 'u', orgId: null }, crewOf([member('b', 'review it', true)]));
    expect(idle.endingNote('root')).toBeNull();
  });
});
