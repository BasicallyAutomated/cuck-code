/**
 * Probes for the coding workspace's endpoints (src/api/contract/code.ts). The reads run against the first project
 * `GET /v1/code/projects` lists (it must hold a README.md and the word "add": the sample project); the writes
 * (`--writes`) go to that project too: a new file, a commit, a branch (left behind), a switch back to `main`, a
 * terminal and a test run (each closed or cancelled after).
 */
import { randomUUID } from 'node:crypto';
import type { Probes } from './types.ts';

const run = randomUUID().slice(0, 8);
const ofProject = (result: unknown, key: 'terminalId' | 'runId'): Record<string, string> => {
  const answer = result as { readonly id?: unknown; readonly projectId?: unknown };
  return { projectId: String(answer.projectId), [key]: String(answer.id) };
};

export const codeProbes: Probes = {
  readCodeFile: { query: () => ({ path: 'README.md' }) },
  readCodeFileBytes: { query: () => ({ path: 'README.md' }) },
  getKnowledgeItemSystems: { query: () => ({ path: 'README.md' }) },
  listCodeShelf: { query: () => ({ shelf: 'archived' }) },
  searchCode: { query: () => ({ q: 'add' }) },
  // Blame needs its required `path` and `line` (the sample project commits README.md).
  getCodeBlame: { query: () => ({ path: 'README.md', line: 1 }) },
  getCodeTestRun: { skip: 'a run exists only after startCodeTestRun (the app’s coding tests cover it)' },
  // A shared file exists only while agents share one (A4g.9): scripts/verify/co-editing.ts drives it end to end.
  getCodeSharedFile: { skip: 'a shared file exists only while agents co-edit one (verify-co-editing covers it)' },
  // People on a shared file (A4g.10): each call needs a copy a person joined (the co-edit e2e drives them end to end).
  syncCodeSharedFile: { skip: 'joining a shared file starts a live copy (the co-edit e2e covers it)' },
  editCodeSharedFile: { skip: 'edits need a joined shared copy (the co-edit e2e covers it)' },
  leaveCodeSharedFile: { skip: 'leaving needs a joined shared copy (the co-edit e2e covers it)' },
  writeCodeSharedFile: { skip: 'saving needs a joined shared copy (the co-edit e2e covers it)' },
  writeCodeFile: {
    write: {
      body: () => ({ path: `conformance/${run}.txt`, content: 'written by the conformance kit\n', baseEtag: null }),
    },
  },
  commitCode: { write: { body: () => ({ message: `Conformance kit ${run}` }) } },
  createCodeBranch: { write: { body: () => ({ name: `conformance-${run}` }) } },
  switchCodeBranch: { write: { body: () => ({ name: 'main' }) } },
  openCodeTerminal: {
    write: {
      body: () => ({ cols: 80, rows: 24 }),
      cleanup: { endpoint: 'closeCodeTerminal', path: (result) => ofProject(result, 'terminalId') },
    },
  },
  startCodeTestRun: {
    write: {
      body: () => ({}),
      cleanup: { endpoint: 'cancelCodeTestRun', path: (result) => ofProject(result, 'runId') },
    },
  },
};
