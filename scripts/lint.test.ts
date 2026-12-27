import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { LINT_PARTS, OWN_PARTS, partOf, plan } from './lint.ts';
import { REPO_ROOT } from './lib/paths.ts';

const eslintArgs = (argv: readonly string[]): string[] => argv.slice(2);

describe('lint: the parts', () => {
  it('are src, packages, server and the rest, the rest ignoring exactly the other three', () => {
    expect(LINT_PARTS.map((part) => part.name)).toEqual(['src', 'packages', 'server', 'rest']);
    const rest = LINT_PARTS.find((part) => part.name === 'rest');
    expect(rest?.args).toEqual(['.', ...OWN_PARTS.flatMap((dir) => ['--ignore-pattern', `${dir}/**`])]);
    for (const dir of OWN_PARTS) expect(LINT_PARTS.find((part) => part.name === dir)?.args).toEqual([dir]);
  });

  it('put every tracked file in exactly one part (a partition of `eslint .`)', () => {
    const listed = spawnSync('git', ['ls-files'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
    const files = listed.status === 0 ? listed.stdout.split('\n').filter((file) => file !== '') : [];
    // A tree that is not a git checkout (check:generators' copies) has nothing to list; the fixture below still runs.
    for (const file of [...files, 'src/a.ts', 'packages/ui/src/b.tsx', 'server/c.ts', 'scripts/d.ts', 'srcx/e.ts']) {
      const owners = OWN_PARTS.filter((dir) => file.startsWith(`${dir}/`));
      expect(owners.length, file).toBeLessThanOrEqual(1);
      expect(partOf(file), file).toBe(owners[0] ?? 'rest');
    }
    expect(partOf('srcx/e.ts')).toBe('rest');
  });
});

describe('lint: plan', () => {
  it('runs every part with --max-warnings=0 and the heap, one after the other', () => {
    const runs = plan([]).runs;
    expect(runs.map((run) => run.name)).toEqual(['src', 'packages', 'server', 'rest']);
    for (const run of runs) {
      expect(run.argv[0]).toBe('--max-old-space-size=8192');
      expect(run.argv[1]).toBe('node_modules/eslint/bin/eslint.js');
      expect(run.argv.at(-1)).toBe('--max-warnings=0');
    }
  });

  it('--part picks parts; options go to every part; --cache gets one cache per part', () => {
    const runs = plan(['--part', 'server,rest', '--fix', '--format', 'json', '--cache']).runs;
    expect(runs.map((run) => run.name)).toEqual(['server', 'rest']);
    expect(eslintArgs(runs[0]?.argv ?? [])).toEqual([
      'server',
      '--cache-location',
      'node_modules/.cache/eslint/server/',
      '--fix',
      '--format',
      'json',
      '--cache',
      '--max-warnings=0',
    ]);
  });

  it('a path argument runs ESLint once over exactly that path', () => {
    const runs = plan(['src/app/x.ts', '--fix']).runs;
    expect(runs).toHaveLength(1);
    expect(eslintArgs(runs[0]?.argv ?? [])).toEqual(['src/app/x.ts', '--fix', '--max-warnings=0']);
  });

  it('refuses an unknown part, and a part with paths', () => {
    expect(() => plan(['--part', 'docs'])).toThrow(/no part 'docs'/);
    expect(() => plan(['--part', 'src', 'src/x.ts'])).toThrow(/cannot be combined/);
  });
});
