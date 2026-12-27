/**
 * git with nothing of the repository's executed (./git-safety.ts): the values a named program key is set to, the
 * environment form of command-line config (counted after any already there, a key holding `=` kept whole), and on a
 * real repository every program its config names is found and neutralised: a planted fsmonitor, hook, filter (clean
 * and process), diff textconv, a driver's and `diff.external`'s external command never run.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gitConfigEnv, neutralGitEnv, neutralGitSpawn, neutralValueOf } from './git-safety.ts';

const suite = process.platform === 'linux' ? describe : describe.skip;
const ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: tmpdir(),
  GIT_AUTHOR_NAME: 'a',
  GIT_AUTHOR_EMAIL: 'a@b',
  GIT_COMMITTER_NAME: 'a',
  GIT_COMMITTER_EMAIL: 'a@b',
};

describe('the neutral values and the environment form', () => {
  it('sets each named program to a harmless one or none', () => {
    expect(neutralValueOf('filter.evil.clean')).toBe('cat');
    expect(neutralValueOf('filter.evil.smudge')).toBe('cat');
    expect(neutralValueOf('filter.evil.process')).toBe('');
    expect(neutralValueOf('diff.evil.textconv')).toBe('cat');
    expect(neutralValueOf('diff.evil.command')).toBe('true');
    expect(neutralValueOf('diff.external')).toBe('true');
    expect(neutralValueOf('merge.evil.driver')).toBe('');
    expect(neutralValueOf('pager.log')).toBe('false');
  });

  it('counts after the config already in the environment, and keeps a key holding = whole', () => {
    expect(gitConfigEnv([['filter.a=b.clean', 'cat']], { GIT_CONFIG_COUNT: '2' })).toEqual({
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_2: 'filter.a=b.clean',
      GIT_CONFIG_VALUE_2: 'cat',
    });
  });
});

suite('on a repository planted with programs', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'cc-git-safety-'));
  const marks = path.join(root, 'marks');
  const repo = path.join(root, 'repo');
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: ENV }).toString();
  const mark = (name: string) => `touch '${marks}/${name}'`;

  it('finds every program its config names and runs none of them', async () => {
    mkdirSync(marks);
    mkdirSync(repo);
    git('init', '-q', '--initial-branch=main');
    writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    git('config', 'core.fsmonitor', `${mark('fsmonitor')}; false`);
    git('config', 'filter.evil.clean', `${mark('clean')}; cat`);
    git('config', 'filter.evil.process', mark('process'));
    git('config', 'diff.evil.textconv', `${mark('textconv')}; cat`);
    git('config', 'diff.ext.command', mark('external'));
    git('config', 'diff.external', mark('diff-external'));
    mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
    writeFileSync(path.join(repo, '.git', 'hooks', 'post-commit'), `#!/bin/sh\n${mark('post-commit')}\n`);
    chmodSync(path.join(repo, '.git', 'hooks', 'post-commit'), 0o755);
    writeFileSync(path.join(repo, '.gitattributes'), 'a.txt filter=evil diff=evil\nb.txt diff=ext\n');
    writeFileSync(path.join(repo, 'a.txt'), 'hi\nchanged\n');
    writeFileSync(path.join(repo, 'b.txt'), 'b\n');

    const extra = await neutralGitEnv('git', repo, ENV);
    const keys = Object.entries(extra)
      .filter(([name]) => name.startsWith('GIT_CONFIG_KEY_'))
      .map(([, key]) => key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'core.fsmonitor',
        'core.hooksPath',
        'filter.evil.clean',
        'filter.evil.process',
        'diff.evil.textconv',
        'diff.ext.command',
        'diff.external',
      ]),
    );
    const spawn = neutralGitSpawn(repo);
    const run = (...argv: string[]) =>
      spawn(argv, { env: ENV, signal: new AbortController().signal, maxOutputBytes: 1 << 20 });
    expect((await run('status', '--porcelain')).code).toBe(0);
    expect((await run('diff')).code).toBe(0);
    expect((await run('add', '-A')).code).toBe(0);
    expect((await run('commit', '-qm', 'next')).code).toBe(0);
    expect(readdirSync(marks)).toEqual([]);
    // The negative control: the same status and commit through plain git run what was planted (the process filter
    // taken out first: a planted one that is no filter fails plain git outright).
    git('config', '--unset', 'filter.evil.process');
    writeFileSync(path.join(repo, 'a.txt'), 'hi\nagain\n');
    git('status', '--porcelain');
    git('commit', '-qam', 'plain');
    expect(readdirSync(marks)).toEqual(expect.arrayContaining(['fsmonitor', 'post-commit']));
  });
});
