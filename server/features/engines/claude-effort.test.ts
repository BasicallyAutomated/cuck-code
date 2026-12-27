/**
 * A Claude Code session honours the person's effort (2026-11-28): the message's effort reaches the `claude` process as `--effort <level>` (low, medium, high,
 * max), and a message with none leaves Claude Code at its own default. Negative control: before this, no `--effort`
 * was ever passed, so the picker did nothing on a Claude Code session.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import type { EngineEffort, EngineStart } from '@cuckcode/agent-runtime';
import { ClaudeCodeEngine, HOOK_TOKEN_VARIABLE, runSettingsArgs, type SpawnFn } from './claude-code.ts';

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** The arguments `claude` was started with for one message of the given effort. */
async function argsFor(
  effort: EngineEffort | undefined,
  ultracode?: boolean,
  mode: EngineStart['mode'] = 'ask',
): Promise<readonly string[]> {
  const home = await mkdtemp(join(tmpdir(), 'claude-effort-'));
  dirs.push(home);
  let seen: readonly string[] = [];
  // A stand-in that records the arguments and is a real process that ends at once.
  const fake: SpawnFn = (_command, args, options) => {
    seen = args;
    return spawn(process.execPath, ['-e', ''], { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
  };
  const engine = new ClaudeCodeEngine({
    binary: 'claude',
    signIns: {
      signIn: (accountId) => Promise.resolve({ kind: 'claude-config', accountId, configDir: home, homeDir: home }),
    },
    spawn: fake,
  });
  const request: EngineStart = {
    engine: 'claude-code',
    sessionId: 's1',
    root: home,
    mode,
    accountId: 'a1',
    modelId: 'claude-opus-5-5',
    ...(effort === undefined ? {} : { effort }),
    ...(ultracode === undefined ? {} : { ultracode }),
    ledger: { kind: 'session', sessionId: 's1' } as unknown as EngineStart['ledger'],
    resumeId: null,
  };
  const controller = new AbortController();
  try {
    const handle = await engine.start(request, controller.signal);
    controller.abort();
    await engine.stop(handle, { force: true }).catch(() => undefined);
  } catch {
    // The stand-in ends without Claude Code's stream: only the arguments matter here.
  }
  return seen;
}

const effortFlag = (args: readonly string[]): string | null => {
  const at = args.indexOf('--effort');
  return at === -1 ? null : (args[at + 1] ?? null);
};

describe('a Claude Code message carries the person’s effort', () => {
  it.each(['low', 'medium', 'high', 'xhigh', 'max'] as const)('%s reaches claude as --effort %s', async (effort) => {
    const args = await argsFor(effort);
    expect(args).toContain('--model'); // the stand-in really was asked to start claude
    expect(effortFlag(args)).toBe(effort);
  });

  // 2026-11-28: every Claude Code setting, Ultracode included (its own `--settings` key, per run).
  it('Ultracode on the session reaches claude as --settings {"ultracode":true}; off passes no settings', async () => {
    const on = await argsFor('xhigh', true);
    const at = on.indexOf('--settings');
    expect(at).toBeGreaterThan(-1);
    expect(JSON.parse(on[at + 1] ?? '{}')).toEqual({ ultracode: true });
    expect(await argsFor('xhigh', false)).not.toContain('--settings');
    expect(await argsFor('xhigh')).not.toContain('--settings');
  });

  // 2026-11-28: a Claude Code session's modes are Claude Code's own; Auto is its classifier, not manual mode.
  it.each([
    ['ask', 'default'],
    ['acceptEdits', 'acceptEdits'],
    ['plan', 'plan'],
    ['auto', 'auto'],
    ['bypass', 'bypassPermissions'],
  ] as const)('the %s mode reaches claude as --permission-mode %s', async (mode, flag) => {
    const args = await argsFor(undefined, undefined, mode);
    expect(args[args.indexOf('--permission-mode') + 1]).toBe(flag);
  });

  it('a message with no effort leaves Claude Code at its own default (no --effort)', async () => {
    const args = await argsFor(undefined);
    expect(args).toContain('--model');
    expect(effortFlag(args)).toBeNull();
  });

  // 2026-11-29: the delivery hooks ride in the same `--settings`, their token interpolated from the environment only.
  it('carries the delivery hooks in --settings, their token never on the command line', () => {
    expect(runSettingsArgs(false, null)).toEqual([]);
    const [flag, json = '{}'] = runSettingsArgs(true, 'http://127.0.0.1:4100/hooks');
    expect(flag).toBe('--settings');
    const settings = JSON.parse(json) as { ultracode?: boolean; hooks: Record<string, { hooks: object[] }[]> };
    expect(settings.ultracode).toBe(true);
    const hook = {
      type: 'http',
      url: 'http://127.0.0.1:4100/hooks',
      headers: { Authorization: `Bearer \${${HOOK_TOKEN_VARIABLE}}` },
      allowedEnvVars: [HOOK_TOKEN_VARIABLE],
      timeout: 10,
    };
    expect(settings.hooks['PostToolUse']).toEqual([{ matcher: '*', hooks: [hook] }]);
    expect(settings.hooks['UserPromptSubmit']).toEqual([{ hooks: [hook] }]);
  });
});
