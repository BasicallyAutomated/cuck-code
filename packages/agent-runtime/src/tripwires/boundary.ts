/**
 * The step boundary (A2.27): after a step's calls ran and before the model is called again, the project's tripwires
 * are matched against what the step touched (`atStepBoundary`), and each one that fires puts its memory in front of
 * the model, after the step's results, marked as project memory. One fires once per session (the harness keeps the
 * fired set). A memory that cannot be read (gone, or not visible to the session's person) is skipped, never invented.
 */
import type { Harness } from '../planning/harness.ts';
import type { RuntimePorts } from '../ports.ts';
import type { AgentSession, Tripwire } from '../types.ts';
import { atStepBoundary, tripwireNotice, type BoundaryCall } from './index.ts';

export interface BoundaryCache {
  /** The project's tripwires, read once per turn. */
  list: readonly Tripwire[] | null;
}

export async function boundaryNotices(input: {
  readonly ports: Pick<RuntimePorts, 'sessions'>;
  readonly harness: Harness;
  readonly session: AgentSession;
  readonly calls: readonly BoundaryCall[];
  readonly cache: BoundaryCache;
  readonly signal: AbortSignal;
}): Promise<readonly string[]> {
  const { harness, session } = input;
  if (input.calls.length === 0) return [];
  input.cache.list ??= await input.ports.sessions.listTripwires(session.projectId).catch(() => []);
  if (input.cache.list.length === 0) return [];
  const fired = harness.fired.get(session.id) ?? new Set<string>();
  const result = atStepBoundary(input.cache.list, input.calls, fired);
  harness.fired.set(session.id, new Set(result.fired));
  const notices: string[] = [];
  for (const tripwire of result.fire) {
    const text = harness.tripwireText === null ? null : await harness.tripwireText(tripwire, session, input.signal);
    if (text !== null && text.trim() !== '') notices.push(tripwireNotice(tripwire, text));
  }
  return notices;
}
