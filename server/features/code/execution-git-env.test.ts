/** A shell's `git` in a sandbox (HOME=/tmp): the caller's identity and the project's folder as a safe directory. */
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import { SANDBOX_ENV, withGitEnv } from './execution.ts';

const who = { name: 'Ada Person', email: 'ada@example.test' };
let dir = '';
afterAll(async () => {
  if (dir !== '') await rm(dir, { recursive: true, force: true });
});

describe('withGitEnv', () => {
  it('survives the host env scrub and lets `git commit` run with HOME=/tmp', async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-gitenv-')));
    const { env, names } = withGitEnv(SANDBOX_ENV, who, dir);
    const scrubbed = new EnvPolicy({ passthrough: names }).build(env);
    expect(scrubbed['GIT_AUTHOR_EMAIL']).toBe(who.email);
    expect(scrubbed['GIT_CONFIG_VALUE_0']).toBe(dir);
    const run = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: dir,
        env: { ...scrubbed, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
        encoding: 'utf8',
      });
    run('init', '-q');
    run('commit', '-q', '--allow-empty', '-m', 'x');
    expect(run('log', '-1', '--format=%an <%ae>').trim()).toBe(`${who.name} <${who.email}>`);
  });

  it('keeps a config count the base already carries', () => {
    const { env } = withGitEnv({ GIT_CONFIG_COUNT: '2' }, who, '/work');
    expect(env['GIT_CONFIG_COUNT']).toBe('3');
    expect(env['GIT_CONFIG_KEY_2']).toBe('safe.directory');
  });
});
