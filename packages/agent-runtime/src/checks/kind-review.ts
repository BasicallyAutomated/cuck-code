/**
 * The `review` quality check (A5.48; ../review/reviewer.ts): the fresh-context reviewer's surviving findings as a
 * check of their own, for a caller that reviews a finished task outside a turn's end (a workflow's milestone). It
 * reviews the task's changed files with the reviewer's defaults (one rung above the coder, the lowest threshold: a
 * check has no precision store) and answers `failed` with the findings, `passed` with none, and `skipped` with why when
 * there is nothing to review (no session, no tool host, no change). A clean review of a diff that was cut to fit is
 * `passed` with a detail that says only part of the change was read, never a plain pass. A review that cannot run is
 * `error`.
 */
import { changeOf } from '../review/diff.ts';
import { createDiffReviewer } from '../review/reviewer.ts';
import type { QualityCheck } from './quality-check.ts';

const findingText = (path: string, line: number | null, severity: string, failure: string): string =>
  `[${severity}] ${path}${line === null ? '' : `:${String(line)}`}: ${failure}`;

export const reviewCheck: QualityCheck = {
  kind: 'review',
  async run({ task, ports, signal }) {
    if (task.changedPaths.length === 0)
      return { outcome: 'skipped', detail: 'the task changed no files', findings: [] };
    if (ports.toolHost === null)
      return { outcome: 'skipped', detail: 'no tool host to read the change from', findings: [] };
    const change = await changeOf(ports.toolHost, task.changedPaths, signal);
    if (change.files.length === 0)
      return { outcome: 'skipped', detail: 'the change has no diff to read', findings: [] };
    const session = await ports.sessions.getSession(task.sessionId);
    if (session === null) return { outcome: 'skipped', detail: 'the task’s session is gone', findings: [] };
    const turns = await ports.sessions.listTurns(session.id, { limit: 1 }).catch(() => []);
    const findings = await createDiffReviewer({ askVerifier: false }).review({
      ports,
      session,
      task: turns.at(-1)?.input ?? session.title,
      changedPaths: task.changedPaths,
      harness: undefined,
      verifier: null,
      assertionFlagsOf: () => [],
      signal,
    });
    if (findings.length === 0)
      return {
        outcome: 'passed',
        detail: change.truncated ? 'only part of the change was reviewed: the diff was cut to fit' : null,
        findings: [],
      };
    return {
      outcome: 'failed',
      detail: `${String(findings.length)} finding${findings.length === 1 ? '' : 's'}`,
      findings: findings.map((finding) => findingText(finding.path, finding.line, finding.severity, finding.failure)),
    };
  },
};
