/**
 * Roles and ordered chains, and the walk over them (A1c.3, A1c.4). A role's chain lists models primary first; a call
 * walks it, and every hop it leaves is recorded. Rules, all from § Choosing the model:
 *  - a fallback STAYS INSIDE ITS TIER (the next model of the same tier; the same model on another account is the
 *    pool's business, not the chain's);
 *  - an entry lacking a capability the call needs is skipped, and the skip is a recorded hop;
 *  - escalation moves one tier up, to the first chain entry of that tier, and never skips a tier;
 *  - an entry whose vendor is BLOCKED for the work, or outside the organisation's AI policy (A4b.1, A4b.4), is
 *    skipped rather than failed, and the skip is a recorded hop naming why (`trigger: 'blocked'`), so the walk says it
 *    did. A blocked entry is never a candidate: the call goes to the next usable entry of the same tier.
 */
import { DEFAULT_CATALOGUE, hasCapabilities, isSelfHosted, type Catalogue } from './catalogue.ts';
import { nextStrongerTier, type EscalationContext } from './tiers.ts';
import { ROLES } from './types.ts';
import type {
  CatalogueEntry,
  Capability,
  Chain,
  ChainEffort,
  ChainEntry,
  FallbackTrigger,
  HopRecord,
  Role,
  Tier,
  VendorKind,
} from './types.ts';

/**
 * What each job's default chain is FOR: the tiers it draws from (its primary tier first; later tiers are where an
 * escalation goes) and what every entry must do. The default chain itself is built from what this deployment can
 * actually use (`defaultChains`): a job's intent survives a missing vendor, its models do not.
 */
export interface RoleIntent {
  readonly tiers: readonly Tier[];
  readonly requires?: readonly Capability[];
  /** The effort every entry of this job's DEFAULT chain carries (the reviewer answers one verdict: low). */
  readonly effort?: ChainEffort;
}

export const ROLE_INTENTS: Readonly<Record<Role, RoleIntent>> = {
  planner: { tiers: ['strong', 'frontier'] },
  coder: { tiers: ['standard', 'strong'], requires: ['tools'] },
  reviewer: { tiers: ['fast', 'standard'], effort: 'low' },
  extractor: { tiers: ['fast'] },
  summariser: { tiers: ['fast'] },
  embedder: { tiers: ['fast', 'standard'], requires: ['embeddings'] },
  reranker: { tiers: ['fast', 'standard'], requires: ['rerank'] },
  vision: { tiers: ['standard', 'strong'], requires: ['images'] },
  fast: { tiers: ['fast'] },
};

/** The order vendors are tried in, inside one tier: the first vendor with a usable model of that tier goes first. */
export const VENDOR_ORDER: readonly VendorKind[] = ['anthropic', 'fireworks', 'openai-compatible', 'ollama', 'local'];

/**
 * The model each vendor is known for at each tier. A vendor with none named here at a tier (or whose named one it no
 * longer lists) is represented by the newest model its own list places at that tier.
 */
export const PREFERRED_MODELS: Readonly<Record<Tier, readonly string[]>> = {
  frontier: ['anthropic/claude-fable-5-2', 'fireworks/kimi-k3p1-pro'],
  strong: ['anthropic/claude-opus-5-5', 'fireworks/kimi-k3', 'openai/gpt-5'],
  standard: ['anthropic/claude-sonnet-5-5', 'fireworks/glm-5p3', 'openai/gpt-5-mini'],
  fast: [
    'anthropic/claude-haiku-5-5',
    'fireworks/qwen3-embedding-8b',
    'fireworks/qwen3-reranker-8b',
    'openai/text-embedding-3-small',
  ],
};

export interface DefaultChainSource {
  /** The models that may be routed to now: the usable catalogue (a model its vendor no longer lists is not here). */
  readonly models: readonly CatalogueEntry[];
  /** Whether an account this organisation can bill serves the model. Default: every model (no accounts known). */
  readonly payable?: (modelId: string) => boolean;
  /** When each model was published (ms), to pick a vendor's newest model of a tier; absent: catalogue order. */
  readonly createdAt?: ReadonlyMap<string, number>;
}

/**
 * Whether a model fits a job: it does what the job requires, and it embeds (or reranks) exactly when the job is
 * embedding (or reranking).
 */
function fitsRole(entry: CatalogueEntry, intent: RoleIntent): boolean {
  const requires = intent.requires ?? [];
  // A decision model answers choices, never text: it never does a job.
  if (entry.capabilities.includes('decision')) return false;
  if (!hasCapabilities(entry, requires)) return false;
  return (
    entry.capabilities.includes('embeddings') === requires.includes('embeddings') &&
    entry.capabilities.includes('rerank') === requires.includes('rerank')
  );
}

/**
 * Each job's default chain, from what can run here: for each of the job's tiers, one model per vendor that has a
 * paying account, the vendor's known model for that tier where it still lists it, else its newest model of that tier.
 * Nothing retired, nothing nobody can pay for; a job no usable model can do gets an empty chain (the caller says so).
 * A self-hosted model (`isSelfHosted`: Ollama, a `local` server, a $0 model on an OpenAI-compatible llama.cpp server)
 * is used for a job only when no hosted model can do it: a chain's same-tier fallbacks never fall from a hosted model
 * to a person's own GPU, which is slow to start and may be busy with their own work (it is picked by name instead).
 * Never stored: an organisation's own chain is a row, and a default follows the accounts and the catalogue.
 */
export function defaultChains(source: DefaultChainSource): Chain[] {
  const payable = source.payable ?? (() => true);
  const usable = source.models.filter((entry) => payable(entry.id));
  const byId = new Map(usable.map((entry) => [entry.id, entry]));
  const newest = (a: CatalogueEntry, b: CatalogueEntry): number =>
    (source.createdAt?.get(b.id) ?? 0) - (source.createdAt?.get(a.id) ?? 0);
  return ROLES.map((role): Chain => {
    const intent = ROLE_INTENTS[role];
    const pick = (selfHosted: boolean): CatalogueEntry[] => {
      const picked: CatalogueEntry[] = [];
      for (const tier of intent.tiers) {
        for (const vendor of VENDOR_ORDER) {
          const fits = (entry: CatalogueEntry | undefined): entry is CatalogueEntry =>
            entry?.vendor === vendor &&
            entry.tier === tier &&
            isSelfHosted(entry) === selfHosted &&
            fitsRole(entry, intent) &&
            !picked.includes(entry);
          const known = PREFERRED_MODELS[tier].map((id) => byId.get(id)).find(fits);
          const choice = known ?? usable.filter(fits).sort(newest)[0];
          if (choice !== undefined) picked.push(choice);
        }
      }
      return picked;
    };
    const hosted = pick(false);
    return chain(
      role,
      (hosted.length > 0 ? hosted : pick(true)).map((entry) => entry.id),
      intent.requires,
      intent.effort,
    );
  });
}

/**
 * The chains every vendor could fill: what `defaultChains` builds from the shipped catalogue when every model can be
 * paid for. The intent, written out; what a deployment actually runs is `defaultChains` over its own accounts.
 */
export const DEFAULT_CHAINS: readonly Chain[] = defaultChains({ models: DEFAULT_CATALOGUE });

function chain(role: Role, models: readonly string[], requires?: readonly Capability[], effort?: ChainEffort): Chain {
  return {
    role,
    featureKey: null,
    entries: models.map((modelId): ChainEntry => ({
      modelId,
      ...(requires === undefined ? {} : { requires }),
      ...(effort === undefined ? {} : { effort }),
    })),
  };
}

/** The chain for a role, with a feature key's own chain first when one exists. Null when neither is configured. */
export function chainFor(chains: readonly Chain[], role: Role, featureKey: string | null = null): Chain | null {
  if (featureKey !== null) {
    const own = chains.find((candidate) => candidate.role === role && candidate.featureKey === featureKey);
    if (own !== undefined) return own;
  }
  return chains.find((candidate) => candidate.role === role && candidate.featureKey === null) ?? null;
}

export interface Candidate {
  readonly modelId: string;
  readonly tier: Tier;
  /** The chain entry's own effort, when it names one. */
  readonly effort?: ChainEffort;
}

export interface ChainWalk {
  /** The tier the call runs at: the first usable entry's (or the one asked for). */
  readonly tier: Tier;
  /** Usable models in order; `candidates[0]` is the primary, the rest are same-tier fallbacks. */
  readonly candidates: readonly Candidate[];
  /** Entries left unused because they lack a capability, one hop each (never a secret, never prompt content). */
  readonly skipped: readonly HopRecord[];
}

export interface WalkOptions {
  /** What the call needs (images, tools…): in addition to each entry's own `requires`. */
  readonly needs?: readonly Capability[];
  /** Pin the tier (the router chose it); otherwise the first capable entry's tier. */
  readonly tier?: Tier;
  /** Every capable entry is a candidate whatever its tier (a reviewer check: a slow cheap model falls to the next). */
  readonly anyTier?: boolean;
  readonly now: string;
  /**
   * Why this model may not be used for this work (a block on its vendor, the AI policy), or null when it may. A
   * blocked entry is skipped with a `blocked` hop carrying the reason; it never fails the walk on its own.
   */
  readonly blocked?: (modelId: string) => string | null;
  /**
   * Why no account can pay for this model, or null when one can. An unpaid entry is skipped with an
   * `account-unavailable` hop, so a chain that names a vendor this deployment has no key for says so on every run.
   */
  readonly unpaid?: (modelId: string) => string | null;
  /**
   * Every model ever known (the shipped list and the vendors' own), for the tier of an entry the usable catalogue no
   * longer has: such an entry is skipped with a `not-listed` hop, never silently.
   */
  readonly known?: Catalogue;
}

/** The vendor a catalogue id names (`anthropic/claude-sonnet-5-5` → `anthropic`): what blocks and policies name. */
export function vendorOfModel(modelId: string): string {
  const slash = modelId.indexOf('/');
  return slash <= 0 ? modelId : modelId.slice(0, slash);
}

/** Walks a chain: capability skips are recorded, off-tier entries are not candidates (a fallback never changes tier). */
export function walkChain(
  entries: readonly ChainEntry[],
  catalogue: Catalogue,
  options: WalkOptions,
): ChainWalk | null {
  const skipped: HopRecord[] = [];
  const capable: Candidate[] = [];
  for (const entry of entries) {
    const model = catalogue.get(entry.modelId);
    if (model === undefined) {
      // A retired model (its vendor no longer lists it) or one this deployment has never heard of.
      const tier = options.known?.get(entry.modelId)?.tier ?? options.tier ?? 'standard';
      skipped.push(hop(entry.modelId, tier, 'not-listed', 'its vendor no longer lists it', options.now));
      continue;
    }
    const unpaid = options.unpaid?.(model.id) ?? null;
    if (unpaid !== null) {
      skipped.push(hop(model.id, model.tier, 'account-unavailable', unpaid, options.now));
      continue;
    }
    const refusal = options.blocked?.(model.id) ?? null;
    if (refusal !== null) {
      skipped.push(hop(model.id, model.tier, 'blocked', refusal, options.now));
      continue;
    }
    const needs = [...(options.needs ?? []), ...(entry.requires ?? [])];
    if (!hasCapabilities(model, needs)) {
      const missing = needs.filter((need) => !model.capabilities.includes(need));
      skipped.push(hop(model.id, model.tier, 'missing-capability', `missing ${missing.join(', ')}`, options.now));
      continue;
    }
    capable.push({
      modelId: model.id,
      tier: model.tier,
      ...(entry.effort === undefined ? {} : { effort: entry.effort }),
    });
  }
  const first = capable[0];
  if (first === undefined) return null;
  const tier = options.tier ?? first.tier;
  const candidates = options.anyTier === true ? capable : capable.filter((candidate) => candidate.tier === tier);
  if (candidates.length === 0) return null;
  return { tier, candidates, skipped };
}

export function hop(
  modelId: string,
  tier: Tier,
  trigger: FallbackTrigger | null,
  detail: string | null,
  at: string,
  accountId: string | null = null,
): HopRecord {
  return { modelId, accountId, tier, trigger, detail, at };
}

/**
 * Escalation: the first usable entry of the NEXT stronger tier, or null when the chain has none, the cap forbids it
 * or Frontier is not entered by one of its three ways. Never jumps two tiers.
 */
export function escalate(
  entries: readonly ChainEntry[],
  catalogue: Catalogue,
  from: Tier,
  options: WalkOptions & EscalationContext,
): ChainWalk | null {
  const next = nextStrongerTier(from, options);
  if (next === null) return null;
  return walkChain(entries, catalogue, { ...options, tier: next });
}

/** The tier a Fast or Standard task may drop to when a person allows it after its tier ran out; never below Fast. */
export function dropOneTier(tier: Tier): Tier | null {
  return tier === 'standard' ? 'fast' : null;
}
