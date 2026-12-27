/**
 * The repo map's file list is the project's own files (2026-12-02: its 2,000-path glob filled up inside
 * `.cuckcode/worktrees`, which sorts before `server/` and `src/`, so the Cuck Code map held about 14 real files). Lane
 * trees in the data folder and the folders the repository excludes never use up the cap.
 */
import { buildRepoIndex, inProcessToolHost, toolHostSource } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../../packages/tool-host/src/memory/index.ts';

const SIGNAL = new AbortController().signal;

function project(): Record<string, string> {
  const files: Record<string, string> = {
    '.git/HEAD': 'ref: refs/heads/main\n',
    '.git/info/exclude': '/.cuckcode/worktrees/\n/.cuckcode/scratch/\n',
    'package.json': '{"name":"app"}',
    'server/app.ts': "import { util } from '../src/util.ts';\nexport const app = util;\n",
    'src/util.ts': 'export const util = 1;\n',
  };
  // Two lane trees of 1,100 files each (more than the 2,000 cap together), and a scratch folder.
  for (const tree of ['cc-one', 'cc-two']) {
    files[`.cuckcode/worktrees/${tree}/.git`] = `gitdir: /repo/.git/worktrees/${tree}\n`;
    for (let n = 0; n < 1_100; n += 1) files[`.cuckcode/worktrees/${tree}/src/f${String(n)}.ts`] = 'export {};\n';
  }
  for (let n = 0; n < 50; n += 1) files[`.cuckcode/scratch/s${String(n)}.ts`] = 'export {};\n';
  return files;
}

describe('repo map file list', () => {
  it('lists the project’s files, none from the lane trees or the excluded scratch folder', async () => {
    const source = toolHostSource(inProcessToolHost(createMemoryToolHost({ files: project() })));
    const paths = (await source.list(SIGNAL)).map((entry) => entry.path);
    expect(paths.filter((path) => path.startsWith('.cuckcode/'))).toEqual([]);
    expect(paths).toEqual(expect.arrayContaining(['package.json', 'server/app.ts', 'src/util.ts']));

    const map = await buildRepoIndex(source, { now: 1, dataFolder: '.cuckcode' }, SIGNAL);
    expect(map.files.map((file) => file.path).sort()).toEqual(['package.json', 'server/app.ts', 'src/util.ts']);
  });
});
