/**
 * The diff reviewer's findings in local mode (A5.48; SQLite, a real server): the review lane's reviewer
 * (../quality/lanes/review.ts) keeps every review and each finding's fate in this module's tables; the person lists
 * them, confirms or dismisses the ones the reviewer stood behind (a refuted one cannot be decided), and the precision
 * those decisions give is what the next review's threshold reads: under the floor, a medium finding is no longer
 * sent back. The model is a stand-in that answers the reviewer's and the refuter's JSON; no real model is called.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession, type ModelPort, type ToolHostPort } from '@cuckcode/agent-runtime';
import { PRECISION_WINDOW, REFUTE_SYSTEM, REVIEW_SYSTEM } from '@cuckcode/agent-runtime/review';
import type { ReviewPort } from '@cuckcode/agent-runtime/quality';
import { countingIds, fakePorts, manualClock, memorySessionStore } from '@cuckcode/agent-runtime/testing';
import type { CodeReviewFindings } from '../../../src/api/contract/index.ts';
import { diffHunks } from '../../../packages/tool-host/src/lib/diff.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { reviewQuality } from '../quality/lanes/review.ts';
import { reviewSinkFor } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const BEFORE = 'export const add = (a: number, b: number) => a + b;\n';
const AFTER = 'export const add = (a: number, b: number) => a - b;\n';

const ok = (output: unknown) => ({ ok: true, output }) as never;
const host: ToolHostPort = {
  hello: () => Promise.resolve({}) as never,
  call: ({ tool, input }) => {
    const file = (input as { path?: string }).path ?? '';
    if (tool === 'git.diff' && file === 'src/add.ts')
      return Promise.resolve(
        ok({
          files: [{ path: file, status: 'modified', binary: false, hunks: diffHunks(BEFORE, AFTER, 3) }],
          truncated: false,
        }),
      );
    return Promise.resolve({ ok: false, error: { code: 'unsupported', message: tool } } as never);
  },
  setMode: () => Promise.resolve(),
  onPermissionRequest: () => () => undefined,
};

/** The reviewer finds a high bug and a medium false one; the refuter keeps the high one only. */
const model: ModelPort = {
  async *stream(request) {
    await Promise.resolve();
    const text =
      request.system === REVIEW_SYSTEM
        ? JSON.stringify({
            findings: [
              { path: 'src/add.ts', line: 1, severity: 'high', failure: 'add(2, 3) -> -1: it subtracts' },
              { path: 'src/add.ts', line: 1, severity: 'medium', failure: 'arrow functions are slower here' },
            ],
          })
        : request.system === REFUTE_SYSTEM
          ? JSON.stringify({
              holds: request.messages.some((m) => JSON.stringify(m).includes('[high]')),
              reason: 'read',
            })
          : '';
    yield { type: 'text.delta', text };
    yield {
      type: 'done',
      stopReason: 'end_turn',
      modelId: 'reviewer-model',
      tier: 'strong',
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
  },
};

describe('the diff reviewer’s findings (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let sessionId: string;
  let reviewer: ReviewPort;
  let principal: Awaited<ReturnType<typeof localPrincipal>>;

  const request = async (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await request(method, url, body);
    if (response.statusCode !== 200) throw new Error(`${method} ${url}: ${String(response.statusCode)}`);
    return response.json<T>();
  };
  const list = () => call<CodeReviewFindings>('GET', `/v1/code/projects/${projectId}/review-findings`);
  const decide = (findingId: string, decision: 'confirmed' | 'dismissed') =>
    request('PATCH', `/v1/code/projects/${projectId}/review-findings/${findingId}`, { decision });

  /** One review of the change, as a turn's end asks it (`task` keys the turn). */
  let reviews = 0;
  const review = async (task: string, lastText?: string) => {
    reviews += 1;
    const clock = manualClock(Date.UTC(2026, 10, 23) + reviews * 60_000);
    const newId = countingIds('v');
    const ports = fakePorts({ model, sessions: memorySessionStore(newId, clock), clock, newId, toolHost: host });
    const session: AgentSession = {
      id: sessionId,
      projectId,
      profile: 'code',
      mode: 'ask',
      parentId: null,
      subagent: null,
      title: 't',
      status: 'idle',
      ledger: ledgerFor(sessionId, projectId, null, null),
      createdAt: 0,
      updatedAt: 0,
    };
    return reviewer.review({
      ports,
      session,
      task,
      changedPaths: ['src/add.ts'],
      ...(lastText === undefined ? {} : { lastText }),
      harness: undefined,
      verifier: null,
      assertionFlagsOf: () => [],
      signal: new AbortController().signal,
    });
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-code-review-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'R', source: { kind: 'empty' } })).id;
    sessionId = (
      await call<{ id: string }>('POST', `/v1/code/projects/${projectId}/sessions`, {
        toolHost: 'server',
        permissionMode: 'ask',
      })
    ).id;
    principal = await localPrincipal(t.built.services.db, new Date());
    const wired = reviewQuality(t.built.services, principal).reviewer;
    if (wired === undefined) throw new Error('the review lane wired no reviewer');
    reviewer = wired;
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('keeps each review with every finding’s fate; only the real one went back', async () => {
    expect((await list()).findings).toEqual([]);
    const returned = await review('task 0');
    expect(returned.map((finding) => finding.severity)).toEqual(['high']);
    const view = await list();
    expect(view.findings.map((finding) => `${finding.fate}:${finding.severity}`).sort()).toEqual([
      'refuted:medium',
      'returned:high',
    ]);
    expect(view.findings.every((finding) => finding.modelId === 'reviewer-model')).toBe(true);
    expect(view.precision).toMatchObject({ confirmed: 0, dismissed: 0, precision: null, threshold: 'low' });
    expect(view.canDecide).toBe(true);
  });

  it('a refuted finding cannot be decided; an unknown one is not found', async () => {
    const refuted = (await list()).findings.find((finding) => finding.fate === 'refuted');
    expect((await decide(refuted?.id ?? '', 'dismissed')).statusCode).toBe(400);
    expect((await decide('00000000-0000-4000-8000-000000000000', 'dismissed')).statusCode).toBe(404);
  });

  it('dismissals lower the precision, and under the floor the next review sends back high findings only', async () => {
    for (let at = 1; at <= 5; at += 1) await review(`task ${String(at)}`);
    const returned = (await list()).findings.filter((finding) => finding.fate === 'returned');
    expect(returned).toHaveLength(6);
    const [kept, ...rest] = returned;
    const first = await decide(kept?.id ?? '', 'confirmed');
    expect(first.statusCode).toBe(200);
    expect(first.json<CodeReviewFindings>().findings.find((finding) => finding.id === kept?.id)?.decision).toBe(
      'confirmed',
    );
    let last: CodeReviewFindings | null = null;
    for (const finding of rest) last = (await decide(finding.id, 'dismissed')).json<CodeReviewFindings>();
    expect(last?.precision).toMatchObject({ confirmed: 1, dismissed: 5, threshold: 'high' });
    expect(last?.precision.precision).toBeCloseTo(1 / 6);
    // The next review reads that precision: the medium finding is under the threshold, never refuted or returned.
    expect(await review('task 6')).toHaveLength(1);
    const view = await list();
    const newest = view.findings.filter((finding) => finding.createdAt === view.findings[0]?.createdAt);
    expect(newest.map((finding) => `${finding.fate}:${finding.severity}`).sort()).toEqual([
      'below-threshold:medium',
      'returned:high',
    ]);
  });

  it('a returned finding and its repeat count once; the coder’s note and the latest run reach the person', async () => {
    const before = (await list()).precision;
    expect(await review('task 7')).toHaveLength(1);
    expect(await review('task 7', 'Out of scope: subtraction is the ticket.')).toHaveLength(0);
    const view = await list();
    const repeated = view.findings.find((finding) => finding.fate === 'repeated');
    expect(repeated?.coderNote).toBe('Out of scope: subtraction is the ticket.');
    const returned = view.findings.filter((finding) => finding.fate === 'returned' && finding.decision === null);
    const original = returned.find((finding) => finding.sessionId === repeated?.sessionId);
    expect(original).toBeDefined();
    await decide(original?.id ?? '', 'dismissed');
    const after = (await decide(repeated?.id ?? '', 'dismissed')).json<CodeReviewFindings>();
    // Two rows, one defect: one more dismissal, not two.
    expect(after.precision.dismissed).toBe(before.dismissed + 1);
    expect(after.lastRun).toMatchObject({ outcome: 'reviewed', truncated: false });
  });

  it('an undecided finding stays listed however many reviews come after it; a cut diff is said', async () => {
    expect(await review('task 8')).toHaveLength(1);
    const open = (await list()).findings.find((finding) => finding.fate === 'returned' && finding.decision === null);
    expect(open).toBeDefined();
    const sink = reviewSinkFor(t.built.services, principal);
    await sink?.recorded({
      outcome: 'reviewed',
      sessionId,
      projectId,
      task: 'task 9',
      modelId: 'reviewer-model',
      threshold: 'low',
      diffChars: 60_000,
      truncated: true,
      coderNote: null,
      findings: Array.from({ length: 120 }, (_, at) => ({
        finding: { path: 'src/add.ts', line: 1, severity: 'low' as const, failure: `noise ${String(at)}` },
        fate: 'refuted' as const,
        reason: 'not a defect',
      })),
      at: Date.UTC(2026, 10, 24),
    });
    const view = await list();
    expect(view.findings.some((finding) => finding.id === open?.id)).toBe(true);
    expect(view.lastRun).toMatchObject({ outcome: 'reviewed', truncated: true, findings: 120 });
  });

  it('the precision counts the latest decisions only: an old noisy spell does not keep the floor forever', async () => {
    const sink = reviewSinkFor(t.built.services, principal);
    const record = async (task: string, count: number, at: number) => {
      await sink?.recorded({
        outcome: 'reviewed',
        sessionId,
        projectId,
        task,
        modelId: 'reviewer-model',
        threshold: 'low',
        diffChars: 100,
        truncated: false,
        coderNote: null,
        findings: Array.from({ length: count }, (_, n) => ({
          finding: {
            path: `src/f${task}${String(n)}.ts`,
            line: 1,
            severity: 'high' as const,
            failure: `${task}-${String(n)} -> wrong`,
          },
          fate: 'returned' as const,
          reason: null,
        })),
        at,
      });
    };
    await record('noisy', 10, Date.UTC(2026, 10, 25));
    for (const finding of (await list()).findings.filter((f) => f.failure.startsWith('noisy-')))
      await decide(finding.id, 'dismissed');
    await record('good', PRECISION_WINDOW, Date.UTC(2026, 10, 26));
    let last: CodeReviewFindings | null = null;
    for (const finding of (await list()).findings.filter((f) => f.failure.startsWith('good-')))
      last = (await decide(finding.id, 'confirmed')).json<CodeReviewFindings>();
    expect(last?.precision).toMatchObject({ confirmed: PRECISION_WINDOW, dismissed: 0, threshold: 'low' });
    expect(last?.precision.window).toBe(PRECISION_WINDOW);
  });
});
