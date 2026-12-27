/**
 * Invariants at the gate (A2.28): an ACCEPTED invariant is checked on every edit, twice.
 *
 *  - Before the edit runs: a `forbid_path` rule refuses an edit under its glob, and an edit that carries the whole new
 *    content (`write_file`) is checked against every rule; an `error` refuses it, so the file is never written.
 *  - After a partial edit ran (its new content is only known then): the file is read back and checked; an `error`
 *    turns the step's outcome into a failure that names the rule, so the model fixes it before it goes on.
 *
 * A `warning` never refuses: the task's end lists it (./../done/turn-end.ts). A proposed invariant enforces nothing.
 */
import type { ToolHostPort } from '../ports.ts';
import { checkContent, type Invariant, type Violation } from './index.ts';

const errors = (violations: readonly Violation[]): readonly Violation[] =>
  violations.filter((violation) => violation.severity === 'error');

/** What refuses an edit before it runs: path rules on every edit, every rule when the whole content is known. */
export function preEditViolations(
  invariants: readonly Invariant[],
  paths: readonly string[],
  content: string | null,
): readonly Violation[] {
  const pathRules = invariants.filter((invariant) => invariant.rule.kind === 'forbid_path');
  return errors(
    paths.flatMap((path) =>
      content === null ? checkContent(pathRules, path, '') : checkContent(invariants, path, content),
    ),
  );
}

/** Reads each edited file back through the tool host and checks it; a file that cannot be read is skipped. */
export async function fileViolations(
  host: ToolHostPort | null,
  invariants: readonly Invariant[],
  paths: readonly string[],
  signal: AbortSignal,
): Promise<readonly Violation[]> {
  if (host === null || !invariants.some((invariant) => invariant.status === 'accepted')) return [];
  const out: Violation[] = [];
  for (const path of paths) {
    const read = await host.call({ tool: 'fs.read', input: { path } }, { signal });
    if (!read.ok || read.output.binary) continue;
    out.push(...checkContent(invariants, path, read.output.content));
  }
  return out;
}

export const blocking = errors;

export function violationMessage(violations: readonly Violation[]): string {
  const lines = violations.slice(0, 10).map((violation) => violation.message);
  const more = violations.length > 10 ? ` (and ${String(violations.length - 10)} more)` : '';
  return `this breaks the project's invariants: ${lines.join('; ')}${more}`;
}
