/**
 * The shapes a shared copy speaks (A4g.9): what an agent sends (claims and edits, each against a revision it read),
 * what it gets back, and the events every agent on the file receives at its next step.
 */
import type { CoEditCheckResult } from './checks.ts';

export interface Participant {
  readonly agentId: string;
  readonly name: string;
  readonly joinedAt: number;
  /** The agent's last call on the copy: one idle past `MEMBER_IDLE_MS` with no live claim has gone (./service.ts). */
  readonly lastSeenAt: number;
}

export interface ClaimView {
  readonly id: string;
  readonly agentId: string;
  readonly start: number;
  readonly end: number;
  /** For reading only (1-based); the claim itself is anchored to characters. */
  readonly startLine: number;
  readonly endLine: number;
  readonly expiresAt: number;
  readonly note: string;
}

export type CoEditEvent =
  | { readonly kind: 'joined'; readonly agentId: string; readonly name: string; readonly at: number }
  | { readonly kind: 'left'; readonly agentId: string; readonly at: number }
  | {
      readonly kind: 'edited';
      readonly agentId: string;
      readonly revision: number;
      readonly from: number;
      readonly removed: number;
      readonly inserted: number;
      readonly at: number;
    }
  | { readonly kind: 'claimed'; readonly claim: ClaimView; readonly at: number }
  | { readonly kind: 'released'; readonly agentId: string; readonly claimId: string; readonly at: number }
  | { readonly kind: 'expired'; readonly agentId: string; readonly claimId: string; readonly at: number }
  | { readonly kind: 'checked'; readonly result: CoEditCheckResult; readonly at: number }
  | { readonly kind: 'written'; readonly agentId: string; readonly revision: number; readonly at: number }
  | {
      readonly kind: 'committed';
      readonly agentId: string;
      readonly revision: number;
      readonly sha: string;
      readonly at: number;
    };

/** A claim: a range of the revision the agent read, or an excerpt that occurs once in the text now. */
export type ClaimInput =
  { readonly revision: number; readonly start: number; readonly end: number } | { readonly excerpt: string };

/** An edit: a range of a revision the agent read, or old text inside one of its claims replaced by new. */
export type EditInput =
  | { readonly revision: number; readonly from: number; readonly to: number; readonly insert: string }
  | { readonly claimId: string; readonly oldText: string; readonly newText: string };

export type CoEditRefusal =
  | 'not_joined'
  | 'held'
  | 'not_claimed'
  | 'no_match'
  | 'ambiguous'
  | 'stale_revision'
  | 'out_of_range'
  | 'disk_conflict'
  | 'nothing_to_commit'
  | 'commit_failed'
  | 'too_many'
  | 'other_feature'
  | 'solo'
  | 'not_shared';

export class CoEditError extends Error {
  readonly code: CoEditRefusal;
  readonly heldBy: string | null;
  constructor(code: CoEditRefusal, message: string, heldBy: string | null = null) {
    super(message);
    this.name = 'CoEditError';
    this.code = code;
    this.heldBy = heldBy;
  }
}

export interface SharedFileView {
  readonly projectId: string;
  readonly path: string;
  readonly featureId: string;
  readonly revision: number;
  readonly text: string;
  readonly participants: readonly Participant[];
  readonly claims: readonly ClaimView[];
  /** The revision last written to disk (unwritten edits: `revision > writtenRevision`). */
  readonly writtenRevision: number;
  readonly lastCommit: string | null;
  readonly lastCheck: CoEditCheckResult | null;
  /** A check is queued or running. */
  readonly checking: boolean;
}
