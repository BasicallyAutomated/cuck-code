/**
 * Whether a turn may have changed its tree (lane HYGIENE, A5.49): an edit tool changed a file, or a tool call that
 * can write ran and succeeded (a shell command writes files the loop never records as changed: `cat > x`, `sed -i`,
 * `cp`, a code generator). A turn of words, or of read-only calls (`decision: 'read'`: a search, `list_my_projects`),
 * changed nothing, and the hygiene gates do not read its tree (2026-11-29: a local Qwen that answered a question
 * after one `list_my_projects` was sent back by the diff cap over earlier turns' uncommitted work, and spiralled).
 */
import type { Step } from '../types.ts';

export const changedTheTree = (input: {
  readonly changedPaths: readonly string[];
  readonly steps: readonly Step[];
}): boolean =>
  input.changedPaths.length > 0 ||
  input.steps.some((step) => step.kind === 'tool' && step.outcome.ok && step.decision !== 'read');
