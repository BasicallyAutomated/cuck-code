import type { EngineDeps } from './engine.ts';
import type { Proposal } from './extract.ts';
import type { MemoryCaller } from './ports.ts';
import type { Anchor, Memory, MemoryDraft, Provenance, RevisionActor } from './types.ts';
import { createMemory } from './write.ts';

export function correctedDraft(
  proposal: Proposal,
  anchor: Anchor,
  provenance: Provenance,
  threshold: number,
): MemoryDraft {
  return {
    anchor,
    kind: proposal.kind,
    categoryId: null,
    text: proposal.text,
    area: anchor.kind === 'project' ? (proposal.area ?? null) : null,
    provenance,
    toolName: proposal.toolName,
    status: provenance.confidence < threshold ? 'review' : 'published',
  };
}

/** Adds a proposal through the same validation, write permission and review threshold as any write. */
export function writeProposal(
  deps: EngineDeps,
  caller: MemoryCaller,
  proposal: Proposal,
  anchor: Anchor,
  provenance: Provenance,
  actor: RevisionActor,
): Promise<Memory> {
  return createMemory(deps.host, caller, correctedDraft(proposal, anchor, provenance, deps.reviewThreshold), actor, {
    threshold: deps.reviewThreshold,
  });
}
