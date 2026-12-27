/**
 * The shape of model routing (docs/design/DESIGN.md § Choosing the model, § Model roles, § AI accounts). Pure data,
 * no I/O: the catalogue, the chains, the pools and the decisions the router returns. A1c.1–A1c.4 add the pure
 * functions over these; AutoHUB's AI Manager (C1c.1) reuses both.
 *
 * Two questions, kept apart: the TIER and the role's CHAIN decide which model answers; the POOL decides who pays.
 * A fallback stays inside its tier; escalation moves up one tier at a time; an account that cannot serve the
 * chosen model is skipped.
 */

/** Ordered weakest to strongest. Frontier has three ways in only (a person, a twice-failed Strong, a large plan). */
export type Tier = 'fast' | 'standard' | 'strong' | 'frontier';
export const TIERS: readonly Tier[] = ['fast', 'standard', 'strong', 'frontier'];

/** What a call is for. */
export type Role =
  'planner' | 'coder' | 'reviewer' | 'extractor' | 'summariser' | 'embedder' | 'reranker' | 'vision' | 'fast';
export const ROLES: readonly Role[] = [
  'planner',
  'coder',
  'reviewer',
  'extractor',
  'summariser',
  'embedder',
  'reranker',
  'vision',
  'fast',
];

/** What a model can do; a chain entry lacking a capability the call needs is skipped. */
export type Capability =
  'tools' | 'images' | 'documents' | 'reasoning' | 'embeddings' | 'rerank' | 'prompt-cache' | 'decision';

export type VendorKind =
  'anthropic' | 'openai-compatible' | 'fireworks' | 'ollama' | 'local' | 'cloudflare' | 'aimlapi';

/** Per million tokens, in the price's currency (USD unless stated). */
export interface ModelPrice {
  readonly currency: string;
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok: number | null;
  readonly cacheWritePerMTok: number | null;
  /** ISO 8601 date the price took effect (prices are effective-dated, as AutoHUB's `AiModelPrice`). */
  readonly effectiveFrom: string;
}

/**
 * How the tier was set. `benchmark`: placed by a measured result (A0.8, Later); `manual`: placed by hand, which is
 * every open-weight entry in W1 (stated at the boundary); `vendor`: the vendor's own family (Haiku / Sonnet / Opus).
 */
export type TierSource = 'vendor' | 'benchmark' | 'manual';

export interface CatalogueEntry {
  /** Stable id used everywhere (`anthropic/claude-sonnet-5-5`). */
  readonly id: string;
  readonly vendor: VendorKind;
  /** The id the vendor's API takes. */
  readonly vendorModel: string;
  readonly displayName: string;
  readonly tier: Tier;
  readonly tierSource: TierSource;
  readonly capabilities: readonly Capability[];
  readonly contextTokens: number;
  readonly maxOutputTokens: number;
  /** Null: no price known; the ledger then names the gap, never records a zero. */
  readonly price: ModelPrice | null;
  /** An embedding model's own vector size (Qwen3 Embedding 8B: 4096); absent for every other model. */
  readonly embeddingDimensions?: number;
}

/** How hard a chain entry's model thinks; absent: the model's own default. The same four words as `/effort`. */
export type ChainEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** One link of a role's ordered chain: primary first, then fallbacks. */
export interface ChainEntry {
  readonly modelId: string;
  /** Capabilities this entry must have for this role (in addition to what the call asks for). */
  readonly requires?: readonly Capability[];
  /** Applied to every call that runs on this entry (a session's or ladder's own effort wins); absent: model default. */
  readonly effort?: ChainEffort;
}

export interface Chain {
  readonly role: Role;
  /** A feature key's own chain overrides the role's (AutoHUB's AI Manager feature keys). */
  readonly featureKey: string | null;
  readonly entries: readonly ChainEntry[];
}

/** Why a fallback fired. */
export type FallbackTrigger =
  | 'error'
  | 'timeout'
  | 'rate-limit'
  | 'too-long'
  | 'circuit-open'
  | 'missing-capability'
  | 'account-unavailable'
  /** The model's vendor is blocked for this work, or outside the organisation's AI policy (A4b.1, A4b.4). */
  | 'blocked'
  /** The chain names a model the catalogue no longer has: its vendor stopped listing it (a retired model). */
  | 'not-listed';

/** One hop of a call, written to the ledger row so "which model actually answered" stays true. */
export interface HopRecord {
  readonly modelId: string;
  readonly accountId: string | null;
  readonly tier: Tier;
  /** Why this hop was left; null on the hop that answered. */
  readonly trigger: FallbackTrigger | null;
  /** Free detail (the vendor's status, the missing capability); never a secret or prompt content. */
  readonly detail: string | null;
  readonly at: string;
}

/** `claude-subscription`, `chatgpt-subscription`: a person's own plan, only ever used by its own vendor's binary. */
export type AccountKind = 'api-key' | 'claude-subscription' | 'chatgpt-subscription';

export type AccountStatus =
  | { readonly kind: 'active' }
  | { readonly kind: 'limited'; readonly until: string; readonly reason: RolloverReason }
  | { readonly kind: 'over-budget'; readonly until: string | null }
  | { readonly kind: 'revoked' };

/** A reference to an account: the router never sees a secret, only what it needs to choose. */
export interface AccountRef {
  readonly id: string;
  readonly kind: AccountKind;
  readonly label: string;
  readonly vendor: VendorKind;
  /** Models (catalogue ids) this account can serve; empty = every model of its vendor. */
  readonly serves: readonly string[];
  readonly status: AccountStatus;
}

/** Where a pool is attached, most specific first. A host inserts its own levels (AutoHUB: Launch Site, chat project). */
export type PoolLevel = 'project' | 'organization' | 'person' | 'server' | `host:${string}`;

export interface Pool {
  readonly level: PoolLevel;
  /** The container's id at that level (project id, organization id…); null for the server default. */
  readonly ownerId: string | null;
  /** Ordered: tried first to last. Default order is subscriptions, then API keys. */
  readonly accountIds: readonly string[];
  /** Strict by default: never borrow outside the pool. A named fallback pool is an explicit setting. */
  readonly borrowFrom: { readonly level: PoolLevel; readonly ownerId: string | null } | null;
}

/** What counts as an account being spent. */
export type RolloverReason = 'rate-limit' | 'billing' | 'budget' | 'usage-limit' | 'key-rejected';

/** The router's answer when an account signals it is spent. Moves happen at a step boundary, never mid tool call. */
export type RolloverDecision =
  | {
      readonly kind: 'next-account';
      readonly accountId: string;
      readonly poolPosition: number;
      readonly borrowed: boolean;
      /** The spent account, marked limited until its reset. */
      readonly limited: { readonly accountId: string; readonly until: string; readonly reason: RolloverReason };
    }
  | {
      /** Every account in the pool is used up: the work parks with a notice; it never moves to another pool. */
      readonly kind: 'park';
      readonly until: string | null;
      readonly reason: RolloverReason;
    };

/** Why an account was chosen, recorded on the ledger row beside the account id. */
export interface BillingReason {
  readonly accountId: string;
  readonly poolLevel: PoolLevel;
  readonly poolOwnerId: string | null;
  readonly poolPosition: number;
  readonly borrowed: boolean;
}

/** A tier request from a parent agent: a higher tier than the router's needs a written reason. */
export interface TierRequest {
  readonly tier: Tier;
  readonly reason: string | null;
}
