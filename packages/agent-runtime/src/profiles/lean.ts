/**
 * The lean start (HW §4; the Sample site review, 2026-11-25): a small model is sent a short fixed preamble. The
 * review measured ~36k tokens of preamble on EVERY call (35,938 for a one-line question) on a 27B model served on
 * the person's own GPU, where each call prefills all of it. A lean session starts with the instruction files cut to a
 * small budget (their always sections, their start and an index of their headings, with `read_instructions` for any
 * section: tools/instructions/fit.ts) and the memory block cut to its first lines (pinned notes first; `recall_memory`
 * finds the rest), instead of inlining them whole.
 *
 * Which models are lean is decided by their id and window only: an open-weight model that names its size at most
 * `LEAN_MAX_BILLIONS` billion parameters (`qwen3.8-27b`, never `…-480b-a35b`) or calls itself mini/small/nano/tiny,
 * or any model with a window under `LEAN_WINDOW_UNDER` tokens. A big hosted model keeps the full start.
 */
import { familyFor } from './families.ts';

/** The largest open-weight model, in billions of parameters, that starts lean. */
export const LEAN_MAX_BILLIONS = 72;
/** Any model with a smaller context window starts lean. */
export const LEAN_WINDOW_UNDER = 64_000;
/** The window a lean session's instruction budget is computed for (tools/instructions/budget.ts › instructionBudget). */
export const LEAN_INSTRUCTION_WINDOW_TOKENS = 24_000;
/** A lean session's memory block, at most (pinned notes come first in the block, so they are kept). */
export const LEAN_MEMORY_CHARS = 2_400;

const SIZE = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z0-9])/i;
const SMALL_WORD = /(?:^|[-_/.])(mini|small|nano|tiny)(?:$|[-_/.])/i;

/** The parameter count a model id names, in billions (`qwen3.8-27b` → 27), or null when it names none. */
export function namedBillions(modelId: string): number | null {
  const found = SIZE.exec(modelId.replace(/-a\d+(?:\.\d+)?b\b/i, ''));
  return found?.[1] === undefined ? null : Number(found[1]);
}

/** Whether a session on this model starts lean. Unknown model (null): no. */
export function leanStartFor(model: { readonly id: string | null; readonly contextWindow?: number | null }): boolean {
  if (model.contextWindow !== undefined && model.contextWindow !== null && model.contextWindow > 0)
    if (model.contextWindow < LEAN_WINDOW_UNDER) return true;
  if (model.id === null) return false;
  if (familyFor(model.id).family !== 'open-weight') return false;
  const billions = namedBillions(model.id);
  if (billions !== null) return billions <= LEAN_MAX_BILLIONS;
  return SMALL_WORD.test(model.id);
}

/** The memory block as a lean session gets it: whole when short, else its first lines and where the rest is. */
export function leanMemoryBlock(block: string, maxChars = LEAN_MEMORY_CHARS): string {
  if (block.length <= maxChars) return block;
  let kept = block.slice(0, maxChars);
  const lineEnd = kept.lastIndexOf('\n');
  if (lineEnd > 0) kept = kept.slice(0, lineEnd);
  kept = kept.replace(/\s+$/, '');
  return `${kept}\n\n[cut for a small model: kept ${String(kept.length)} of ${String(block.length)} characters of background notes; recall_memory finds the rest]`;
}
