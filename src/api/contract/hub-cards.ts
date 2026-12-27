/**
 * Hub cards (hub API 2.3; 2026-11-23): what a session shows when it reached the linked AutoHUB and only the
 * person's press may go further.
 *
 *  - `hub_approval`: a change the session PROPOSED in AutoHUB (one of its AI tools' writes). AutoHUB parked it; nothing
 *    has changed there. Approve is the person's decision on exactly the preview the card shows (bound by
 *    `previewHash`); Reject ends it. The same proposal can be decided at the hub (its inbox, its approve page, the
 *    hub's Code tab): the first press wins, and the card follows.
 *  - `hub_publish`: a demo build STAGED at AutoHUB's Front Pages (uploaded and checked, not live, not listed). Publish
 *    makes it live; Discard removes it. A staged build nobody confirms expires after 24 hours.
 *
 * Bypass never presses either: only the person's own press does, through the person-only endpoints below (a hub call,
 * a tool or a session's command can never reach them). The parts are self-describing (./agent-parts.ts) and update in
 * place: `getHubCard` answers a card as it stands now, asking the hub when it is still open.
 * Served by server/features/app-link/hub-tools (./app-link.ts › the endpoints).
 */
import type { Id, IsoTimestamp } from './common.ts';

export interface HubCardOrganization {
  readonly id: string;
  readonly name: string;
}

export type HubApprovalStatus = 'waiting' | 'deciding' | 'approved' | 'rejected' | 'expired' | 'superseded';

export type HubDecidedVia = 'app' | 'hub' | 'inbox' | 'elicitation';

export interface HubApprovalPart {
  readonly type: 'hub_approval';
  /** `hub-approval-<approvalId>`. */
  readonly id: Id;
  readonly sessionId: Id;
  readonly approvalId: string;
  /** The hub's name, as the link knows it. */
  readonly hubName: string;
  readonly organization: HubCardOrganization;
  readonly tool: string;
  readonly area: string;
  /** The hub's title of the change (its words). */
  readonly title: string;
  /** The hub's preview, `key: value` lines (its words: shown as data). */
  readonly previewText: string;
  readonly previewHash: string;
  /** "Open in AutoHUB": the hub's rich preview of the same proposal. */
  readonly approveUrl: string;
  readonly status: HubApprovalStatus;
  /** Approved: did the write itself succeed. */
  readonly ok: boolean | null;
  /** The write's result (at most 2000 characters). */
  readonly resultText: string | null;
  readonly decidedVia: HubDecidedVia | null;
  readonly createdAt: IsoTimestamp;
  readonly expiresAt: IsoTimestamp;
  readonly decidedAt: IsoTimestamp | null;
}

export type HubPublishStatus = 'staged' | 'publishing' | 'published' | 'discarded' | 'expired' | 'failed';

export interface HubPublishPart {
  readonly type: 'hub_publish';
  /** `hub-publish-<publishId>`. */
  readonly id: Id;
  readonly sessionId: Id;
  readonly publishId: string;
  readonly projectId: Id;
  readonly hubName: string;
  readonly organization: HubCardOrganization;
  readonly title: string;
  readonly files: number;
  readonly unpackedBytes: number;
  readonly zipBytes: number;
  /** What Publish echoes: the press publishes exactly the staged build the card showed. */
  readonly zipSha256: string;
  /** A republish of this project: the version it replaces. */
  readonly replaces: { readonly buildId: string; readonly version: number } | null;
  readonly status: HubPublishStatus;
  /** Published: where it is. */
  readonly url: string | null;
  readonly version: number | null;
  /** Failed, or why a press was refused (the storage limit). */
  readonly reason: string | null;
  readonly decidedVia: 'app' | 'hub' | null;
  readonly createdAt: IsoTimestamp;
  readonly expiresAt: IsoTimestamp;
  readonly decidedAt: IsoTimestamp | null;
}

export type HubCard = HubApprovalPart | HubPublishPart;

/** Approve or Reject: the preview's hash the card showed (a changed preview is refused). */
export interface DecideHubApprovalRequest {
  readonly decision: 'approved' | 'rejected';
  readonly previewHash: string;
}

/** Publish or Discard: the staged zip's hash the card showed. */
export interface DecideHubPublishRequest {
  readonly decision: 'publish' | 'discard';
  readonly zipSha256: string;
}
