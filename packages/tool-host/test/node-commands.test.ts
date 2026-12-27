/**
 * The Node host's commands on every platform, Windows included: exit codes and streams, the working folder, stdin,
 * the scrubbed environment, and the three ways a command is stopped (output limit, timeout, cancel), each of which
 * must take the command's whole process tree with it.
 *
 * The conformance suite states these with POSIX shell commands (`sleep`, `printenv`, `cat`, `yes`, `pwd`, `1>&2`:
 * the in-memory host's vocabulary), so on Windows, where the Node host runs `cmd.exe /d /s /c`, it skips those cases
 * by name (`posixShell: false`, ../conformance/node.test.ts). Here every command is `node <script>`, a script the
 * test writes into the project first, which reads the same under /bin/sh and cmd.exe: the rq windows shard runs this
 * file on the Windows PC (docs/ci-shards.md), the Linux shards run it too.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CallEvent, ToolName, ToolOutput, ToolResult } from '../src/protocol/index.ts';
import { nodeFactory } from '../conformance/factories.ts';
import { standardFixture, TEST_COMMAND } from '../conformance/fixture.ts';
import type { HostSettings, HostUnderTest } from '../conformance/suite.ts';

const live: HostUnderTest[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((target) => target.cleanup()));
}, 60_000);

async function make(settings: Partial<HostSettings> = {}): Promise<HostUnderTest> {
  const target = await nodeFactory(standardFixture(), {
    mode: 'bypass',
    allowBypass: true,
    testCommand: TEST_COMMAND,
    ...settings,
  });
  live.push(target);
  return target;
}

let counter = 0;
function call<T extends ToolName>(
  target: HostUnderTest,
  tool: T,
  input: unknown,
  context: { readonly signal?: AbortSignal; readonly onEvent?: (event: CallEvent) => void } = {},
): Promise<ToolResult<T>> {
  counter += 1;
  return target.host.call({ id: `n${String(counter)}`, tool, input }, context);
}

async function ok<T extends ToolName>(target: HostUnderTest, tool: T, input: unknown): Promise<ToolOutput<T>> {
  const result = await call(target, tool, input);
  if (!result.ok) throw new Error(`${tool} failed: ${result.error.code} ${result.error.message}`);
  return result.output;
}

/** Writes `scripts/<name>.cjs` into the project and answers the command that runs it. */
async function script(target: HostUnderTest, name: string, source: string): Promise<string> {
  await ok(target, 'fs.write', { path: `scripts/${name}.cjs`, content: source });
  return `node scripts/${name}.cjs`;
}

/** A command that starts a child, which writes `late.txt` into the project after `ms` unless it was stopped. */
async function treeScript(target: HostUnderTest, ms: number): Promise<string> {
  await ok(target, 'fs.write', {
    path: 'scripts/late.cjs',
    content: `setTimeout(() => require('fs').writeFileSync('late.txt', 'too late'), ${String(ms)});\n`,
  });
  return script(
    target,
    'tree',
    [
      "const { spawn } = require('child_process');",
      "spawn(process.execPath, ['scripts/late.cjs'], { stdio: 'inherit' });",
      "process.stdout.write('started\\n');",
      'setTimeout(() => {}, 30000);',
      '',
    ].join('\n'),
  );
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe(`the Node host's commands (${process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'})`, () => {
  it('runs a command, streams its output and reports its exit', async () => {
    const target = await make();
    const command = await script(
      target,
      'exit3',
      "process.stdout.write('hello\\n'); process.stderr.write('oops\\n'); process.exitCode = 3;\n",
    );
    const events: CallEvent[] = [];
    const result = await call(target, 'cmd.run', { command }, { onEvent: (event) => events.push(event) });
    if (!result.ok) throw new Error(result.error.code);
    expect(result.output).toMatchObject({
      exitCode: 3,
      termination: 'exit',
      stdout: 'hello\n',
      stderr: 'oops\n',
      truncated: false,
    });
    expect(events).toEqual(
      expect.arrayContaining([
        { kind: 'output', stream: 'stdout', data: 'hello\n' },
        { kind: 'output', stream: 'stderr', data: 'oops\n' },
      ]),
    );
  });

  it('runs in a directory inside the root', async () => {
    const target = await make();
    await script(target, 'cwd', 'process.stdout.write(process.cwd());\n');
    const result = await ok(target, 'cmd.run', { command: 'node ../scripts/cwd.cjs', cwd: 'sub' });
    expect(result.stdout).toBe(path.join(target.rootAbsolute, 'sub'));
  });

  it('passes stdin', async () => {
    const target = await make();
    const command = await script(target, 'cat', 'process.stdin.pipe(process.stdout);\n');
    expect((await ok(target, 'cmd.run', { command, stdin: 'piped\n' })).stdout).toBe('piped\n');
  });

  it('scrubs the environment: secrets never reach a command, the path and asked-for variables do', async () => {
    const target = await make({ hostEnv: { SECRET_TOKEN: 'abc123', MY_API_KEY: 'k', HARMLESS_SETTING: 'x' } });
    const command = await script(
      target,
      'env',
      "const name = process.argv[2]; process.stdout.write(process.env[name] === undefined ? '<unset>' : process.env[name]);\n",
    );
    const env = async (name: string, extra?: Record<string, string>) =>
      (await ok(target, 'cmd.run', { command: `${command} ${name}`, ...(extra ? { env: extra } : {}) })).stdout;
    expect(await env('SECRET_TOKEN')).toBe('<unset>');
    expect(await env('MY_API_KEY')).toBe('<unset>');
    expect(await env('HARMLESS_SETTING')).toBe('<unset>');
    expect(await env('GITHUB_TOKEN', { GITHUB_TOKEN: 'ghp_x', COLOR: 'blue' })).toBe('<unset>');
    expect(await env('COLOR', { COLOR: 'blue' })).toBe('blue');
    expect(await env('GIT_TERMINAL_PROMPT')).toBe('0');
    // The command found `node` on the path, so the path itself reached it.
    expect((await env('PATH')).length).toBeGreaterThan(1);
  });

  it('stops a command at the output limit, and its child with it', async () => {
    const target = await make({ limits: { maxOutputBytes: 10_000 } });
    await treeScript(target, 1500);
    const command = await script(
      target,
      'yes',
      [
        "require('child_process').spawn(process.execPath, ['scripts/late.cjs'], { stdio: 'ignore' });",
        "setInterval(() => process.stdout.write('y'.repeat(4096)), 5);",
        '',
      ].join('\n'),
    );
    const started = Date.now();
    const result = await ok(target, 'cmd.run', { command });
    expect(result).toMatchObject({ termination: 'output_limit', truncated: true, exitCode: null });
    expect(result.stdout.length).toBeLessThanOrEqual(10_000);
    expect(Date.now() - started).toBeLessThan(10_000);
    await wait(2500);
    expect(existsSync(path.join(target.rootAbsolute, 'late.txt'))).toBe(false);
  });

  it('stops a command at its timeout, and its child with it', async () => {
    const target = await make();
    const command = await treeScript(target, 1500);
    const started = Date.now();
    const result = await ok(target, 'cmd.run', { command, timeoutMs: 500 });
    expect(result).toMatchObject({ termination: 'timeout', exitCode: null });
    expect(Date.now() - started).toBeLessThan(4_000);
    await wait(2500);
    expect(existsSync(path.join(target.rootAbsolute, 'late.txt'))).toBe(false);
  });

  it('cancels a running command, and its child with it', async () => {
    const target = await make();
    const command = await treeScript(target, 1500);
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 500);
    const started = Date.now();
    const result = await call(target, 'cmd.run', { command }, { signal: controller.signal });
    expect(result.ok && result.output.termination).toBe('cancelled');
    expect(Date.now() - started).toBeLessThan(4_000);
    await wait(2500);
    expect(existsSync(path.join(target.rootAbsolute, 'late.txt'))).toBe(false);
  });

  it('negative control: a child left running does write late.txt', async () => {
    const target = await make();
    await treeScript(target, 300);
    const command = await script(
      target,
      'detach',
      "require('child_process').spawn(process.execPath, ['scripts/late.cjs'], { stdio: 'ignore', detached: true }).unref();\n",
    );
    await ok(target, 'cmd.run', { command });
    await wait(1500);
    expect(existsSync(path.join(target.rootAbsolute, 'late.txt'))).toBe(true);
  });
});
