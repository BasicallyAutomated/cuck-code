/**
 * Where information went, and blocking it (A4b.1, A4b.2, A4b.4, A4b.5; DESIGN § Where information went, and blocking
 * it): the organisation's AI policy, the blocks a project or organisation sets, and the data trail every surface
 * writes. Endpoints: `getAiPolicy` / `updateAiPolicy` and `getOrgBlocks` / `updateOrgBlocks` (governance), and
 * `getCodeProjectDataTrail` / `updateCodeProjectBlocks` (code).
 */
import type { Id, IsoTimestamp } from './common.ts';
import type { ModelTier } from './models.ts';

// ── blocks ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * What a block keeps information from:
 *   ai-vendor         one AI vendor (`anthropic`, `openai`, `fireworks`, `ollama`, `local`): chains, Auto and the
 *                     ladder skip its models, and say so
 *   web-search        the agent's web search
 *   domain            one domain and every name below it: page reads, and the sandbox's egress proxy
 *   git-remote        pushes to an outside remote: one host, or every remote (an empty value)
 *   package-registry  the sandbox's package registries: one registry host, or every registry (an empty value)
 *   mcp-connector     acting on the project through the MCP connector
 *   claude-code       the Claude Code engine (its CLI sends the project to Anthropic)
 */
export type GovernanceBlockKind =
  'ai-vendor' | 'web-search' | 'domain' | 'git-remote' | 'package-registry' | 'mcp-connector' | 'claude-code';
export const GOVERNANCE_BLOCK_KINDS = [
  'ai-vendor',
  'web-search',
  'domain',
  'git-remote',
  'package-registry',
  'mcp-connector',
  'claude-code',
] as const satisfies readonly GovernanceBlockKind[];

/** The AI vendors a block or a policy names: a catalogue id's first segment (`anthropic/claude-sonnet-5-5`). */
export const AI_VENDOR_IDS = ['anthropic', 'openai', 'fireworks', 'ollama', 'local'] as const;
export type AiVendorId = (typeof AI_VENDOR_IDS)[number];

/** Where a block is set: an organisation's apply to every project of it; a project's to that project only. */
export type GovernanceBlockScope = 'org' | 'project';

export interface GovernanceBlockInput {
  readonly kind: GovernanceBlockKind;
  /**
   * `ai-vendor`: a vendor id; `domain`: a domain (`example.com`, which covers its subdomains); `git-remote` and
   * `package-registry`: a host, or '' for all of them; the other kinds: ''.
   */
  readonly value: string;
}

export interface GovernanceBlock extends GovernanceBlockInput {
  readonly id: Id;
  readonly scope: GovernanceBlockScope;
  readonly setAt: IsoTimestamp;
  /** Who set it (a display name), or null when that account is gone. */
  readonly setBy: string | null;
}

/** At most this many blocks per project or organisation. */
export const MAX_GOVERNANCE_BLOCKS = 64;

const DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Whether `value` fits `kind` (the server checks it again): the one grammar the form, the API and the gates share. */
export function isGovernanceBlockValue(kind: GovernanceBlockKind, value: string): boolean {
  switch (kind) {
    case 'ai-vendor':
      return (AI_VENDOR_IDS as readonly string[]).includes(value);
    case 'domain':
      return DOMAIN.test(value) && !/^[\d.]+$/.test(value);
    case 'git-remote':
    case 'package-registry':
      return value === '' || (DOMAIN.test(value) && !/^[\d.]+$/.test(value));
    case 'web-search':
    case 'mcp-connector':
    case 'claude-code':
      return value === '';
  }
}

export interface GovernanceBlockList {
  readonly blocks: readonly GovernanceBlock[];
  /** Whether the reader may change them (the organisation's managers). */
  readonly canChange: boolean;
}

export interface UpdateGovernanceBlocksRequest {
  /** The whole list (a replace): what is not in it is no longer blocked. */
  readonly blocks: readonly GovernanceBlockInput[];
}

// ── the AI policy ─────────────────────────────────────────────────────────────────────────────────────────────

/** An organisation's AI policy: which vendors and models its work may use, and its ceilings. Null fields: no limit. */
export interface AiPolicy {
  /** Only these vendors (null: any). */
  readonly allowedVendors: readonly AiVendorId[] | null;
  /** Only these models, catalogue ids (null: any model of an allowed vendor). */
  readonly allowedModels: readonly string[] | null;
  /** The strongest tier its work may use (null: every tier, Frontier still only through its three ways in). */
  readonly maxTier: ModelTier | null;
  /** Model spend this calendar month (UTC) past which calls are refused (null: no ceiling). */
  readonly monthlyUsdCeiling: number | null;
}

export interface AiPolicyView {
  readonly policy: AiPolicy;
  /** False until a manager saved one (the open policy). */
  readonly stored: boolean;
  readonly updatedAt: IsoTimestamp | null;
  /** This month's model spend so far, what the ceiling compares. */
  readonly monthSpendUsd: number;
  readonly canChange: boolean;
}

/**
 * Admin › Governance's AI policy form, as data (A4b.1): its draft and the request Save sends. Here, beside the policy,
 * so the screen and the server proof (server/features/governance/verify-egress-sends.test.ts) build the SAME body: a policy saved through the form is
 * the one the model port enforces.
 *
 *   aiPolicyDraftOf(policy)        the form's state for a stored policy (null lists read as "any")
 *   aiPolicyRequest(draft)         the `updateAiPolicy` body: every field, always (a field left out would read as "any")
 *   aiPolicyDraftProblem(draft)    why Save is not offered yet, or null
 */
export const AI_POLICY_TIERS = ['fast', 'standard', 'strong', 'frontier'] as const satisfies readonly ModelTier[];

export interface AiPolicyDraft {
  readonly anyVendor: boolean;
  /** The vendors ticked (kept while "any" is on, so turning it off again restores them). */
  readonly vendors: readonly AiVendorId[];
  readonly anyModel: boolean;
  readonly models: readonly string[];
  readonly maxTier: ModelTier | null;
  readonly ceiling: number | null;
}

/** The server's own grammar for a catalogue id (src/api/worker/http/data-trail.ts › MODEL_ID). */
const AI_POLICY_MODEL_ID = /^[a-z0-9-]+\/[a-z0-9.\-_]+$/;

export function aiPolicyDraftOf(policy: AiPolicy): AiPolicyDraft {
  return {
    anyVendor: policy.allowedVendors === null,
    vendors: policy.allowedVendors ?? [],
    anyModel: policy.allowedModels === null,
    models: policy.allowedModels ?? [],
    maxTier: policy.maxTier,
    ceiling: policy.monthlyUsdCeiling,
  };
}

/** Whether `id` is a catalogue id of a vendor the draft allows. */
export function aiPolicyModelAllowed(draft: AiPolicyDraft, id: string): boolean {
  if (id.length < 3 || id.length > 120 || !AI_POLICY_MODEL_ID.test(id)) return false;
  const vendor = id.slice(0, id.indexOf('/'));
  const known = (AI_VENDOR_IDS as readonly string[]).includes(vendor);
  return known && (draft.anyVendor || (draft.vendors as readonly string[]).includes(vendor));
}

export type AiPolicyDraftProblem = 'noVendor' | 'noModel' | 'badModel';

export function aiPolicyDraftProblem(draft: AiPolicyDraft): AiPolicyDraftProblem | null {
  if (!draft.anyVendor && draft.vendors.length === 0) return 'noVendor';
  if (!draft.anyModel && draft.models.length === 0) return 'noModel';
  if (!draft.anyModel && draft.models.some((id) => !aiPolicyModelAllowed(draft, id))) return 'badModel';
  return null;
}

/** The body Save sends: the whole policy (vendors in the catalogue's order, models de-duplicated). */
export function aiPolicyRequest(draft: AiPolicyDraft): AiPolicy {
  return {
    allowedVendors: draft.anyVendor ? null : AI_VENDOR_IDS.filter((vendor) => draft.vendors.includes(vendor)),
    allowedModels: draft.anyModel ? null : [...new Set(draft.models.map((id) => id.trim().toLowerCase()))],
    maxTier: draft.maxTier,
    monthlyUsdCeiling: draft.ceiling,
  };
}

/** Whether two policies say the same (the form's "changed"). */
export function sameAiPolicy(a: AiPolicy, b: AiPolicy): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ── the data trail ─────────────────────────────────────────────────────────────────────────────────────────────

/** Which surface sent the information. */
export type DataTrailSurface =
  | 'session'
  | 'subagent'
  | 'task'
  | 'reviewer'
  | 'automation'
  | 'memory'
  | 'preview'
  | 'mcp-bridge'
  | 'sandbox'
  | 'engine'
  | 'git'
  | 'supervisor'
  /** A multi-machine run (A4.1): what it sends to another machine. */
  | 'run'
  /** The project index: passages embedded, and candidates reranked (docs/architecture/knowledge-index.md). */
  | 'knowledge';
export const DATA_TRAIL_SURFACES = [
  'session',
  'subagent',
  'task',
  'reviewer',
  'automation',
  'memory',
  'preview',
  'mcp-bridge',
  'sandbox',
  'engine',
  'git',
  'supervisor',
  'run',
  'knowledge',
] as const satisfies readonly DataTrailSurface[];

/** Where it went. */
export type DataTrailDestinationKind =
  | 'ai-vendor'
  | 'web-search'
  | 'web-page'
  | 'git-remote'
  | 'package-registry'
  | 'sandbox-egress'
  | 'machine'
  | 'claude-code'
  | 'mcp-connector';
export const DATA_TRAIL_DESTINATION_KINDS = [
  'ai-vendor',
  'web-search',
  'web-page',
  'git-remote',
  'package-registry',
  'sandbox-egress',
  'machine',
  'claude-code',
  'mcp-connector',
] as const satisfies readonly DataTrailDestinationKind[];

/** `sent`: it left; `blocked`: a block or the policy kept it in; `failed`: it was attempted and did not arrive. */
export type DataTrailOutcome = 'sent' | 'blocked' | 'failed';
export const DATA_TRAIL_OUTCOMES = ['sent', 'blocked', 'failed'] as const satisfies readonly DataTrailOutcome[];

/** One time information left (or was kept from leaving). Never a prompt, a query, a path or a secret. */
export interface DataTrailEntry {
  readonly id: Id;
  readonly at: IsoTimestamp;
  readonly surface: DataTrailSurface;
  /** The session the work ran in, when there was one. */
  readonly sessionId: Id | null;
  /** The session's title, when the reader can see that session (a session is its person's). */
  readonly sessionTitle: string | null;
  /** Who it was for (a display name), or null (a runner's frame names no person). */
  readonly person: string | null;
  readonly destinationKind: DataTrailDestinationKind;
  /** The vendor, host or remote host: never a full URL. */
  readonly destination: string;
  readonly outcome: DataTrailOutcome;
  /** A model id, a tool's name or the reason it was blocked. */
  readonly detail: string | null;
  readonly bytes: number | null;
}

/** "Where this project's information went" (A4b.5): the trail beside the blocks that apply. */
export interface CodeProjectDataTrail {
  /** The project's own blocks. */
  readonly projectBlocks: readonly GovernanceBlock[];
  /** Its organisation's (they apply here too; changed on Admin › Governance). */
  readonly orgBlocks: readonly GovernanceBlock[];
  /** Whether the reader may change the project's blocks. */
  readonly canChange: boolean;
  /** `local`: commands run on this machine directly, where sandbox traffic cannot be tracked or blocked. */
  readonly enforcement: 'sandbox' | 'local';
  /** Newest first, at most 200. */
  readonly items: readonly DataTrailEntry[];
}
