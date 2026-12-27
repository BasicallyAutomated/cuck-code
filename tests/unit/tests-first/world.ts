/** A scripted world for the tests-first proofs: files, a fake runner whose answer depends on the source, a clock. */
import { createHash } from 'node:crypto';
import type { TestRunResult } from '@cuckcode/agent-runtime';
import type { TestsFirstPorts } from '../../../server/features/tests-first/service.ts';

export interface World extends TestsFirstPorts {
  /** path → content; `base` is what existed when the task began. */
  readonly files: Map<string, string>;
  readonly base: ReadonlySet<string>;
  readonly runs: string[][];
  tick: number;
  /** Decides how a test file runs: by default it fails until `src/parse.ts` holds the fix. */
  behaviour: (path: string, files: ReadonlyMap<string, string>) => TestRunResult;
}

export const FIXED = 'export const parse = (s: string) => s.trim();';

export const defaultBehaviour = (path: string, files: ReadonlyMap<string, string>): TestRunResult => {
  const fixed = files.get('src/parse.ts') === FIXED;
  return fixed
    ? { path, total: 3, passed: 3, failed: 0, crashed: false }
    : { path, total: 3, passed: 1, failed: 2, crashed: false };
};

export function createWorld(): World {
  const files = new Map<string, string>([['src/parse.ts', 'export const parse = (s: string) => s;']]);
  const base = new Set(files.keys());
  const world: World = {
    files,
    base,
    runs: [],
    tick: 0,
    behaviour: defaultBehaviour,
    runTests(_sessionId, paths) {
      world.runs.push([...paths]);
      return Promise.resolve(paths.map((path) => world.behaviour(path, files)));
    },
    hashes(_sessionId, paths) {
      return Promise.resolve(
        Object.fromEntries(
          paths.flatMap((path) => {
            const content = files.get(path);
            return content === undefined ? [] : [[path, createHash('sha256').update(content).digest('hex')]];
          }),
        ),
      );
    },
    changedPaths() {
      const changed = [...files.entries()]
        .filter(([path, content]) => !base.has(path) || content !== 'export const parse = (s: string) => s;')
        .map(([path]) => path);
      return Promise.resolve(changed);
    },
    now: () => (world.tick += 1),
  };
  return world;
}
