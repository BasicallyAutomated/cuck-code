/** The insights a turn's steps make (./turn.ts): one per tool call, plus test runs, AI-assisted edits and deploys. */
import type { Step, Turn } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { commitMarks } from './changes.ts';
import { isTestCommand, turnInsights } from './turn.ts';

const tool = (index: number, name: string, input: unknown, outcome: Extract<Step, { kind: 'tool' }>['outcome']) =>
  ({
    kind: 'tool',
    index,
    call: { id: `c${String(index)}`, name, input },
    outcome,
    decision: name === 'read_file' ? 'read' : 'person',
    durationMs: 12.4,
  }) as const satisfies Step;

const turnOf = (steps: readonly Step[]): Turn => ({
  id: 't1',
  sessionId: 's1',
  status: 'done',
  input: 'secret prompt text',
  steps,
  startedAt: 1_000,
  endedAt: 2_000,
  error: null,
});

describe('turnInsights', () => {
  it('records every tool call, the test runs, the edits and the deploy ends, by event id', () => {
    const insights = turnInsights(
      { id: 's1', projectId: 'p1' },
      turnOf([
        { kind: 'model', index: 0, text: '', toolCalls: [], stopReason: 'tool_use', modelId: 'x/y', tier: null },
        tool(1, 'run_command', { command: 'pnpm test' }, { ok: true, value: { exitCode: 1, termination: 'exit' } }),
        tool(2, 'run_command', { command: 'ls -la' }, { ok: true, value: { exitCode: 0 } }),
        tool(3, 'run_command', { command: 'cd app && npx vitest run' }, { ok: true, value: { exitCode: 127 } }),
        tool(4, 'edit_file', { path: 'a.ts' }, { ok: true, value: {} }),
        tool(5, 'write_file', { path: 'b.ts' }, { ok: false, reason: 'refused', message: 'no' }),
        tool(
          6,
          'get_test_job',
          { job_id: 'j1' },
          {
            ok: true,
            value: { id: 'j1', status: 'passed', summary: { total: 4, passed: 4, failed: 0, skipped: 0 } },
          },
        ),
        tool(7, 'get_test_job', { job_id: 'j2' }, { ok: true, value: { id: 'j2', status: 'running', summary: null } }),
        tool(
          8,
          'get_deploy_job',
          { job_id: 'd1' },
          {
            ok: true,
            value: { id: 'd1', status: 'rolled_back', targetId: 'site', version: 'v1.2.3' },
          },
        ),
        tool(9, 'read_file', { path: 'c.ts' }, { ok: true, value: 'contents' }),
      ]),
    );
    const byId = new Map(insights.map((insight) => [insight.eventId, insight.body]));
    expect([...byId.keys()].filter((id) => id.startsWith('tool:'))).toHaveLength(9);
    expect(byId.get('test:t1:c1')).toMatchObject({
      measure: 'test-run',
      via: 'command',
      outcome: 'failed',
      exitCode: 1,
    });
    expect(byId.has('test:t1:c2'), 'ls is no test run').toBe(false);
    expect(byId.get('test:t1:c3')).toMatchObject({ outcome: 'error', exitCode: 127 });
    expect(byId.get('edit:t1:c4')).toMatchObject({ measure: 'assist-edit', accepted: true, tool: 'edit_file' });
    expect(byId.get('edit:t1:c5')).toMatchObject({ measure: 'assist-edit', accepted: false });
    expect(byId.get('test-job:j1')).toMatchObject({
      via: 'test-job',
      outcome: 'passed',
      total: 4,
      passed: 4,
      failed: 0,
    });
    expect(byId.has('test-job:j2'), 'a running job is not a result yet').toBe(false);
    expect(byId.get('deploy:d1:rolled_back')).toMatchObject({
      measure: 'deploy',
      failedChange: true,
      targetId: 'site',
      release: 'v1.2.3',
    });
    expect(byId.get('tool:t1:c5')).toMatchObject({ ok: false, failure: 'refused', durationMs: 12 });
    // Ids, names, counts and times only: no prompt, no file contents.
    expect(JSON.stringify(insights)).not.toContain('secret prompt text');
    expect(JSON.stringify(insights)).not.toContain('contents');
  });

  it('knows the test runners by name, not any command that says "test"', () => {
    for (const command of [
      'npm test',
      'pnpm run test',
      'yarn test',
      'cargo test --locked',
      'go test ./...',
      'pytest -q',
    ])
      expect(isTestCommand(command), command).toBe(true);
    for (const command of ['echo test', 'cat test.txt', 'git commit -m test', 'ls tests'])
      expect(isTestCommand(command), command).toBe(false);
  });

  it('marks each commit the agent made (C4d.2), and nothing for a failed or shaless one', () => {
    const marks = commitMarks(
      turnOf([
        tool(1, 'commit_changes', { message: 'feat: a' }, { ok: true, value: { sha: 'abc1234def' } }),
        tool(2, 'commit_changes', { message: 'feat: b' }, { ok: false, reason: 'refused', message: 'hook failed' }),
        tool(3, 'commit_changes', { message: 'feat: c' }, { ok: true, value: { sha: 'not a sha' } }),
        tool(4, 'run_command', { command: 'git commit -m x' }, { ok: true, value: { exitCode: 0 } }),
      ]),
    );
    expect(marks).toEqual([
      { id: 'commit:abc1234def', kind: 'commit', ref: 'abc1234def', at: new Date(2_000).toISOString() },
    ]);
  });
});
