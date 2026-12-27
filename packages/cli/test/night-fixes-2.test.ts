/**
 * The second overnight pass on the CLI (2026-11-19), each with its negative control:
 *  - a change waiting for its answer reads "Editing", not "Edited" (the row said done before the person answered);
 *  - a client-hosted command's row says how it ended (`▪ Ran npm test` showed nothing), a test run its counts;
 *  - `config get` of an unset setting, doctor's test script, the checkpoint hint's command, "1 earlier message",
 *    and the headless --resume error.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { say } from '../src/copy.ts';
import { testScriptOf } from '../src/doctor.ts';
import { failedForNoKey } from '../src/engine/vendor-keys.ts';
import { main } from '../src/main.ts';
import { createPainter } from '../src/terminal/colors.ts';
import { renderCheckpoint, renderToolCall, testCountsIn } from '../src/terminal/parts.ts';
import { resumedLine } from '../src/tui/commands.ts';
import { turnUsage } from '../src/usage.ts';
import { captureIo, testEnv } from './helpers.ts';

const plain = createPainter({ level: 0 });
const call = (name: string, input: unknown) =>
  ({ type: 'tool_call', id: 'c1', name, input: JSON.stringify(input) }) as const;
const result = (output: unknown, isError = false) =>
  ({ type: 'tool_result', toolCallId: 'c1', output: JSON.stringify(output), isError }) as const;

describe('a tool call row', () => {
  it('says a change is under way until its result arrives', () => {
    expect(renderToolCall(call('edit_file', { path: 'math.js' }), plain)).toBe('▪ Editing math.js');
    expect(renderToolCall(call('edit_file', { path: 'math.js' }), plain, result({ ok: true }))).toBe(
      '▪ Edited math.js',
    );
    // Refused (the person said no) or failed: never "Edited".
    expect(renderToolCall(call('edit_file', { path: 'math.js' }), plain, result('not allowed', true))).toMatch(
      /^▪ Edit {3}math\.js ✕ /u,
    );
    // A read has no active form: it reads the same either way.
    expect(renderToolCall(call('read_file', { path: 'math.js' }), plain)).toBe('▪ Read   math.js');
  });

  it('a command says how it ended, with the tail of a failure', () => {
    const ok = { exitCode: 0, stdout: 'ok\n', stderr: '', durationMs: 400 };
    expect(renderToolCall(call('run_command', { command: 'npm test' }), plain, result(ok))).toBe(
      '▪ Ran    npm test ✓ 0.4s',
    );
    const failed = { exitCode: 1, stdout: '', stderr: 'AssertionError: 1 !== 2\n', durationMs: 1200 };
    const row = renderToolCall(call('run_command', { command: 'npm test' }), plain, result(failed));
    expect(row).toContain('▪ Ran    npm test ✕ exit 1 · 1.2s');
    expect(row).toContain('AssertionError: 1 !== 2');
  });

  it('a test run says its counts; output it cannot read adds nothing (negative control)', () => {
    const passed = { status: 'passed', summary: { total: 4, passed: 4, failed: 0, skipped: 0 } };
    expect(renderToolCall(call('run_tests', {}), plain, result(passed))).toContain('✓ 4 passed');
    expect(renderToolCall(call('run_command', { command: 'ls' }), plain, result('just text'))).toBe('▪ Ran    ls');
  });
});

describe('a command that ran a test runner (CLI hunt 17: a real `▪ Ran npm test` said no more than its exit)', () => {
  it("reads each runner's summary line", () => {
    expect(testCountsIn('TAP version 13\nok 1 - adds\nnot ok 2 - subtracts\n# tests 2\n# pass 1\n# fail 1\n')).toEqual({
      passed: 1,
      failed: 1,
    });
    expect(testCountsIn('✔ adds (0.4ms)\nℹ tests 2\nℹ pass 2\nℹ fail 0\n')).toEqual({ passed: 2, failed: 0 });
    expect(testCountsIn(' Test Files  1 passed (1)\n      Tests  1 failed | 3 passed (4)\n')).toEqual({
      passed: 3,
      failed: 1,
    });
    expect(testCountsIn('Tests:       1 failed, 3 passed, 4 total\nTime: 1 s')).toEqual({ passed: 3, failed: 1 });
    expect(testCountsIn('==== 3 passed, 1 failed in 0.12s ====')).toEqual({ passed: 3, failed: 1 });
    expect(testCountsIn('...\n5 passed in 0.02s\n')).toEqual({ passed: 5, failed: 0 });
    expect(testCountsIn('  4 passing (6ms)\n  1 failing\n\n  1) math subtracts:')).toEqual({ passed: 4, failed: 1 });
    expect(testCountsIn('test result: ok. 4 passed; 0 failed; 0 ignored')).toEqual({ passed: 4, failed: 0 });
    // Negative controls: output that only mentions the words is not a summary.
    expect(testCountsIn('src/a.ts\nsrc/b.ts\n')).toBeNull();
    expect(testCountsIn('the build passed 3 checks')).toBeNull();
  });

  it('a passing `npm test` says its counts; a failing one its failures, exit and tail; `ls` only its exit', () => {
    const passing = { exitCode: 0, stdout: '# tests 4\n# pass 4\n# fail 0\n', stderr: '', durationMs: 400 };
    expect(renderToolCall(call('run_command', { command: 'npm test' }), plain, result(passing))).toBe(
      '▪ Ran    npm test ✓ 4 passed · 0.4s',
    );
    const failing = {
      exitCode: 1,
      stdout: 'not ok 2 - subtracts\n  AssertionError: 1 !== -1\n# pass 1\n# fail 1\n',
      stderr: '',
      durationMs: 1200,
    };
    const row = renderToolCall(call('run_command', { command: 'npm test' }), plain, result(failing));
    expect(row).toContain('▪ Ran    npm test ✕ 1 failed · exit 1 · 1.2s');
    expect(row).toContain('AssertionError: 1 !== -1');
    const ls = { exitCode: 0, stdout: 'a.js\nb.js\n', stderr: '', durationMs: 100 };
    expect(renderToolCall(call('run_command', { command: 'ls' }), plain, result(ls))).toBe('▪ Ran    ls ✓ 0.1s');
  });
});

describe('smaller things the hunt listed', () => {
  it('`config get` of an unset setting says so on stderr and prints nothing on stdout', async () => {
    const env = await testEnv();
    try {
      const io = captureIo(env.env, env.dir);
      expect(await main(['config', 'get', 'model'], io)).toBe(0);
      expect(io.stdoutText()).toBe('');
      expect(io.stderrText()).toContain('model is not set');
      // Negative control: a set one prints its value and nothing else.
      expect(await main(['config', 'set', 'model', 'anthropic/claude-haiku-5-5'], captureIo(env.env, env.dir))).toBe(0);
      const set = captureIo(env.env, env.dir);
      expect(await main(['config', 'get', 'model'], set)).toBe(0);
      expect(set.stdoutText()).toBe('anthropic/claude-haiku-5-5\n');
      expect(set.stderrText()).toBe('');
    } finally {
      await env.dispose();
    }
  });

  it('doctor counts the package.json test script as a test command', async () => {
    const env = await testEnv();
    try {
      expect(await testScriptOf(env.dir)).toBeNull();
      await writeFile(path.join(env.dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
      expect(await testScriptOf(env.dir)).toBe('npm test');
      await writeFile(path.join(env.dir, 'pnpm-lock.yaml'), '');
      expect(await testScriptOf(env.dir)).toBe('pnpm test');
    } finally {
      await env.dispose();
    }
  });

  it('a checkpoint names its undo command as /help does; a resume counts in the singular', () => {
    const checkpoint = {
      type: 'checkpoint',
      id: 'p1',
      checkpointId: 'cp1',
      label: 'fix it',
      files: ['a.ts'],
      createdAt: '2026-11-19T08:00:00.000Z',
      restoredAt: null,
    } as const;
    expect(renderCheckpoint(checkpoint, plain, '/aftercare')).toContain('/aftercare restore cp1 to undo');
    expect(renderCheckpoint(checkpoint, plain)).toContain('/checkpoint restore cp1 to undo');
    expect(resumedLine('Fix', 1)).toBe('Resumed "Fix" (1 earlier message).');
    expect(resumedLine('Fix', 3)).toBe('Resumed "Fix" (3 earlier messages).');
  });

  it('a failed turn with no model key names the variables to set, in the terminal and headless (CLI hunt 14)', () => {
    expect(failedForNoKey('error', false, {})).toBe(true);
    expect(say('errors.noModelKey')).toMatch(/ANTHROPIC_API_KEY.*FIREWORKS_API_KEY.*OPENAI_API_KEY/u);
    expect(say('errors.noModelKey')).not.toContain('{');
    // Negative controls: a key is set, the mock answered, or the turn did not fail.
    expect(failedForNoKey('error', false, { FIREWORKS_API_KEY: 'fw-x' })).toBe(false);
    expect(failedForNoKey('error', false, { ANTHROPIC_API_KEY: '  ' })).toBe(true);
    expect(failedForNoKey('error', true, {})).toBe(false);
    expect(failedForNoKey('done', false, {})).toBe(false);
  });

  it("a turn's cost is read by its session from the ledger, inside the turn's time only (CLI hunt 8)", async () => {
    const asked: unknown[] = [];
    const row = (at: string, inputTokens: number, costUsd: number) => ({
      at,
      inputTokens,
      outputTokens: 10,
      costUsd,
      outcome: 'ok',
    });
    const client = {
      api: {
        listAiLedger: (query: unknown) => {
          asked.push(query);
          return Promise.resolve({
            rows: [row('2026-11-19T08:00:05.000Z', 100, 0.5), row('2026-11-19T08:00:20.000Z', 50, 0.25)],
          });
        },
      },
    } as unknown as Parameters<typeof turnUsage>[0];
    const usage = await turnUsage(client, {
      projectId: 'p1',
      sessionId: 's1',
      startedAt: Date.parse('2026-11-19T08:00:00.000Z'),
      endedAt: Date.parse('2026-11-19T08:00:10.000Z'),
    });
    expect(asked).toEqual([{ projectId: 'p1', sessionId: 's1', limit: 100 }]);
    // The row from after the turn ended is another turn's.
    expect(usage).toEqual({ inputTokens: 100, outputTokens: 10, costMicros: 500_000 });
  });

  it('the --resume error in a headless run names --continue, not only a session command', () => {
    expect(say('errors.noSession', { id: 'x' })).toContain('--continue');
  });
});
