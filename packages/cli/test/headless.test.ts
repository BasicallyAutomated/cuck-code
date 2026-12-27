/**
 * Headless mode (`-p`) in process against the mock server, on the sample project in a temporary folder (the real
 * Node tool host, a real test run): the json and stream-json outputs (snapshots, normalized), the text output, the
 * exit codes, --continue.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { envName } from '../src/brand.ts';
import { exitCodeOf, type HeadlessEvent, type HeadlessResult } from '../src/headless.ts';
import type { TurnSnapshot } from '../src/turn.ts';
import { main } from '../src/main.ts';
import { captureIo, mockRootOf, normalize, testEnv, type TestEnv } from './helpers.ts';

let env: TestEnv | null = null;
afterEach(async () => {
  await env?.dispose();
  env = null;
}, 60_000);

async function run(args: readonly string[], extra: Record<string, string> = {}, stdin = '') {
  env ??= await testEnv();
  const io = captureIo({ ...env.env, ...extra }, env.dir, stdin);
  const code = await main(['--mock', ...args], io);
  const stdout = io.stdoutText();
  const root = mockRootOf(io.stderrText());
  if (root !== '') env.cleanup.push(root);
  return { code, stdout, stderr: io.stderrText(), root };
}

const FIX = ['-p', 'fix the failing test'];
const ALLOW_TESTS = ['--permission-mode', 'acceptEdits', '--allowedTools', 'test.run'];

describe('json output', () => {
  it('reports a completed turn with its parts, and the tests pass on disk', async () => {
    const { code, stdout, root } = await run([...FIX, ...ALLOW_TESTS, '--output-format', 'json']);
    expect(code).toBe(0);
    const result = JSON.parse(stdout) as HeadlessResult;
    expect(result).toMatchObject({ type: 'result', subtype: 'success', isError: false, exitCode: 0, root });
    expect(result.parts.find((part) => part.type === 'test_run')).toMatchObject({ status: 'passed' });
    expect(await readFile(path.join(root, 'src/math.ts'), 'utf8')).toContain('return a + b;');
    expect(normalize(result, root)).toMatchSnapshot();
  });

  it('stops before an edit in ask mode and exits 3, naming the rule that would allow it', async () => {
    const { code, stdout, stderr, root } = await run([...FIX, '--output-format', 'json']);
    expect(code).toBe(3);
    const result = JSON.parse(stdout) as HeadlessResult;
    expect(result).toMatchObject({
      subtype: 'permission_needed',
      isError: true,
      permission: { tool: 'fs.edit', action: 'edit', target: 'src/math.ts', rule: 'fs.edit' },
    });
    expect(stderr).toContain('--allowedTools "fs.edit"');
    expect(await readFile(path.join(root, 'src/math.ts'), 'utf8')).toContain('return a - b;');
  });
});

describe('stream-json output', () => {
  it('streams init, text, parts, tool calls and results, then the result', async () => {
    const { code, stdout, root } = await run([...FIX, ...ALLOW_TESTS, '--output-format', 'stream-json']);
    expect(code).toBe(0);
    const events = stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as HeadlessEvent);
    expect(events[0]).toMatchObject({ type: 'init', mock: true, mode: 'acceptEdits', root });
    expect(events.at(-1)).toMatchObject({ type: 'result', subtype: 'success' });
    // Command output arrives in chunks the OS decides: checked whole, left out of the snapshot.
    const output = events.flatMap((event) => (event.type === 'tool_output' ? [event.data] : [])).join('');
    expect(output).toContain('# pass 4');
    const stable = events.filter((event) => event.type !== 'tool_output');
    expect(normalize(stable, root)).toMatchSnapshot();
  });
});

describe('text output and exit codes', () => {
  it('prints the reply text', async () => {
    const { code, stdout } = await run(['-p', 'explain src/format.ts']);
    expect(code).toBe(0);
    expect(stdout).toContain('`formatDuration(ms)` turns milliseconds into `m:ss`');
  });

  it('reads the prompt from stdin with -p -', async () => {
    const { code, stdout } = await run(['-p', '-'], {}, 'explain src/math.ts\n');
    expect(code).toBe(0);
    expect(stdout).toContain('Three pure helpers');
  });

  it('exits 5 when --max-turns is reached', async () => {
    const { code, stderr } = await run([...FIX, ...ALLOW_TESTS, '--max-turns', '2']);
    expect(code).toBe(5);
    expect(stderr).toContain('stopped after 2 agent steps');
  });

  it('exits 1 when the server fails mid-turn', async () => {
    const { code, stderr } = await run(['-p', 'explain src/format.ts'], {
      [envName('MOCK_SCENARIO')]: 'sendCodeMessage:errorMidStream',
    });
    expect(code).toBe(1);
    expect(stderr).toContain('the turn failed');
  });

  it('exits 2 on bad usage, before anything runs', async () => {
    expect((await run(['-p', 'x', '--output-format', 'xml'])).code).toBe(2);
    expect((await run(['-p', 'x', '--bogus'])).code).toBe(2);
    expect((await run(['-p', 'x', '--max-turns', '0'])).code).toBe(2);
    expect((await run(['-p', 'x', '--allowedTools', 'fs.nope'])).code).toBe(2);
    const interactive = await run([]);
    expect(interactive.code).toBe(2);
    expect(interactive.stderr).toContain('not a terminal');
  });

  it('--continue picks up the folder’s last session', async () => {
    const first = await run(['-p', 'explain src/math.ts', '--output-format', 'json']);
    const second = await run(['-p', 'explain src/format.ts', '--output-format', 'json', '--continue']);
    expect(second.code).toBe(0);
    const a = JSON.parse(first.stdout) as HeadlessResult;
    const b = JSON.parse(second.stdout) as HeadlessResult;
    expect(b.sessionId).toBe(a.sessionId);
    expect(second.stderr).toContain('continues with a new mock session');
  });

  it('--continue with no earlier session exits 2', async () => {
    const { code, stderr } = await run(['-p', 'x', '--continue']);
    expect(code).toBe(2);
    expect(stderr).toContain('no earlier session');
  });
});

describe('the exit code table (A4h.1)', () => {
  const snapshot = (status: string, error?: { code: string }) => ({ status, error }) as unknown as TurnSnapshot;

  it('maps every end of a turn to its documented code, signed-out apart from other failures', () => {
    expect(exitCodeOf(snapshot('completed'))).toBe(0);
    expect(exitCodeOf(snapshot('error', { code: 'server' }))).toBe(1);
    expect(exitCodeOf(snapshot('permission'))).toBe(3);
    expect(exitCodeOf(snapshot('error', { code: 'unauthorized' }))).toBe(4);
    expect(exitCodeOf(snapshot('max-turns'))).toBe(5);
    expect(exitCodeOf(snapshot('stopped'))).toBe(130);
  });

  it('Ctrl+C (the abort signal) ends a headless turn with 130, nothing changed', async () => {
    env ??= await testEnv();
    const controller = new AbortController();
    const io = {
      ...captureIo({ ...env.env, [envName('MOCK_SCENARIO')]: 'sendCodeMessage:loading' }, env.dir),
      signal: controller.signal,
    };
    controller.abort();
    const code = await main(['--mock', '-p', 'fix the failing test', ...ALLOW_TESTS], io);
    const root = mockRootOf(io.stderrText());
    if (root !== '') env.cleanup.push(root);
    expect(code).toBe(130);
  }, 30_000);
});
