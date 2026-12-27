/**
 * A project walk sees the project as git does (2026-12-02: the repo map's 2,000 paths filled up inside
 * `.cuckcode/worktrees`, and every project-wide glob and grep walked those trees): the repository's
 * `.git/info/exclude` applies with the ignores, and a folder holding a `.git` entry below a checkout's root (a linked
 * worktree, a nested clone) is not entered. A listing still shows it, and a walk started inside it still works.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../memory/index.ts';

const FILES = {
  '.git/HEAD': 'ref: refs/heads/main\n',
  '.git/info/exclude':
    '# git ls-files --others --exclude-from=.git/info/exclude\n/.cuckcode/worktrees/\n/.cuckcode/scratch/\n',
  '.cuckcode/knowledge/k.md': 'knowledge',
  '.cuckcode/scratch/s.ts': 'needle in scratch',
  '.cuckcode/worktrees/w1/.git': 'gitdir: /repo/.git/worktrees/w1\n',
  '.cuckcode/worktrees/w1/src/x.ts': 'needle in a tree',
  'vendor/clone/.git/HEAD': 'ref: refs/heads/main\n',
  'vendor/clone/lib.ts': 'needle in a clone',
  'src/a.ts': 'needle',
};

type Host = ReturnType<typeof createMemoryToolHost>;

function hostWithReads(files: Readonly<Record<string, string>> = FILES) {
  const host = createMemoryToolHost({ files });
  const read: string[] = [];
  const readDir = host.fs.readDir.bind(host.fs);
  host.fs.readDir = (rel: string) => {
    read.push(rel);
    return readDir(rel);
  };
  return { host, read };
}

async function call(host: Host, tool: 'fs.glob' | 'fs.grep' | 'fs.list', input: unknown): Promise<unknown> {
  const result = await host.call({ id: '1', tool, input });
  if (!result.ok) throw new Error(result.error.message);
  return result.output;
}

const glob = async (host: Host, input: Record<string, unknown>): Promise<readonly string[]> =>
  ((await call(host, 'fs.glob', input)) as { paths: readonly string[] }).paths;

describe('a project walk skips other checkouts and the repository’s excludes', () => {
  it('a whole-project glob never enters a worktree, a nested clone or an excluded folder', async () => {
    const { host, read } = hostWithReads();
    expect(await glob(host, { pattern: '**/*', includeHidden: true })).toEqual([
      '.cuckcode/knowledge/k.md',
      'src/a.ts',
    ]);
    // The trees are looked at (one read, to see the `.git`) and never walked.
    expect(read.filter((dir) => dir.startsWith('.cuckcode/worktrees/w1/') || dir.startsWith('vendor/clone/'))).toEqual(
      [],
    );
  });

  it('without the ignores the excluded folder is walked, the other checkouts still are not', async () => {
    const { host } = hostWithReads();
    expect(await glob(host, { pattern: '**/*.ts', includeHidden: true, respectGitignore: false })).toEqual([
      '.cuckcode/scratch/s.ts',
      'src/a.ts',
    ]);
  });

  it('a project-wide grep finds only the project’s own files', async () => {
    const { host } = hostWithReads();
    const output = (await call(host, 'fs.grep', { pattern: 'needle', includeHidden: true })) as {
      matches: readonly { path: string }[];
    };
    expect([...new Set(output.matches.map((match) => match.path))]).toEqual(['src/a.ts']);
  });

  it('a pattern naming a path inside another checkout finds what the whole walk finds; a walk from inside works', async () => {
    const { host } = hostWithReads();
    expect(await glob(host, { pattern: 'vendor/clone/*.ts' })).toEqual([]);
    expect(await glob(host, { pattern: '*.ts', path: 'vendor/clone' })).toEqual(['vendor/clone/lib.ts']);
  });

  it('a listing still shows what is inside another checkout', async () => {
    const { host } = hostWithReads();
    const output = (await call(host, 'fs.list', { path: 'vendor', depth: 2 })) as {
      entries: readonly { path: string }[];
    };
    expect(output.entries.map((entry) => entry.path)).toContain('vendor/clone/lib.ts');
  });

  it('a root that is no checkout walks into the clones it holds', async () => {
    const { host } = hostWithReads({ 'a/.git/HEAD': 'ref: x\n', 'a/lib.ts': 'x', 'b/main.ts': 'y' });
    expect(await glob(host, { pattern: '**/*.ts' })).toEqual(['a/lib.ts', 'b/main.ts']);
  });
});
