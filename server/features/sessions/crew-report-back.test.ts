/**
 * A worker that finishes after its parent's reply ended reports back (backlog killed-background-work,
 * background-work-lost-on-turn-end): its outcome goes to the session as a queued turn (the work queue's turn, started
 * once the session is idle), unless a later reply already waited for it; workers ending close together report in one
 * turn; what ended while the reply still ran is not reported (the reply had it to wait for). Before: nothing reported
 * back (the reply's end stopped them).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentSession, SubagentSpec } from '@cuckcode/agent-runtime';
import type { Crew, CrewMember, CrewState } from '@cuckcode/agent-runtime/subagents';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { newMember } from '../../../packages/agent-runtime/src/subagents/member.ts';
import type { AppServices } from '../../core/module.ts';
import { localPrincipal } from '../auth/local.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { workQueueDb } from '../work-queue/repo.ts';
import { REPORT_MS, SessionCrews } from './crew.ts';
import { BACKGROUND_REPORT, queueReportBack, reportInput, type WorkerReport } from './crew-report-back.ts';
import { ownerOf } from './service.ts';

const session = (id: string): AgentSession => ({ id, mode: 'auto' }) as unknown as AgentSession;
const spec = (title: string): SubagentSpec => ({
  role: 'coder',
  title,
  task: title,
  mode: 'auto',
  budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
  lane: null,
  tier: null,
});

function fakeCrew(ids: readonly string[]) {
  const members = new Map<string, CrewMember>(
    ids.map((id) => [
      id,
      {
        ...newMember(session(id), spec(`task ${id}`), { rootSessionId: 'root', parentId: null, depth: 1 }, 0),
        ownCostUsd: 0,
        costUsd: 0,
        unpricedCalls: 0,
        queuePosition: null,
        tokens: { input: 0, output: 0 },
      },
    ]),
  );
  const collected = new Set<string>();
  let listener: ((state: CrewState) => void) | null = null;
  const state = (): CrewState =>
    ({ rootSessionId: 'root', members: [...members.values()], limit: 6, workerSpend: null }) as unknown as CrewState;
  const end = (id: string, summary: string, waited = false): void => {
    const member = members.get(id);
    if (member === undefined) return;
    members.set(id, { ...member, status: 'done', endedAt: 1, summary, modelId: 'm-1' });
    if (waited) collected.add(id);
    listener?.(state());
  };
  const crew = {
    has: (id: string) => id === 'root' || members.has(id),
    snapshot: state,
    subscribe(next: (state: CrewState) => void) {
      listener = next;
      next(state());
      return () => {
        listener = null;
      };
    },
    stop: () => undefined,
    dispose: () => undefined,
    collected: (id: string) => collected.has(id),
  } as unknown as Crew;
  return { crew, end };
}

const services = {
  hooks: { publishRealtime: () => Promise.resolve() },
  log: { warn: () => undefined },
} as unknown as AppServices;
const owner = { userId: 'u', orgId: null };

describe('a worker ending after its reply', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports back once, in one turn for the workers ending together, and not what a reply waited for', async () => {
    vi.useFakeTimers();
    const reported: (readonly WorkerReport[])[] = [];
    const crews = new SessionCrews(services, (_owner, rootId, reports) => {
      expect(rootId).toBe('root');
      reported.push(reports);
      return Promise.resolve();
    });
    const { crew, end } = fakeCrew(['w0', 'w1', 'w2', 'w3']);
    crews.attach(session('root'), owner, crew);
    // Ended while the reply ran: the reply had it to wait for.
    end('w0', 'early');
    void crews.detach('root');
    end('w1', 'the page is built');
    end('w2', 'the docs are written');
    // A later reply waited for this one: it has its result already.
    end('w3', 'reviewed', true);
    await vi.advanceTimersByTimeAsync(REPORT_MS + 10);
    expect(reported.map((reports) => reports.map((worker) => [worker.id, worker.summary]))).toEqual([
      [
        ['w1', 'the page is built'],
        ['w2', 'the docs are written'],
      ],
    ]);
    const words = reportInput(reported[0] ?? []);
    expect(words.startsWith(BACKGROUND_REPORT)).toBe(true);
    expect(words).toContain('Worker “task w1” (coder, w1, round 1 on m-1) ended: done.');
    expect(words).toContain('the docs are written');
  });
});

describe('the person’s Stop', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // 2026-12-13: on this app's agent a stopped reply's
  // workers ran on and each one's report started the chat again. Negative control: before, w1 below reported back.
  it('stops the stopped reply’s running workers, and none of them reports back', async () => {
    vi.useFakeTimers();
    const reported: (readonly WorkerReport[])[] = [];
    const crews = new SessionCrews(services, (_owner, _rootId, reports) => {
      reported.push(reports);
      return Promise.resolve();
    });
    const { crew, end } = fakeCrew(['w1', 'w2']);
    const stopped: string[] = [];
    (crew as unknown as { stop: (id: string) => void }).stop = (id: string) => {
      stopped.push(id);
    };
    crews.attach(session('root'), owner, crew);
    expect(crews.stopForPerson('root')).toBe(2);
    expect(stopped).toEqual(['w1', 'w2']);
    void crews.detach('root');
    // They end (stopped) after the reply: no report, so the chat does not start again.
    end('w1', 'stopped partway');
    end('w2', 'stopped partway');
    await vi.advanceTimersByTimeAsync(REPORT_MS + 10);
    expect(reported).toEqual([]);
  });

  it('leaves a reply that ended on its own as it was: its worker still reports back', async () => {
    vi.useFakeTimers();
    const reported: (readonly WorkerReport[])[] = [];
    const crews = new SessionCrews(services, (_owner, _rootId, reports) => {
      reported.push(reports);
      return Promise.resolve();
    });
    const { crew, end } = fakeCrew(['w1']);
    crews.attach(session('root'), owner, crew);
    void crews.detach('root');
    end('w1', 'done in the background');
    await vi.advanceTimersByTimeAsync(REPORT_MS + 10);
    expect(reported).toHaveLength(1);
  });
});

describe('the report-back turn', () => {
  const TOKEN = randomBytes(24).toString('hex');
  let t: TestServer;
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'crew-report-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: folder }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(folder, { recursive: true, force: true });
  });

  it('is queued on the session as a work-queue turn, once per worker round', async () => {
    const project = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Report', source: { kind: 'empty' } },
    });
    const projectId = project.json<{ id: string }>().id;
    const started = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      token: TOKEN,
      body: { toolHost: 'server', permissionMode: 'ask', title: 'root' },
    });
    const rootId = started.json<CodeSession>().id;
    const principal = await localPrincipal(t.handle.db, t.now());
    const worker: WorkerReport = {
      id: randomUUID(),
      title: 'build the page',
      role: 'coder',
      status: 'done',
      stopCause: null,
      modelId: 'm-1',
      summary: 'built',
      error: null,
      rounds: 1,
    };
    const services = t.built.services;
    expect(await queueReportBack(services, ownerOf(principal), rootId, [worker])).toBe(true);
    expect(await queueReportBack(services, ownerOf(principal), rootId, [worker])).toBe(true);
    const rows = await workQueueDb(services.db)
      .selectFrom('work_runs')
      .select(['work', 'dedupe_key'])
      .where('dedupe_key', 'like', 'background:%')
      .execute();
    expect(rows).toHaveLength(1);
    const work = (typeof rows[0]?.work === 'string' ? JSON.parse(rows[0].work) : rows[0]?.work) as {
      kind: string;
      sessionId: string;
      input: string;
    };
    expect({ kind: work.kind, sessionId: work.sessionId }).toEqual({ kind: 'turn', sessionId: rootId });
    expect(work.input).toContain('build the page');
  });
});
