// Four faults the 2026-11-26 website test (Qwen on apphost) turned up, each with a control.
import { describe, expect, it } from 'vitest';
import { isSensitiveTarget } from '../gate.ts';
import { changedSince, contentState } from '../planning/scope-watch.ts';
import { NOT_RUN_OUTCOME, stepMessages } from './history.ts';
import type { Step } from '../types.ts';

describe('the website test fixes', () => {
  it('the app’s own scratch files are never the agent’s change; a real file still is', () => {
    const before = new Map<string, string>([['js/i18n.js', 'a']]);
    const after = new Map<string, string>([
      ['js/i18n.js', 'a'],
      ['.cuckcode/scratch/bac36b23/.keep', 'new'],
      ['.cuckcode/scratch/bac36b23/probe', 'new'],
      ['css/extra.css', 'new'],
    ]);
    expect(changedSince(before, after, '.cuckcode')).toEqual(['css/extra.css']);
  });

  it('staging changes no file: `git add -A` over untracked files and folders is not a change (2026-11-29)', () => {
    const plan = '.cuckcode/plans/f9.md';
    const state = (index: string, worktree: string, tag?: string) =>
      tag === undefined ? contentState(index, worktree) : `${contentState(index, worktree)}|${tag}`;
    const before = new Map<string, string>([
      ['examples.html', state('?', '?')],
      ['examples/', state('?', '?')],
      ['_save-test.txt', state('?', '?')],
      [plan, state('?', '?', 't1')],
      ['css/styles.css', state(' ', 'M')],
    ]);
    const staged = new Map<string, string>([
      ['examples.html', state('A', ' ')],
      ['examples/breakout.html', state('A', ' ')],
      ['examples/scene.html', state('A', ' ')],
      ['_save-test.txt', state('A', ' ')],
      [plan, state('A', ' ', 't1')],
      ['css/styles.css', state('M', ' ')],
    ]);
    expect(changedSince(before, staged, '.cuckcode')).toEqual([]);
    // Controls: a new file outside the untracked folder, a rewritten plan, a deleted file are still changes.
    const changed = new Map<string, string>([
      ...staged,
      ['js/new.js', state('?', '?')],
      [plan, state('A', ' ', 't2')],
      ['css/styles.css', state(' ', 'D')],
    ]);
    expect([...changedSince(before, changed, '.cuckcode')].sort()).toEqual([
      '.cuckcode/plans/f9.md',
      'css/styles.css',
      'js/new.js',
    ]);
  });

  it('design tokens are not a credential; real secrets still are', () => {
    for (const path of ['css/tokens.css', 'src/design/tokens.ts', 'docs/tokenizer.md'])
      expect(isSensitiveTarget(path), path).toBe(false);
    for (const path of [
      '.env',
      'config/secrets.yml',
      'api_token.txt',
      'token.json',
      '.npmrc',
      'keys/server.pem',
      'passwords.txt',
    ])
      expect(isSensitiveTarget(path), path).toBe(true);
  });

  it('a call its turn ended before running answers "never ran" in the next turn’s history', () => {
    const steps = [
      {
        kind: 'model',
        text: 'writing',
        toolCalls: [{ id: 'c1', name: 'write_file', input: { path: 'css/tokens.css' } }],
      },
    ] as unknown as Step[];
    const messages = stepMessages(steps);
    const last = messages.at(-1);
    expect(last?.role).toBe('user');
    expect(JSON.stringify(last?.content)).toContain('never ran');
    expect(NOT_RUN_OUTCOME.ok).toBe(false);
  });

  it('control: a call that ran keeps its own result, and gets no "never ran"', () => {
    const steps = [
      { kind: 'model', text: '', toolCalls: [{ id: 'c1', name: 'write_file', input: { path: 'a.css' } }] },
      {
        kind: 'tool',
        call: { id: 'c1', name: 'write_file', input: { path: 'a.css' } },
        outcome: { ok: true, value: { created: true } },
      },
    ] as unknown as Step[];
    expect(JSON.stringify(stepMessages(steps))).not.toContain('never ran');
  });
});
