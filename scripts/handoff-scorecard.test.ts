import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './lib/paths.ts';
import {
  parseTaskBank,
  readHandoff,
  renderScorecard,
  resultProblems,
  TASK_BANK,
  type HandoffResult,
} from './handoff-scorecard.ts';

const BANK = [
  '# Bank',
  '',
  '### T01 · Add a tab',
  'text',
  '### T02 · Remove Mail _(retired)_',
  '### T03 · Add an endpoint',
].join('\n');

const result = (overrides: Partial<HandoffResult>): HandoffResult => ({
  round: '2026-10-20-haiku',
  date: '2026-10-20',
  agent: 'haiku',
  task: 'T01',
  outcome: 'pass',
  ...overrides,
});

describe('parseTaskBank', () => {
  it('reads the task headings and marks retired ones', () => {
    expect(parseTaskBank(BANK)).toEqual([
      { id: 'T01', title: 'Add a tab', retired: false },
      { id: 'T02', title: 'Remove Mail', retired: true },
      { id: 'T03', title: 'Add an endpoint', retired: false },
    ]);
  });

  it('finds the real bank’s tasks, with unique ids', () => {
    // Tasks about a tab go with it (feature-tagged): a build with fewer tabs has a smaller bank, never an empty one.
    const tasks = parseTaskBank(readFileSync(path.join(REPO_ROOT, TASK_BANK), 'utf8'));
    expect(tasks.length).toBeGreaterThan(0);
    expect(new Set(tasks.map((task) => task.id)).size).toBe(tasks.length);
  });
});

describe('resultProblems', () => {
  const ids = new Set(['T01']);

  it('accepts a complete result', () => {
    expect(resultProblems('r.json', result({ minutes: 3, gaps: ['x'] }), ids)).toEqual([]);
  });

  it('names every bad field', () => {
    const problems = resultProblems(
      'r.json',
      { round: '', date: '20 Oct', agent: 'a', task: 'T99', outcome: 'ok', gaps: [1] },
      ids,
    );
    expect(problems).toEqual([
      'r.json: "round" must be a non-empty string',
      'r.json: "date" must be YYYY-MM-DD',
      'r.json: task "T99" is not in docs/handoff/task-bank.md',
      'r.json: "outcome" must be one of pass, partial, fail',
      'r.json: "gaps" must be a list of strings',
    ]);
  });

  it('rejects a non-object', () => {
    expect(resultProblems('r.json', [], ids)).toEqual(['r.json: not a JSON object']);
    expect(resultProblems('r.json', null, ids)).toEqual(['r.json: not a JSON object']);
  });
});

describe('renderScorecard', () => {
  const tasks = parseTaskBank(BANK);

  it('lists every active task as not run when there are no results', () => {
    const text = renderScorecard(tasks, []);
    expect(text).toContain('No rounds yet. All 2 tasks are waiting for a first run.');
    expect(text).toContain('| T01 | Add a tab | not run | – |');
    expect(text).not.toContain('Remove Mail');
  });

  it('summarises rounds newest first, shows each task’s last run and collects the gaps', () => {
    const text = renderScorecard(tasks, [
      result({ round: 'r1', date: '2026-10-01', outcome: 'fail', minutes: 30, gaps: ['recipe skips the card'] }),
      result({ round: 'r2', date: '2026-10-10', outcome: 'pass', minutes: 12, unexpectedFiles: ['a.ts'] }),
      result({ round: 'r2', date: '2026-10-10', task: 'T03', outcome: 'partial', minutes: 20 }),
    ]);
    const rounds = text.split('\n').filter((line) => /^\| r\d/.test(line));
    expect(rounds).toEqual([
      '| r2 | 2026-10-10 | haiku | 1 | 1 | 0 | 0 | 12 |',
      '| r1 | 2026-10-01 | haiku | 0 | 0 | 1 | 1 | 30 |',
    ]);
    expect(text).toContain('| T01 | Add a tab | r2 | pass | 12 | 1 |');
    expect(text).toContain('| T03 | Add an endpoint | r2 | partial | 20 | 0 |');
    expect(text).toContain('- T01 (r1): recipe skips the card');
  });
});

describe('readHandoff', () => {
  it('reads the repository’s bank and results without problems', () => {
    const { tasks, problems } = readHandoff(REPO_ROOT);
    expect(problems).toEqual([]);
    expect(tasks.length).toBeGreaterThan(0);
  });
});
