import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkCommit, checkRange, signOffs } from './check-dco.ts';
import { REPO_ROOT } from './lib/paths.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const AUTHOR = ['-c', 'user.name=Ada Lovelace', '-c', 'user.email=ada@example.com'];
function repo(): { root: string; commit: (file: string, ...flags: string[]) => void } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dco-'));
  dirs.push(root);
  const git = (...args: string[]) => execFileSync('git', [...AUTHOR, ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(root, 'base.txt'), 'base\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'contrib');
  return {
    root,
    commit: (file, ...flags) => {
      writeFileSync(path.join(root, file), `${file}\n`);
      git('add', '-A');
      git('commit', '-q', ...flags);
    },
  };
}

describe('check:dco', () => {
  it('passes commits signed off by their author (git commit -s)', () => {
    const { root, commit } = repo();
    commit('a.txt', '-s', '-m', 'feat: a');
    commit('b.txt', '-s', '-m', 'fix: b\n\nA body.');
    expect(checkRange('main..contrib', root)).toEqual({ checked: 2, problems: [] });
  });

  it('refuses an unsigned commit, and the CLI exits 1 naming it (fixture)', () => {
    const { root, commit } = repo();
    commit('a.txt', '-s', '-m', 'feat: a');
    commit('b.txt', '-m', 'fix: b, unsigned');
    const result = checkRange('main..contrib', root);
    expect(result.checked).toBe(2);
    expect(result.problems.map((problem) => problem.reason)).toEqual(['no-sign-off']);
    const sha = execFileSync('git', ['rev-parse', 'contrib'], { cwd: root, encoding: 'utf8' }).trim();
    const cli = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts/check-dco.ts'), '--range', 'main..contrib', '--root', root],
      { encoding: 'utf8' },
    );
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain(`${sha.slice(0, 12)}  no Signed-off-by trailer`);
  });

  it("refuses a sign-off that is somebody else's", () => {
    const { root, commit } = repo();
    commit('a.txt', '-m', 'feat: a\n\nSigned-off-by: Someone Else <else@example.com>');
    expect(checkRange('main..contrib', root).problems.map((problem) => problem.reason)).toEqual([
      'sign-off-is-not-the-author',
    ]);
  });

  it('skips merge commits and reads several trailers', () => {
    expect(
      checkCommit({ sha: 'm', authorName: 'A', authorEmail: 'a@example.com', parents: 2, message: 'Merge' }),
    ).toBeNull();
    expect(signOffs('x\n\nSigned-off-by: A <a@example.com>\nsigned-off-by: B <b@example.com>\n')).toEqual([
      { name: 'A', email: 'a@example.com' },
      { name: 'B', email: 'b@example.com' },
    ]);
  });
});
