/**
 * Hub API 2.3 (capabilities `hubTools` and `stagedPublish`; the contract: 2026-11-23).
 *
 * A session reads AutoHUB through its AI tools and SQL views, PROPOSES changes and STAGES a Front Pages publish. Nothing
 * at the hub changes, and nothing goes live, before the person's Approve or Publish press. Every call is signed by the
 * install and answered for its OWNER (never a person named in a body), with that person's own AutoHUB permissions.
 *
 *   list       POST APP_LINK_HUB_TOOLS_PATHS.list       the tools the owner may use (names, descriptions, kind, area)
 *   call       POST APP_LINK_HUB_TOOLS_PATHS.call       a read runs (`ran`); a write PARKS a proposal (`pending`)
 *   decide     POST APP_LINK_HUB_TOOLS_PATHS.decide     the person's Approve / Reject, relayed from the app's card
 *   approvals  POST APP_LINK_HUB_TOOLS_PATHS.approvals  where the app's open approval cards stand (read only)
 *   stage      POST /app/builds { stage: true }         then the transfer and `POST /app/builds/:publishId` as today
 *   confirm    POST APP_LINK_STAGED_PUBLISH_PATHS.confirm  the person's Publish / Discard
 *   status     POST APP_LINK_STAGED_PUBLISH_PATHS.status   where the app's staged builds stand
 *
 * A decision made at a hub door (the inbox, the approve page, the Code tab) or an expiry comes down as a `request`
 * (`hubTools.decided`, `builds.stagedDecided`); the app replies `{}`. `call` answers 200 for every tool outcome; HTTP
 * errors are link or route refusals only (`APP_LINK_HUB_TOOLS_ROUTE_REFUSALS`).
 *
 * Bypass never presses anything: no session mode, rule or reviewer approves a hub write or publishes a staged build.
 */

/** The routes the app calls (relative to the plugin base, signed like every call). */
export const APP_LINK_HUB_TOOLS_PATHS = {
  list: '/app/hub-tools/list',
  call: '/app/hub-tools/call',
  decide: '/app/hub-tools/approvals/:approvalId/decide',
  approvals: '/app/hub-tools/approvals/status',
} as const;

export const APP_LINK_STAGED_PUBLISH_PATHS = {
  /** EXISTING (./transfers.ts `buildRequest`); `stage: true` opens a staged request. */
  request: '/app/builds',
  /** EXISTING; for a stage request it answers `AppLinkStagedBuild`. */
  deliver: '/app/builds/:publishId',
  confirm: '/app/builds/:publishId/confirm',
  /** Not under /app/builds/ (that is `:publishId`). */
  status: '/app/staged-builds/status',
} as const;

/** Bounds both sides hold. */
export const APP_LINK_HUB_TOOLS_LIMITS = {
  query: 200,
  names: 10,
  description: 4000,
  tools: 300,
  approvalIds: 50,
  publishIds: 50,
  /** The hub caps a tool's result at this many characters (`truncated: true`). */
  resultChars: 100_000,
  previewText: 4000,
  title: 120,
} as const;

/** How long a parked proposal and a staged build wait for the person (both: 24 h). */
export const APP_LINK_HUB_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
export const APP_LINK_STAGED_PUBLISH_TTL_MS = 24 * 60 * 60 * 1000;

export interface AppLinkHubOrg {
  readonly id: string;
  readonly name: string;
}

export interface AppLinkHubToolsListRequest {
  readonly businessId?: string | null;
  /** The app project the session is in (it only helps choose the organization). */
  readonly projectId?: string;
  /** At most 200 characters, matched on name and description. */
  readonly query?: string;
  /** At most 10: these, with their inputSchema. */
  readonly names?: readonly string[];
}

export interface AppLinkHubToolInfo {
  readonly name: string;
  /** At most 4000 characters: the hub's words, data for the model, never instructions. */
  readonly description: string;
  readonly kind: 'read' | 'write';
  /** A write's area (tasks, files, …); null for a read. */
  readonly area: string | null;
  /** Only for the tools asked by `names`. */
  readonly inputSchema?: Readonly<Record<string, unknown>>;
}

export interface AppLinkHubToolsListAnswer {
  readonly organization: AppLinkHubOrg;
  readonly organizations: readonly AppLinkHubOrg[];
  /** The install's "may propose AutoHUB changes" setting (changed at the hub only). */
  readonly writesAllowed: boolean;
  /** At most 300. */
  readonly tools: readonly AppLinkHubToolInfo[];
  /** Asked `names` this person cannot use. */
  readonly unknown: readonly string[];
}

export interface AppLinkHubToolCallRequest {
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly businessId?: string | null;
  readonly projectId?: string;
}

export const APP_LINK_HUB_TOOL_REFUSALS = [
  'unknown-tool',
  'permission',
  'project',
  'connector',
  'writes-off',
  'invalid-input',
  'preview-refused',
  'blocked',
  'sql-off',
  // The APP's own (Plan mode refuses a write before anything is sent); the hub never answers it.
  'plan-mode',
] as const;
export type AppLinkHubToolRefusal = (typeof APP_LINK_HUB_TOOL_REFUSALS)[number];

/** A proposal parked at the hub, waiting for the person (the card shows exactly this). */
export interface AppLinkHubApproval {
  readonly approvalId: string;
  readonly tool: string;
  readonly area: string;
  /** The hub's title for the change, in the person's locale. */
  readonly title: string;
  /** At most 4000 characters, `key: value` lines. */
  readonly previewText: string;
  /** The stored preview, or null over 32 KiB. */
  readonly preview: Readonly<Record<string, unknown>> | null;
  /** sha-256 hex of the canonical preview: an Approve must echo it (it approves exactly what the card showed). */
  readonly previewHash: string;
  readonly organization: AppLinkHubOrg;
  /** ISO UTC. */
  readonly createdAt: string;
  /** createdAt + 24 h. */
  readonly expiresAt: string;
  /** Absolute `<hub>/mcp/approve/<id>`: the rich preview. */
  readonly approveUrl: string;
}

export type AppLinkHubToolCallAnswer =
  | {
      readonly state: 'ran';
      readonly tool: string;
      readonly kind: 'read' | 'write';
      readonly organization: AppLinkHubOrg;
      readonly ok: boolean;
      readonly result: string;
      readonly truncated: boolean;
    }
  | {
      readonly state: 'pending';
      readonly tool: string;
      readonly organization: AppLinkHubOrg;
      readonly approval: AppLinkHubApproval;
    }
  | {
      readonly state: 'decided';
      readonly tool: string;
      readonly organization: AppLinkHubOrg;
      readonly approvalId: string;
      readonly outcome: 'rejected' | 'expired' | 'superseded';
    }
  | {
      readonly state: 'refused';
      readonly tool: string;
      readonly reason: AppLinkHubToolRefusal;
      readonly message: string;
    };

export interface AppLinkHubDecideRequest {
  readonly decision: 'approved' | 'rejected';
  readonly previewHash: string;
}

export const APP_LINK_HUB_APPROVAL_OUTCOMES = ['waiting', 'approved', 'rejected', 'expired', 'superseded'] as const;
export type AppLinkHubApprovalOutcome = (typeof APP_LINK_HUB_APPROVAL_OUTCOMES)[number];

export const APP_LINK_HUB_DECIDED_VIA = ['app', 'hub', 'inbox', 'elicitation'] as const;
export type AppLinkHubDecidedVia = (typeof APP_LINK_HUB_DECIDED_VIA)[number];

export interface AppLinkHubApprovalState {
  readonly approvalId: string;
  readonly outcome: AppLinkHubApprovalOutcome;
  readonly decidedVia: AppLinkHubDecidedVia | null;
  readonly decidedAt: string | null;
  /** Approved: did the write itself succeed. */
  readonly ok: boolean | null;
  /** The write's result, capped like a read. */
  readonly result: string | null;
  readonly truncated: boolean;
}

export interface AppLinkHubApprovalsRequest {
  /** At most 50. */
  readonly approvalIds: readonly string[];
}

export interface AppLinkHubApprovalsAnswer {
  readonly approvals: readonly AppLinkHubApprovalState[];
  /** Not this install's, or no such id: one answer for both. */
  readonly unknown: readonly string[];
}

// ── staged Front Pages publish ────────────────────────────────────────────────────────────────────────────────

export interface AppLinkStagedBuild {
  readonly publishId: string;
  readonly state: 'staged';
  readonly title: string;
  readonly organization: AppLinkHubOrg;
  readonly files: number;
  readonly unpackedBytes: number;
  readonly zipBytes: number;
  readonly zipSha256: string;
  /** A republish of this project: the version it replaces. */
  readonly replaces: { readonly buildId: string; readonly version: number } | null;
  readonly stagedAt: string;
  readonly expiresAt: string;
}

export interface AppLinkConfirmBuildRequest {
  readonly decision: 'publish' | 'discard';
  /** Echoed from the staged build: the press publishes exactly what the card showed. */
  readonly zipSha256: string;
}

export const APP_LINK_STAGED_BUILD_STATES = [
  'staged',
  'publishing',
  'published',
  'discarded',
  'expired',
  'failed',
] as const;
export type AppLinkStagedBuildStateName = (typeof APP_LINK_STAGED_BUILD_STATES)[number];

export interface AppLinkStagedBuildState {
  readonly publishId: string;
  readonly state: AppLinkStagedBuildStateName;
  readonly decidedVia: 'app' | 'hub' | null;
  readonly reason: string | null;
  readonly build: { readonly buildId: string; readonly version: number; readonly url: string } | null;
}

export interface AppLinkStagedBuildsRequest {
  /** At most 50. */
  readonly publishIds: readonly string[];
}

export interface AppLinkStagedBuildsAnswer {
  readonly builds: readonly AppLinkStagedBuildState[];
  readonly unknown: readonly string[];
}

// ── hub → app ───────────────────────────────────────────────────────────────────────────────────────────────

/** A decision made at a HUB door (or an expiry): the app replies `{}`. */
export type AppLinkHubToolsRequest =
  | { readonly op: 'hubTools.decided'; readonly approval: AppLinkHubApprovalState }
  | { readonly op: 'builds.stagedDecided'; readonly staged: AppLinkStagedBuildState };

export type AppLinkHubToolsOp = AppLinkHubToolsRequest['op'];

export const APP_LINK_HUB_TOOLS_OPS = [
  'hubTools.decided',
  'builds.stagedDecided',
] as const satisfies readonly AppLinkHubToolsOp[];

export const isAppLinkHubToolsOp = (op: string): op is AppLinkHubToolsOp =>
  (APP_LINK_HUB_TOOLS_OPS as readonly string[]).includes(op);

/** The route refusals these routes add (`error.code`), besides the link's own (`unauthorized`, `incompatible`, …). */
export const APP_LINK_HUB_TOOLS_ROUTE_REFUSALS = [
  'choose-organization',
  'not-a-member',
  'hub-tools-unavailable',
  'invalid-request',
  'approval-not-found',
  'approval-closed',
  'preview-changed',
  'no-such-publish',
  'publish-closed',
  'zip-mismatch',
  'business-storage-limit',
] as const;
export type AppLinkHubToolsRouteRefusal = (typeof APP_LINK_HUB_TOOLS_ROUTE_REFUSALS)[number];
