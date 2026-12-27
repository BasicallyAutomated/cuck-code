import { describe, expect, it } from 'vitest';
import { filesNamedIn, splitFeatureWork } from '../../../../packages/agent-runtime/src/supervisor/split.ts';

describe('the supervisor’s split of a feature’s work (A4g.9)', () => {
  it('reads the project paths a task names, once each, never a URL, a version or a path leaving the project', () => {
    expect(
      filesNamedIn(
        'Change `src/a.ts` and ./server/b.ts (then src/a.ts again); see https://x.dev/y.ts, v1.2.3 and ../etc/passwd.txt',
      ),
    ).toEqual(['src/a.ts', 'server/b.ts']);
  });

  it('makes one part per agent that changes code, with its feature', () => {
    expect(
      splitFeatureWork('lane:1', [
        { agentId: 'a', role: 'coder', task: 'Fix feature.ts' },
        { agentId: 'x', role: 'explorer', task: 'Read feature.ts' },
        { agentId: 'b', role: 'coder', task: 'Extend feature.ts and util.ts' },
        { agentId: 'a', role: 'coder', task: 'again' },
      ]),
    ).toEqual([
      { agentId: 'a', featureId: 'lane:1', files: ['feature.ts'] },
      { agentId: 'b', featureId: 'lane:1', files: ['feature.ts', 'util.ts'] },
    ]);
  });
});
