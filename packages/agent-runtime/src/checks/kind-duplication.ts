/**
 * The `duplication` quality check (lane HYGIENE, A5.49; switch `duplication`): a block the turn added that repeats
 * existing code fails the check, and each finding names the existing helper to use instead (./duplication.ts has
 * how). The repository is read through the tool host: `fs.grep` (a pattern that ignores how the whitespace runs)
 * finds the files that hold a block's most distinctive line, `fs.read` compares them. No tool host or no repository: `skipped`, never `passed`.
 */
import type { ToolHostPort } from '../ports.ts';
import { readTurnDiff } from './diff-lines.ts';
import { copyFinding, findCopies, type DuplicationCorpus } from './duplication.ts';
import type { QualityCheck } from './quality-check.ts';

/** The tool host as the duplication check's corpus. */
export function hostCorpus(host: ToolHostPort, signal: AbortSignal): DuplicationCorpus {
  return {
    async filesContaining(pattern) {
      const found = await host.call(
        { tool: 'fs.grep', input: { pattern, literal: false, outputMode: 'files', limit: 50 } },
        { signal },
      );
      return found.ok ? found.output.files : [];
    },
    async read(path) {
      const read = await host.call({ tool: 'fs.read', input: { path } }, { signal });
      return read.ok && !read.output.binary ? read.output.content : null;
    },
  };
}

export const duplicationCheck: QualityCheck = {
  kind: 'duplication',
  async run({ task, ports, signal, turn }) {
    const diff = await readTurnDiff(
      ports,
      { sessionId: task.sessionId, turnId: task.id, input: turn?.input ?? null, changedPaths: task.changedPaths },
      signal,
    );
    if (diff === null || ports.toolHost === null)
      return { outcome: 'skipped', detail: 'no repository to read the change from', findings: [] };
    const copies = await findCopies(diff.files, hostCorpus(ports.toolHost, signal));
    if (copies.length === 0) {
      // Part of the change could not be read: say so, never "no copies".
      return diff.complete
        ? { outcome: 'passed', detail: null, findings: [] }
        : {
            outcome: 'skipped',
            detail: 'the change was too large to read whole; no copy found in what was read',
            findings: [],
          };
    }
    return {
      outcome: 'failed',
      detail: `${String(copies.length)} copied block${copies.length === 1 ? '' : 's'}`,
      findings: [
        ...copies.map(copyFinding),
        'Remove each copy and call the existing code (move it somewhere shared first if it is private to its file); keep one definition.',
      ],
    };
  },
};
