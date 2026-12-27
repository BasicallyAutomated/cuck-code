/**
 * Repro first never holds a scratch or probe file, and does not demand a repro test where the project has no test
 * runner (backlog D-permissions-04). The gate stays whole for source files in a project that has a runner.
 */
import { describe, expect, it } from 'vitest';
import { decideReproAction, isScratchPath, startRepro } from './repro-first.ts';

const record = startRepro({
  sessionId: 's',
  ownerUserId: 'u',
  task: 'fix the crash',
  base: { commit: null, from: 'head' },
  now: 0,
});
const edit = (paths: string[], hasRunner?: boolean) =>
  decideReproAction({
    record,
    readOnly: false,
    effect: 'edit',
    paths,
    ...(hasRunner === undefined ? {} : { hasRunner }),
  });

describe('repro first: scratch paths and projects without a runner', () => {
  it('holds a source file in a project with a runner', () => {
    expect(edit(['src/sum.ts']).allow).toBe(false);
    expect(edit(['src/sum.ts'], true).allow).toBe(false);
  });
  it('never holds a scratch or probe file', () => {
    for (const path of [
      '.cuckcode/scratch/probe.ts',
      'scratch/try.js',
      '/tmp/probe.py',
      '/var/tmp/x/probe.mjs',
      '/data/projects/App/.cuckcode/scratch/a/b.ts',
    ])
      expect(edit([path]).allow, path).toBe(true);
    expect(isScratchPath('src/scratchpad.ts')).toBe(false);
  });
  it('holds a source file next to a scratch one', () => {
    expect(edit(['.cuckcode/scratch/probe.ts', 'src/sum.ts']).allow).toBe(false);
  });
  it('does not hold code where the project has no test runner', () => {
    expect(edit(['src/sum.ts'], false).allow).toBe(true);
  });
});
