/**
 * Usage feedback on rank (A1b.10): a memory the model cites gains rank, one that is retrieved and ignored or
 * contradicted loses it. The score is a smoothed share (a memory nobody has judged sits at 0.5), so one ignore does
 * not bury a good note and one citation does not crown a bad one.
 */
import type { EngineDeps } from './engine.ts';
import type { MemoryUsage } from './types.ts';

export function usageScore(usage: MemoryUsage): number {
  return (usage.cited + 1) / (usage.cited + usage.ignored + 2 * usage.contradicted + 2);
}

/** The citation marker a prompt asks the model to write, and the one the reply is scanned for. */
export function citationMarker(id: string): string {
  return `[m:${id}]`;
}

/** Every `[m:ID]` marker (an id of hex digits and dashes), and an unfinished one at the very end of streaming text. */
const MARKERS = /[ \t]?\[m:[0-9a-fA-F-]{1,64}\]|[ \t]?\[m:[0-9a-fA-F-]{0,64}$/g;

/**
 * Text as a person reads it: the citation markers are for the usage feedback (`citedIds`), never shown (overnight
 * 2026-11-19: replies and search previews read "periwinkle-42 [m:b0d32511-…]").
 */
export function withoutCitationMarkers(text: string): string {
  return text.includes('[m:') ? text.replace(MARKERS, '') : text;
}

export function citedIds(reply: string, retrievedIds: readonly string[]): string[] {
  return retrievedIds.filter((id) => reply.includes(citationMarker(id)));
}

export interface FeedbackInput {
  /** The memories this turn put in front of the model. */
  readonly retrieved: readonly string[];
  /** The model's reply (a cited id is a `[m:ID]` in it). */
  readonly reply: string;
  /** Memories the turn found wrong (a `correct` call, a person's "that's not true"). */
  readonly contradicted?: readonly string[];
}

export interface FeedbackResult {
  readonly cited: readonly string[];
  readonly ignored: readonly string[];
  readonly contradicted: readonly string[];
}

export async function recordFeedback(deps: EngineDeps, input: FeedbackInput): Promise<FeedbackResult> {
  const contradicted = (input.contradicted ?? []).filter((id) => input.retrieved.includes(id));
  const cited = citedIds(input.reply, input.retrieved).filter((id) => !contradicted.includes(id));
  const ignored = input.retrieved.filter((id) => !cited.includes(id) && !contradicted.includes(id));
  for (const id of cited) await deps.host.storage.recordUsage(id, 'cited');
  for (const id of ignored) await deps.host.storage.recordUsage(id, 'ignored');
  for (const id of contradicted) await deps.host.storage.recordUsage(id, 'contradicted');
  return { cited, ignored, contradicted };
}
