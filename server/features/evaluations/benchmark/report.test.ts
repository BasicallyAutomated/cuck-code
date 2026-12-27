import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { benchmarkGate, standingOf } from './report.ts';
import type { BenchAttempt } from './run.ts';
import { loadProjectTasks } from './tasks.ts';

const row = (over: Partial<BenchAttempt>): BenchAttempt => ({
  taskId: 't',
  source: 'public',
  kind: 'feature',
  harness: 'app',
  modelId: 'm',
  repetition: 1,
  passed: true,
  end: 'done',
  detail: '',
  costUsd: 0.01,
  inputTokens: 10,
  outputTokens: 5,
  wallMs: 1000,
  interventions: 0,
  ...over,
});
const rules = { mainModel: 'm', minRepetitions: 1, taskCount: 1 };

describe('benchmark report and gate', () => {
  it('unpriced is never $0: one unpriced attempt leaves no dollar total, and says how many', () => {
    const standing = standingOf([row({}), row({ costUsd: null })], 'app', 'm');
    expect(standing).toMatchObject({ costUsd: null, unpricedAttempts: 1, attempts: 2, medianWallMs: 1000 });
  });

  it('a higher pass rate passes; a lower one fails; an error leaves it unmeasured', () => {
    const ours = row({});
    expect(benchmarkGate([ours, row({ harness: 'opencode', passed: false })], rules).verdict).toBe('pass');
    expect(benchmarkGate([row({ passed: false }), row({ harness: 'opencode' })], rules).verdict).toBe('fail');
    expect(benchmarkGate([ours, row({ harness: 'opencode', end: 'error', passed: false })], rules).verdict).toBe(
      'unmeasured',
    );
    expect(benchmarkGate([ours], rules).verdict).toBe('unmeasured');
  });

  it('a tie passes only when cheaper (both priced), or leaner when unpriced', () => {
    const theirs = row({ harness: 'opencode', costUsd: 0.02 });
    expect(benchmarkGate([row({}), theirs], rules).verdict).toBe('pass');
    expect(benchmarkGate([row({ costUsd: 0.02 }), theirs], rules).verdict).toBe('fail');
    const unpriced = row({ harness: 'opencode', costUsd: null, interventions: 1, inputTokens: 100 });
    expect(benchmarkGate([row({ costUsd: null }), unpriced], rules).verdict).toBe('pass');
    expect(benchmarkGate([row({ costUsd: null, interventions: 1 }), unpriced], rules).verdict).toBe('fail');
    expect(benchmarkGate([row({ passed: false }), row({ harness: 'opencode', passed: false })], rules).verdict).toBe(
      'fail',
    );
  });

  it('only the main model counts', () => {
    const other = [row({ modelId: 'x' }), row({ modelId: 'x', harness: 'opencode', passed: false })];
    const tie = [row({}), row({ harness: 'opencode', costUsd: 0.01 })];
    expect(benchmarkGate([...other, ...tie], rules).verdict).toBe('fail');
  });
});

describe('project tasks', () => {
  it('loads a task folder and names what is wrong with the others', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'bench-tasks-'));
    try {
      const good = path.join(root, 'add-flag');
      await mkdir(path.join(good, 'files', 'src'), { recursive: true });
      await mkdir(path.join(good, 'judge'), { recursive: true });
      await writeFile(
        path.join(good, 'task.json'),
        JSON.stringify({ request: 'Add a flag.', writable: ['src/cli.mjs'], command: 'node --test judge.test.mjs' }),
      );
      await writeFile(path.join(good, 'files', 'src', 'cli.mjs'), 'export {};\n');
      await writeFile(path.join(good, 'judge', 'judge.test.mjs'), '// judge\n');
      await mkdir(path.join(root, 'no-judge', 'files'), { recursive: true });
      await mkdir(path.join(root, 'no-judge', 'judge'), { recursive: true });
      await writeFile(
        path.join(root, 'no-judge', 'task.json'),
        JSON.stringify({ request: 'x', writable: ['a'], command: 'node --test' }),
      );
      await mkdir(path.join(root, 'Bad Name'));
      const loaded = await loadProjectTasks(root);
      expect(loaded.tasks).toEqual([
        {
          id: 'add-flag',
          source: 'project',
          kind: 'feature',
          title: 'add-flag',
          request: 'Add a flag.',
          files: { 'src/cli.mjs': 'export {};\n' },
          writable: ['src/cli.mjs'],
          judge: { 'judge.test.mjs': '// judge\n' },
          command: 'node --test judge.test.mjs',
        },
      ]);
      expect(loaded.problems).toHaveLength(2);
      expect(loaded.problems.join('\n')).toMatch(/judge\/ holds no test/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
