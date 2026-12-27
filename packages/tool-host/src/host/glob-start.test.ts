/**
 * `fs.glob` walks only the folder its pattern's matches lie under (2026-12-01: the plan lookup's `.cuckcode/plans/*.md`
 * walked the whole project, `.git`, every worktree and `node_modules` included, into the 30 s tool timeout, so
 * `GET /v1/code/sessions/:id/plan` answered `{"plan":null}` after 32 s), and finds exactly what the whole walk did:
 * a hidden, gitignored or `.git` level it would not enter still yields nothing.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { globToRegExp, literalDirOf } from '../lib/glob.ts';
import { createMemoryToolHost } from '../memory/index.ts';

const FILES = {
  '.cuckcode/plans/a.md': 'a',
  '.cuckcode/plans/b.md': 'b',
  '.cuckcode/plans/notes.txt': 'n',
  '.cuckcode/worktrees/w1/src/x.ts': 'x',
  '.cuckcode/worktrees/w1/node_modules/dep/index.js': 'd',
  'node_modules/big/index.js': 'b',
  'src/app.ts': 'app',
  'src/deep/more.ts': 'more',
  'build/out.js': 'o',
  '.gitignore': 'build/\n',
};

function hostWithReads() {
  const host = createMemoryToolHost({ files: FILES });
  const read: string[] = [];
  const readDir = host.fs.readDir.bind(host.fs);
  host.fs.readDir = (rel: string) => {
    read.push(rel);
    return readDir(rel);
  };
  return { host, read };
}

async function glob(
  host: ReturnType<typeof createMemoryToolHost>,
  input: { pattern: string; includeHidden?: boolean; respectGitignore?: boolean },
): Promise<readonly string[]> {
  const result = await host.call({ id: '1', tool: 'fs.glob', input });
  if (!result.ok) throw new Error(result.error.message);
  return (result.output as { paths: readonly string[] }).paths;
}

describe('fs.glob starts at the pattern’s literal folder', () => {
  it('a plan lookup reads only the plans folder, and finds the plans', async () => {
    const { host, read } = hostWithReads();
    const paths = await glob(host, { pattern: '.cuckcode/plans/*.md', includeHidden: true, respectGitignore: false });
    expect(paths).toEqual(['.cuckcode/plans/a.md', '.cuckcode/plans/b.md']);
    // Never the project's top, the worktrees or node_modules.
    expect(read).toEqual(['.cuckcode/plans']);
  });

  it('finds what the whole walk would: a level it would not enter yields nothing', async () => {
    const { host } = hostWithReads();
    // Hidden and not asked for: the whole walk skips `.cuckcode`.
    expect(await glob(host, { pattern: '.cuckcode/plans/*.md' })).toEqual([]);
    // Gitignored (`build/`) while the ignores are respected; found when they are not.
    expect(await glob(host, { pattern: 'build/*.js' })).toEqual([]);
    expect(await glob(host, { pattern: 'build/*.js', respectGitignore: false })).toEqual(['build/out.js']);
    // Not there.
    expect(await glob(host, { pattern: 'missing/*.md' })).toEqual([]);
    // No literal folder: the whole walk, as before.
    expect(await glob(host, { pattern: '**/*.ts' })).toEqual(['src/app.ts', 'src/deep/more.ts']);
    expect(await glob(host, { pattern: 'src/**/*.ts' })).toEqual(['src/app.ts', 'src/deep/more.ts']);
  });

  it('every path a pattern matches lies under its literal folder (property)', () => {
    const segment = fc.oneof(
      fc.constantFrom('a', 'b', 'src', '.hidden', '*', '**', '?', '[ab]', '{a,b}', 'x*', '{a/b,c}', '.', '..', ''),
      fc.stringMatching(/^[a-z.*?]{1,4}$/),
    );
    const pattern = fc.array(segment, { minLength: 1, maxLength: 5 }).map((parts) => parts.join('/'));
    const path = fc
      .array(fc.constantFrom('a', 'b', 'src', '.hidden', 'x', 'xa', 'c', 'ab'), { minLength: 1, maxLength: 6 })
      .map((parts) => parts.join('/'));
    fc.assert(
      fc.property(pattern, path, (p, candidate) => {
        if (!globToRegExp(p).test(candidate)) return;
        const dir = literalDirOf(p);
        expect(dir === '' || candidate.startsWith(`${dir}/`)).toBe(true);
      }),
      { numRuns: 2000 },
    );
    // And matching paths built from the pattern itself (so the property is not vacuous).
    expect(literalDirOf('.cuckcode/plans/*.md')).toBe('.cuckcode/plans');
    expect(literalDirOf('./a/b/c.md')).toBe('a/b');
    expect(literalDirOf('*.md')).toBe('');
    expect(literalDirOf('a/{b,c}/d.md')).toBe('a');
  });
});
