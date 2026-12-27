/** A subagent's trail back to the session: its parents, outermost first (cycles and gaps end it). */
import type { CrewSnapshot } from '../adapters/session.ts';

/** The trail from the session down to this subagent. */
export function trailOf(snapshot: CrewSnapshot, subagentId: string): readonly { id: string; title: string }[] {
  const byId = new Map(snapshot.members.map((member) => [member.subagentId, member]));
  const trail: { id: string; title: string }[] = [];
  const seen = new Set<string>();
  for (let at = byId.get(subagentId); at !== undefined && !seen.has(at.subagentId);) {
    seen.add(at.subagentId);
    trail.unshift({ id: at.subagentId, title: at.title });
    at = at.parentId === null ? undefined : byId.get(at.parentId);
  }
  return trail;
}
