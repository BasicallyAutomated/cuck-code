/**
 * Rebuilding a plan Claude Code has deleted, from the chats' own tool calls: the last Write's content, then every
 * later Edit (old_string -> new_string, every match with replace_all, else the first) and MultiEdit, in transcript
 * order. With no Write, the newest ExitPlanMode plan text is the base. An edit whose old text is not found is skipped
 * and counted. Pure: the caller scans and bundles the text.
 */
import type { ClaudeTransferPlanRebuilt } from '../../../../src/api/contract/index.ts';

export type PlanCall =
  | { readonly kind: 'write'; readonly content: string }
  | { readonly kind: 'exit'; readonly text: string }
  | { readonly kind: 'edit'; readonly oldText: string; readonly newText: string; readonly all: boolean };

export interface Rebuilt {
  readonly text: string;
  readonly counts: ClaudeTransferPlanRebuilt;
}

function applyEdit(text: string, edit: Extract<PlanCall, { kind: 'edit' }>): string | null {
  if (edit.oldText === '' || !text.includes(edit.oldText)) return null;
  if (edit.all) return text.split(edit.oldText).join(edit.newText);
  const at = text.indexOf(edit.oldText);
  return text.slice(0, at) + edit.newText + text.slice(at + edit.oldText.length);
}

/** `calls` oldest first. Null when there is neither a Write nor an ExitPlanMode to start from. */
export function rebuildPlan(calls: readonly PlanCall[]): Rebuilt | null {
  const startAt = calls.findLastIndex((call) => call.kind === 'write');
  const writes = startAt >= 0 ? 1 : 0;
  const base = startAt >= 0 ? startAt : calls.findLastIndex((call) => call.kind === 'exit');
  const first = calls[base];
  if (first === undefined || first.kind === 'edit') return null;
  let text = first.kind === 'write' ? first.content : first.text;
  let applied = 0;
  let skipped = 0;
  for (const call of calls.slice(base + 1)) {
    if (call.kind !== 'edit') continue;
    const next = applyEdit(text, call);
    if (next === null) skipped += 1;
    else {
      text = next;
      applied += 1;
    }
  }
  return { text, counts: { writes, editsApplied: applied, editsSkipped: skipped } };
}
