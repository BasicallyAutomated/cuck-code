/**
 * `fs.glob` walks no deeper than its pattern reaches (2026-12-02: the Progress board's `LEDGER.md` walked the whole
 * project, 433,879 entries with every worktree and `node_modules`, every 15 s, against the 30 s tool timeout): a
 * pattern without `**` stops at its own segment count, and finds exactly what the unlimited walk found.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { globDepthOf, globToRegExp } from '../lib/glob.ts';
import { createMemoryToolHost } from '../memory/index.ts';

const FILES = {
  'LEDGER.md': 'plan',
  'README.md': 'r',
  '.cuckcode/plans/a.ledger.md': 'a',
  '.cuckcode/worktrees/w1/LEDGER.md': 'other tree',
  '.cuckcode/worktrees/w1/src/x.ts': 'x',
  'node_modules/big/LEDGER.md': 'b',
  'src/app.ts': 'app',
  'src/deep/more.ts': 'more',
  'src/deep/er/most.ts': 'most',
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

async function glob(host: ReturnType<typeof createMemoryToolHost>, pattern: string): Promise<readonly string[]> {
  const result = await host.call({
    id: '1',
    tool: 'fs.glob',
    input: { pattern, includeHidden: true, respectGitignore: false },
  });
  if (!result.ok) throw new Error(result.error.message);
  return (result.output as { paths: readonly string[] }).paths;
}

describe('fs.glob stops at the pattern’s depth', () => {
  it('a root file is one read of the root folder, never a walk', async () => {
    const { host, read } = hostWithReads();
    expect(await glob(host, 'LEDGER.md')).toEqual(['LEDGER.md']);
    expect(read).toEqual(['.']);
  });

  it('a pattern with folder wildcards reads only the levels it names', async () => {
    const { host, read } = hostWithReads();
    expect(await glob(host, 'src/*/*.ts')).toEqual(['src/deep/more.ts']);
    expect(read).toEqual(['src', 'src/deep']);
  });

  it('`**` still walks every level', async () => {
    const { host } = hostWithReads();
    expect(await glob(host, 'src/**/*.ts')).toEqual(['src/app.ts', 'src/deep/er/most.ts', 'src/deep/more.ts']);
  });

  it('the depth a pattern reaches', () => {
    expect(globDepthOf('LEDGER.md')).toBe(1);
    expect(globDepthOf('./LEDGER.md')).toBe(1);
    expect(globDepthOf('.cuckcode/plans/*.ledger.md')).toBe(1);
    expect(globDepthOf('src/*/x.ts')).toBe(2);
    expect(globDepthOf('*/*/*.md')).toBe(3);
    expect(globDepthOf('**/*.ts')).toBeUndefined();
    expect(globDepthOf('src/**')).toBeUndefined();
    expect(globDepthOf('{a/b,c}.md')).toBeUndefined();
  });

  it('finds what matching every file finds (property)', async () => {
    const all = Object.keys(FILES);
    const segment = fc.constantFrom(
      '*',
      '?*',
      'src',
      'deep',
      '*.ts',
      '*.md',
      'LEDGER.md',
      '{a,src}',
      '[sd]*',
      '.cuckcode',
    );
    const pattern = fc.array(segment, { minLength: 1, maxLength: 4 }).map((parts) => parts.join('/'));
    await fc.assert(
      fc.asyncProperty(pattern, async (p) => {
        const { host } = hostWithReads();
        const regex = globToRegExp(p);
        expect(await glob(host, p)).toEqual(all.filter((path) => regex.test(path)).sort());
      }),
      { numRuns: 300 },
    );
  });
});
