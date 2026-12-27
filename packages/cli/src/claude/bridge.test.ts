/**
 * The CLI's half of switching between the app and Claude Code (2026-11-20): `claude setup` writes the project's
 * own Claude Code settings (the memory hook, the app's MCP server) and keeps what is there; the hook answers the memory
 * block as Claude Code's hook output and stays silent in the app's own engine runs; `--resume` reopens one of the
 * app's sessions under the folder the app names, and never as another account.
 */
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMAND, envName } from '../brand.ts';
import { EXIT } from '../exit.ts';
import { isEngineRun, sessionStartInputOf, sessionStartOutput } from './hook.ts';
import { parseClaudeArgs } from './index.ts';
import { launchClaude, type ClaudeAccount } from './launcher.ts';
import { SESSION_END_HOOK, SESSION_START_HOOK, setupClaudeProject } from './setup.ts';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claude-bridge-cli-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const json = async (file: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;

describe('claude setup', () => {
  it('writes the hook and the MCP server once, keeping what the project had', async () => {
    const folder = path.join(dir, 'project');
    await mkdir(path.join(folder, '.claude'), { recursive: true });
    await writeFile(
      path.join(folder, '.claude', 'settings.json'),
      JSON.stringify({
        permissions: { allow: ['Bash(ls)'] },
        hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] },
      }),
    );
    await writeFile(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
    expect(await setupClaudeProject(folder, 'p-1')).toEqual({
      wrote: [path.join('.claude', 'settings.local.json'), '.mcp.json'],
      skipped: [],
    });
    // The shared settings are the project's: untouched (the hooks name the person's project, so they are local).
    const shared = await json(path.join(folder, '.claude', 'settings.json'));
    expect(shared).toEqual({
      permissions: { allow: ['Bash(ls)'] },
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] },
    });
    const hooks = (await json(path.join(folder, '.claude', 'settings.local.json')))['hooks'] as Record<
      string,
      unknown[]
    >;
    expect(JSON.stringify(hooks['SessionStart'])).toContain(`${SESSION_START_HOOK} --project p-1`);
    expect(JSON.stringify(hooks['SessionEnd'])).toContain(`${SESSION_END_HOOK} --project p-1`);
    const mcp = (await json(path.join(folder, '.mcp.json')))['mcpServers'] as Record<string, unknown>;
    expect(mcp['other']).toEqual({ command: 'x' });
    expect(mcp[COMMAND]).toEqual({ type: 'stdio', command: COMMAND, args: ['mcp', '--project', 'p-1'] });
    // Again: nothing to write.
    expect(await setupClaudeProject(folder, 'p-1')).toEqual({ wrote: [], skipped: [] });
  });

  it('leaves a file that is not JSON alone, and names it', async () => {
    const folder = path.join(dir, 'broken');
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, '.mcp.json'), '{ not json');
    const result = await setupClaudeProject(folder);
    expect(result.skipped).toEqual(['.mcp.json']);
    expect(await readFile(path.join(folder, '.mcp.json'), 'utf8')).toBe('{ not json');
  });
});

describe('the SessionStart hook', () => {
  it('answers the block as Claude Code’s hook output, and nothing without one', () => {
    expect(sessionStartInputOf('{"cwd":"/w","session_id":"s","transcript_path":"/t/s.jsonl"}')).toEqual({
      cwd: '/w',
      sessionId: 's',
      transcriptPath: '/t/s.jsonl',
    });
    expect(sessionStartInputOf('nope')).toEqual({ cwd: null, sessionId: null, transcriptPath: null });
    expect(JSON.parse(sessionStartOutput('memory') ?? '')).toEqual({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'memory' },
    });
    expect(sessionStartOutput(null)).toBeNull();
    expect(isEngineRun({ [envName('ENGINE_RUN')]: '1' })).toBe(true);
    expect(isEngineRun({})).toBe(false);
  });

  it('parses resume, setup and the hook', () => {
    expect(parseClaudeArgs(['--resume', 's-1', '--', '-p', 'x'])).toMatchObject({
      action: 'launch',
      resume: 's-1',
      passthrough: ['-p', 'x'],
    });
    expect(parseClaudeArgs(['setup', '--project', 'p'])).toMatchObject({ action: 'setup', project: 'p' });
    expect(parseClaudeArgs(['hook', 'session-start', '--project', 'p'])).toMatchObject({
      action: 'hook',
      hook: 'session-start',
      project: 'p',
    });
    expect(() => parseClaudeArgs(['hook', 'stop'])).toThrow();
    expect(() => parseClaudeArgs(['--resume', 's', '--project', 'p'])).toThrow();
  });
});

describe('claude --resume', () => {
  const account: ClaudeAccount = { id: 'acct-1', label: 'Mine', kind: 'claude-subscription' };
  const spawned: { args: readonly string[]; options: SpawnOptions }[] = [];
  const spawn = (_command: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    spawned.push({ args, options });
    const child = new EventEmitter() as ChildProcess;
    setImmediate(() => child.emit('exit', 0));
    return child;
  };
  const deps = (assigned: ClaudeAccount) => ({
    env: { ANTHROPIC_API_KEY: 'planted' },
    configDir: path.join(dir, 'cli-config'),
    assignment: () => Promise.resolve(assigned),
    openKey: () => Promise.reject(new Error('no key')),
    stdout: { write: () => true },
    spawn,
  });

  it('reopens the Claude Code session under the folder the app names, in the project folder', async () => {
    const folder = path.join(dir, 'engine-accounts', 'acct-1', 'config');
    const code = await launchClaude(
      {
        projectId: 'p',
        cwd: dir,
        args: ['--resume', 'engine-session-1'],
        folder,
        resume: { sessionId: 's-1', accountId: 'acct-1' },
      },
      deps(account),
    );
    expect(code).toBe(EXIT.ok);
    expect(spawned.at(-1)?.args).toEqual(['--resume', 'engine-session-1']);
    expect(spawned.at(-1)?.options.cwd).toBe(dir);
    const env = spawned.at(-1)?.options.env ?? {};
    expect(env['CLAUDE_CONFIG_DIR']).toBe(folder);
    expect(env['ANTHROPIC_API_KEY']).toBeUndefined();
  });

  it('never reopens it as another account', async () => {
    const before = spawned.length;
    await expect(
      launchClaude(
        { projectId: 'p', cwd: dir, args: [], resume: { sessionId: 's-1', accountId: 'acct-OTHER' } },
        deps(account),
      ),
    ).rejects.toThrow(/another account/);
    expect(spawned.length).toBe(before);
  });
});
