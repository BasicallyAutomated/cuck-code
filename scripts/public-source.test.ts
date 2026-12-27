/**
 * The published source: each release one commit on the one before, tagged, by nobody in particular; served as plain
 * files it can be cloned; a person's own version merges the next one; a published version never changes.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brand } from '../brand/brand.config.ts';
import { fileChecksum, statementsChecksum } from '../server/core/db/statements.ts';
import { publishSource } from './public-source.ts';

describe('public source', () => {
  let root: string;
  let tree: string;
  let repo: string;
  let bundle: string;
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=P', '-c', 'user.email=p@example.com', ...args], {
      cwd,
      encoding: 'utf8',
    }).trim();
  const release = (version: string, files: Readonly<Record<string, string>>) => {
    writeFileSync(path.join(tree, 'package.json'), `${JSON.stringify({ version })}\n`);
    for (const [file, text] of Object.entries(files)) writeFileSync(path.join(tree, file), text);
    return publishSource({ tree, repo, bundle, brand });
  };
  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'public-source-test-'));
    tree = path.join(root, 'tree');
    repo = path.join(root, 'source.git');
    bundle = path.join(root, 'source.bundle');
    mkdirSync(tree);
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('publishes a release, and the next one merges into a person’s own version', () => {
    // A file the tree's own .gitignore names still ships: the snapshot decides what does.
    const first = release('1.0.0', { '.gitignore': 'kept.txt\n', 'kept.txt': 'kept\n', 'app.txt': 'a\nb\nc\n' });
    expect(first.made).toBe(true);
    const own = path.join(root, 'own');
    git(root, 'clone', '-q', '-b', 'main', bundle, own);
    expect(git(own, 'ls-files').split('\n')).toEqual(['.gitignore', 'app.txt', 'kept.txt', 'package.json']);
    writeFileSync(path.join(own, 'app.txt'), 'mine\nb\nc\n');
    git(own, 'commit', '-qam', 'Mine');

    const second = release('1.1.0', { 'app.txt': 'a\nb\nc\nd\n' });
    expect(git(repo, 'rev-list', 'main').split('\n')).toEqual([second.commit, first.commit]);
    expect(git(repo, 'rev-parse', 'v1.1.0')).toBe(second.commit);
    git(own, 'pull', '-q', '--no-rebase', '--no-edit', repo, 'main');
    expect(git(own, 'show', 'HEAD:app.txt')).toBe('mine\nb\nc\nd');
    expect(git(repo, 'log', '-1', '--format=%an <%ae> %s')).toBe(
      `${brand.app.legal.entity} <noreply@${new URL(brand.app.homepage).hostname}> ${brand.app.name} 1.1.0`,
    );
  });

  it('leaves a published version as it is, and refuses to change it', () => {
    const before = git(repo, 'rev-parse', 'main');
    expect(release('1.1.0', {})).toMatchObject({ commit: before, made: false });
    expect(() => release('1.1.0', { 'app.txt': 'other\n' })).toThrow('already published');
    expect(git(repo, 'rev-parse', 'main')).toBe(before);
  });

  it('refuses a release an app of the one before would not start on, until what it recorded is listed', () => {
    const sql = '-- One way.\ncreate table a (id int);\n';
    for (const folder of ['migrations', 'server/core/db']) mkdirSync(path.join(tree, folder), { recursive: true });
    release('1.2.0', { 'migrations/0001_a.sql': sql });
    const other = { 'migrations/0001_a.sql': '-- Another.\ncreate table a (id int);\n' };
    expect(() => release('1.3.0', other)).toThrow('migrations/0001_a.sql changed');
    const listed = { 'server/core/db/published-checksums.ts': `${fileChecksum(sql)} ${statementsChecksum(sql)}\n` };
    expect(() => release('1.3.0', { ...listed, 'migrations/0001_a.sql': 'create table a (id text);\n' })).toThrow(
      'migrations/0001_a.sql changed',
    );
    expect(release('1.3.0', { ...other, ...listed }).made).toBe(true);
  });

  it('checks a migration in any folder: a module may keep a second set beside `migrations`', () => {
    mkdirSync(path.join(tree, 'local-migrations'), { recursive: true });
    release('1.4.0', { 'local-migrations/0001_b.sql': '-- One way.\ncreate table b (id int);\n' });
    expect(() => release('1.5.0', { 'local-migrations/0001_b.sql': 'create table b (id int);\n' })).toThrow(
      'local-migrations/0001_b.sql changed',
    );
  });
});
