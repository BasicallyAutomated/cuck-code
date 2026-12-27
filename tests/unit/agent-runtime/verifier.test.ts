/**
 * The definition-of-done verifier's pure parts (A2b.3, A2b.4): the mutation operators and their selection, each
 * check kind against fake ports, the gate's message, the Stop-hook verdict, and the documents' visibility predicate.
 * The real proof (real test jobs, real `node --test`, mutants) is `node scripts/verify/done.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import type { Invariant } from '../../../packages/agent-runtime/src/invariants/index.ts';
import {
  closeTask,
  createDoneVerifier,
  doneStopVerdict,
  mutableCode,
  runDoneCheck,
  textMutator,
  type DoneCommandPort,
  type DoneTask,
  type DoneVerifierDeps,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import { documentVisible } from '../../../server/features/memory/documents/service.ts';

const task: DoneTask = { id: 't', sessionId: 's', projectId: 'p', changedPaths: ['src/a.ts'], addedTests: [] };
const signal = new AbortController().signal;
const passing: DoneCommandPort = {
  run: ({ command }) =>
    Promise.resolve({ status: command === 'bad' ? 'failed' : 'passed', detail: null, jobId: null, durationMs: 1 }),
};
const deps = (over: Partial<DoneVerifierDeps> = {}): DoneVerifierDeps => ({
  definition: () => Promise.resolve(null),
  commands: passing,
  workspace: { read: () => Promise.resolve('const x = 1;\n'), write: () => Promise.resolve() },
  preview: null,
  invariants: () => Promise.resolve([]),
  now: () => 0,
  ...over,
});
const definition = (checks: DoneDefinition['checks']): DoneDefinition => ({
  projectId: 'p',
  version: 1,
  checks,
  required: checks.map((c) => c.id),
  mutation: { enabled: false, maxMutants: 4, timeoutMs: 1000 },
  source: 'person',
  updatedAt: 0,
});

describe('mutants', () => {
  it('plants one change per operator per line, never in a comment or an import, deterministically', () => {
    const content = "import { x } from './x';\n// if (a < b) return true;\nif (a < b && c === 1) return true;\n";
    const mutants = textMutator([{ path: 'a.ts', content, lines: null }], 20);
    expect(mutants.every((m) => m.line === 3)).toBe(true);
    expect(mutants.map((m) => m.operator).sort()).toEqual([
      'change-constant',
      'flip-boolean',
      'flip-comparison',
      'flip-equality',
      'swap-logical',
    ]);
    expect(mutants.every((m) => m.content !== content)).toBe(true);
    expect(textMutator([{ path: 'a.ts', content, lines: null }], 20)).toEqual(mutants);
  });
  it('keeps to the changed lines, spreads over files and stops at the cap', () => {
    const many = Array.from({ length: 30 }, (_, i) => `const v${String(i)} = a < ${String(i)};`).join('\n');
    const mutants = textMutator(
      [
        { path: 'a.ts', content: many, lines: [5, 6] },
        { path: 'b.ts', content: many, lines: null },
      ],
      6,
    );
    expect(mutants).toHaveLength(6);
    expect(mutants.filter((m) => m.path === 'a.ts').every((m) => m.line === 5 || m.line === 6)).toBe(true);
    expect(new Set(mutants.filter((m) => m.path === 'b.ts').map((m) => m.line)).size).toBeGreaterThan(1);
  });
  it('plants in code, never in tests or docs', () => {
    expect(mutableCode(['src/a.ts', 'src/a.test.ts', 'tests/b.ts', 'README.md', 'lib/c.mjs'])).toEqual([
      'src/a.ts',
      'lib/c.mjs',
    ]);
  });
});

describe('checks', () => {
  it('a preview passes on its status only, and is skipped without one', async () => {
    const check = { kind: 'preview', id: 'p', path: '/', expectStatus: 200, screenshot: false } as const;
    expect((await runDoneCheck(check, task, deps(), signal)).outcome).toBe('skipped');
    const probe = (status: number) => ({ probe: () => Promise.resolve({ status, screenshot: false }) });
    expect((await runDoneCheck(check, task, deps({ preview: probe(200) }), signal)).outcome).toBe('passed');
    expect((await runDoneCheck(check, task, deps({ preview: probe(500) }), signal)).detail).toBe(
      '/ answered 500, not 200',
    );
  });
  it('invariants run the accepted rules over the changed files; a named one that is missing is an error', async () => {
    const invariant: Invariant = {
      id: 'no-x',
      projectId: 'p',
      title: 'No x',
      why: '',
      rule: { kind: 'forbid_pattern', pathGlob: 'src/**', pattern: 'const x' },
      severity: 'error',
      origin: 'manual',
      status: 'accepted',
      createdAt: 0,
    };
    const withRule = deps({ invariants: () => Promise.resolve([invariant]) });
    const all = { kind: 'invariants', id: 'i', invariantIds: [] } as const;
    expect((await runDoneCheck(all, task, withRule, signal)).outcome).toBe('failed');
    expect((await runDoneCheck({ ...all, invariantIds: ['gone'] }, task, withRule, signal)).outcome).toBe('error');
    expect((await runDoneCheck(all, task, deps(), signal)).outcome).toBe('skipped');
  });
  it('a command that throws is an error, never a pass', async () => {
    const broken = deps({ commands: { run: () => Promise.reject(new Error('no machine')) } });
    const result = await runDoneCheck({ kind: 'build', id: 'b', command: 'x' }, task, broken, signal);
    expect(result).toMatchObject({ outcome: 'error', detail: 'no machine' });
  });
});

describe('the gate', () => {
  it('returns a task with every failing required check named; a reported check never blocks', async () => {
    const d: DoneDefinition = {
      ...definition([
        { kind: 'build', id: 'build', command: 'bad' },
        { kind: 'command', id: 'lint', label: 'Lint', command: 'bad', expectExit: 0 },
      ]),
      required: ['build'],
    };
    const verifier = createDoneVerifier(deps({ definition: () => Promise.resolve(d) }));
    const out = await closeTask(verifier, task, signal);
    expect(out.state).toBe('returned');
    if (out.state !== 'returned') return;
    expect(out.verdict.reasons).toEqual(['done build "build" failed']);
    expect(out.message).toContain('definition of done v1');
    expect(out.verdict.report.checksRun.map((c) => c.ok)).toEqual([false, false]);
  });
  it('a project with no definition agrees unless one is required, and says it has none', async () => {
    const out = await closeTask(createDoneVerifier(deps()), task, signal);
    expect(out.state).toBe('done');
    expect(out.verdict.report.checksSkipped[0]).toEqual({ name: 'definition of done', reason: 'the project has none' });
    const strict = createDoneVerifier(deps(), { requireDefinition: true });
    expect((await closeTask(strict, task, signal)).state).toBe('returned');
  });
  it('the Stop hook blocks with the report while the task is not done', async () => {
    const d = definition([{ kind: 'build', id: 'build', command: 'bad' }]);
    const verifier = createDoneVerifier(deps({ definition: () => Promise.resolve(d) }));
    const input = { event: 'Stop', sessionId: 's', projectId: 'p', turnId: 'u', lastText: 'done!' } as const;
    const verdict = await doneStopVerdict(verifier, input, () => Promise.resolve(task), signal);
    expect(verdict.decision).toBe('block');
    expect(verdict.reason).toContain('"build"');
    expect((await doneStopVerdict(verifier, input, () => Promise.resolve(null), signal)).decision).toBe('continue');
  });
});

describe('project documents visibility', () => {
  it('a project is visible to an admin or to whoever holds its anchor', () => {
    expect(documentVisible({ all: true, projectIds: [] }, 'p')).toBe(true);
    expect(documentVisible({ all: false, projectIds: ['p'] }, 'p')).toBe(true);
    expect(documentVisible({ all: false, projectIds: ['q'] }, 'p')).toBe(false);
  });
});
