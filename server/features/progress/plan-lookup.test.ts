/**
 * The Progress board finds its plan files without walking the project (2026-12-02: its `LEDGER.md` glob walked every
 * folder, 433,879 entries with the worktrees and `node_modules`, every 15 s while the board was open, against the
 * 30 s tool timeout, so the plan list could come back empty). Each of `planGlobs` goes through the project files the
 * way `source.ts › planFiles` lists them, and reads only the root and the plans folder.
 */
import { toolHostFiles, type ToolHostPort } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { planGlobs } from './source.ts';

const FILES = {
  'LEDGER.md': '# plan',
  '.cuckcode/plans/a.ledger.md': '# a',
  '.cuckcode/plans/notes.md': 'not a ledger',
  '.cuckcode/worktrees/cc-x/LEDGER.md': 'another tree’s plan',
  '.cuckcode/worktrees/cc-x/src/deep/file.ts': 'x',
  'node_modules/dep/LEDGER.md': 'a dependency’s',
  'src/features/LEDGER.md': 'not at the root',
};

describe('progress board plan lookup', () => {
  it('lists the root ledger and the plans folder’s ledgers, reading no other folder', async () => {
    const host = createMemoryToolHost({ files: FILES });
    const read: string[] = [];
    const readDir = host.fs.readDir.bind(host.fs);
    host.fs.readDir = (rel: string) => {
      read.push(rel);
      return readDir(rel);
    };
    const port = {
      call: (call: Parameters<ToolHostPort['call']>[0]) => host.call({ id: 'plan', ...call }),
    } as unknown as ToolHostPort;
    const files = toolHostFiles(port);

    const found: string[] = [];
    for (const glob of planGlobs('.cuckcode')) found.push(...(await files.list(glob, new AbortController().signal)));

    expect(found).toEqual(['LEDGER.md', '.cuckcode/plans/a.ledger.md']);
    expect([...new Set(read)].sort()).toEqual(['.', '.cuckcode/plans']);
  });
});
