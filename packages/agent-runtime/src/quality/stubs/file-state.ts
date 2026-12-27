/**
 * The file-state ledger's seam (HORIZON, A5.46): the runtime's own ledger, in memory and bounded
 * (../../journal/file-state.ts). A host that keeps sessions across processes gives its own port instead (the server's
 * is a table: server/features/acceptance/file-state.ts, through server/features/quality/lanes/horizon.ts). Recording
 * never changes a turn: the loop feeds it after each step and ignores its failures.
 */
import { memoryFileState } from '../../journal/file-state.ts';
import type { FileStatePort } from '../ports.ts';

export const fileState: FileStatePort = memoryFileState();
