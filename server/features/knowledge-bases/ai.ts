/**
 * Which embedder and which reranker the project index uses for a person in a project (docs/architecture/
 * knowledge-index.md › Providers; docs/architecture/knowledge-rerank.md). ONE place decides both, with which key, and
 * wraps the embedder in governance (vendor blocks, the AI policy, the trail), the ledger and the account pause, so
 * the index, the search and the status agree. The reranker is governed per call by ./rerank/governed.ts.
 *
 * One key order for both (A5.40):
 *   0. the job picked in Lab › Models (the Embedder or the Reranker chain, one model: ./picked-model.ts), paid by an
 *      account that serves it; a picked model that cannot run stops the job, and none of the steps below is tried;
 *   1. an explicit setting: KNOWLEDGE_RERANK_PROVIDER (fireworks | voyage | cohere | openai-compatible | none, with
 *      KNOWLEDGE_RERANK_MODEL / _URL / _KEY) for the reranker; MEMORY_EMBEDDINGS_URL + _KEY for the embedder;
 *   2. a Fireworks key the person saved as an AI account (the vault);
 *   3. the environment: FIREWORKS_API_KEY or the environment's Fireworks account (the embedder takes
 *      OPENAI_API_KEY first, as memory does);
 *   4. the reranker only: VOYAGE_API_KEY (rerank-2.5), else COHERE_API_KEY (rerank-v5.0-pro);
 *   5. none: search keeps its fused order, or answers by words and symbols, and says so.
 *
 * Governance names each destination by the URL it really goes to (`vendorOfUrl`): a key pointed at another host is
 * that host, never assumed to be a known vendor. A key whose account the vendor refused is paused for both
 * (./rerank/cooldown.ts). Work for nobody (a background index job) is ledgered under the base's owner.
 *
 * A test process never infers a provider from a key in the developer's shell: like `embedderChoice`, only an explicit
 * setting names one there (the config a test server loads carries no shell keys anyway).
 */
import { sql, type Kysely } from 'kysely';
import {
  ApiEmbedder,
  CODE_QUERY_INSTRUCTION,
  CohereCompatibleReranker,
  embeddingQueryText,
  EmbeddingHttpError,
  FireworksReranker,
  safeEmbed,
  VoyageReranker,
} from '@cuckcode/memory';
import type { ApiEmbedderConfig, EmbedderPort, RerankerPort } from '@cuckcode/memory';
import { servicePrice } from '@cuckcode/model-routing';
import type { ModelChainInUse } from '../../../src/api/contract/index.ts';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import type { Actor } from '../accounts/service.ts';
import { vendorKeyFor, type VendorKey } from '../accounts/vendor-key.ts';
import { governedEmbedder, type GateActor } from '../governance/gates.ts';
import { EMBEDDING_DIMENSIONS, embedderChoice, embedLimits } from '../memory/engine.ts';
import {
  ACCOUNT_REFUSALS,
  accountNote,
  accountRefusal,
  keyFingerprint,
  noteAccountRefusal,
  noteTransient,
  transientPaused,
} from './rerank/cooldown.ts';
import { keptVectorsOf } from './embedder-keep.ts';
import { pickedService, type PickedService, type ServiceRole } from './picked-model.ts';
import { catalogueIdOf, daySpendUsd, knowledgeLedgerRow, usdPerMillionInput } from './rerank/spend.ts';

/** Whose work it is: the org's policy and the project's blocks apply, and the trail and the ledger name them. */
export interface KnowledgeAIScope {
  readonly orgId: string;
  readonly projectId: string | null;
  /** The person the work is for; null for a background index job (the base's owner is used for the ledger). */
  readonly userId: string | null;
  readonly sessionId?: string | null;
  /**
   * The handle reads and writes go through: a tenant route's transaction (`ctx.db`) when called inside one (a query
   * on the bare handle would wait for it forever), else the bare handle (`services.db`).
   */
  readonly db?: Kysely<CoreTables>;
}

export interface KnowledgeAI {
  /** Null: no embedder (or one that may not be used here); the words index still answers. */
  readonly embedder: EmbedderPort | null;
  /** Why there is no embedder, in words (`no embedder: add a Fireworks or OpenAI key`, a pause's sentence …). */
  readonly embedderNote: string | null;
  /** The reranker's stable id (`fireworks:accounts/fireworks/models/qwen3-reranker-8b`), or null. */
  readonly rerankerId: string | null;
  /** What the status line says about the reranker: where its key came from, or why there is none. */
  readonly rerankerNote: string | null;
  /**
   * The embedder's price in US dollars per million input tokens, for the spend guard's estimate (./index/embed.ts);
   * null or absent: unknown, and the first embedding runs without an estimate.
   */
  readonly embedUsdPerMillionTokens?: number | null;
  /**
   * Texts per embedding request in an index run (MEMORY_EMBEDDINGS_BATCH, else 64 against a vendor's API and 16
   * against a local or OpenAI-compatible server: memory/engine.ts › embedLimits); absent: the index's default.
   */
  readonly embedBatchSize?: number;
  /** The Embedder's model in use and where it comes from (Lab › Models shows it); absent from a test's stand-in. */
  readonly embedderInUse?: ServiceInUse;
  /** The same for the Reranker. */
  readonly rerankerInUse?: ServiceInUse;
}

/** A job's model in use, as Lab › Models shows it (the re-embed's progress is added there). */
export type ServiceInUse = Omit<ModelChainInUse, 'reembed' | 'kept'>;

export interface KnowledgeAIOptions {
  /** The environment memory's embedder choice reads (default: the process's). */
  readonly env?: NodeJS.ProcessEnv;
  /** Test seam: every adapter's fetch. */
  readonly fetch?: typeof fetch;
  /** `embedder`: only the embedder is wanted (memory): the reranker is not looked up. */
  readonly only?: 'embedder';
  /** The embedder's OWN id, ignoring an unindexed change's kept vectors (./embedder-keep.ts): a save compares it. */
  readonly ownId?: boolean;
}

export const FIREWORKS_EMBED_MODEL = 'accounts/fireworks/models/qwen3-embedding-8b';
const FIREWORKS_API = 'https://api.fireworks.ai/inference/v1';

const KNOWN_HOSTS: Readonly<Record<string, string>> = {
  'api.fireworks.ai': 'fireworks',
  'api.openai.com': 'openai',
  'api.voyageai.com': 'voyage',
  'api.cohere.com': 'cohere',
  'api.cohere.ai': 'cohere',
  'api.anthropic.com': 'anthropic',
};
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * The governance name of the place `url` sends to: a known vendor's API host is that vendor, this machine is
 * `local`, and any other host is ITSELF (`embeddings.example.com`): a block or an allowlist then names it, and an
 * allowlist of vendors refuses it (closed, never silently filed as a vendor it is not).
 */
export function vendorOfUrl(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'unknown-host';
  }
  if (LOOPBACK.has(host) || host.endsWith('.localhost')) return 'local';
  return KNOWN_HOSTS[host] ?? host;
}

/**
 * Whether `url` is a server of this machine or its network (loopback, a private or carrier-grade NAT address, a
 * `.local`/`.lan`/`.internal`/`.home.arpa` name, a single-label host): self-hosted, so it costs nothing per token.
 */
export function selfHostedUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (LOOPBACK.has(host) || host === '::1' || host.endsWith('.localhost')) return true;
  if (/\.(local|lan|internal|home\.arpa)$/.test(host) || !host.includes('.')) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (ip === null) return /^f[cd][0-9a-f]{2}:/.test(host);
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

const VENDOR_NAMES = new Set(Object.values(KNOWN_HOSTS));

/**
 * The id a base's vectors are recorded under (`knowledge_embeddings.model`, with the dimensions beside it): the
 * model name for a known vendor's API (as before, so their vectors stay valid), else `<where>/<model>`
 * (`local/…`, `10.20.12.141/qwen3-embedding-8b`): two servers answering under one model name (a local Q4 and a
 * vendor's full-precision weights) never share vectors, and a change of server re-embeds.
 */
export function embedderIdOf(vendor: string, model: string): string {
  return VENDOR_NAMES.has(vendor) ? model : `${vendor}/${model}`;
}

/** Where the reranker's key came from, for the status line. */
export type RerankerSource =
  | 'chain'
  | 'KNOWLEDGE_RERANK_PROVIDER'
  | 'account'
  | 'environment-account'
  | 'FIREWORKS_API_KEY'
  | 'VOYAGE_API_KEY'
  | 'COHERE_API_KEY';

export interface RerankerChoice {
  readonly reranker: RerankerPort;
  readonly source: RerankerSource;
  /** Who pays, for the ledger row: the `ai_accounts` id (null for a key from the environment) and its label. */
  readonly account: { readonly accountId: string | null; readonly accountLabel: string | null };
  /** The key's fingerprint (./rerank/cooldown.ts): what an account refusal pauses. */
  readonly keyFingerprint: string;
}

/** Who the work is for: the organisation, the person the ledger and trail name, and their accounts' actor. */
export interface KnowledgeWho {
  readonly orgId: string | null;
  readonly userId: string | null;
  readonly actor: Actor | null;
}

/**
 * The person a call is ledgered under: the scope's person, else (background work) the base's owner, else the
 * project's owner or creator, else the one person of this machine in its own organisation. Null: nobody, and the
 * ledger says so (./rerank/spend.ts).
 */
export async function ledgerUserOf(db: Kysely<CoreTables>, scope: KnowledgeAIScope): Promise<string | null> {
  if (scope.userId !== null && isUuid(scope.userId)) return scope.userId;
  if (scope.projectId !== null && isUuid(scope.projectId)) {
    try {
      const base = await sql<{ owner_id: string | null }>`
        select b.owner_id from knowledge_index_state s join knowledge_bases b on b.id = s.knowledge_base_id
         where s.project_id = ${scope.projectId}`.execute(db);
      const baseOwner = base.rows[0]?.owner_id ?? null;
      if (baseOwner !== null) return baseOwner;
      const project = await sql<{ owner_id: string | null; created_by: string | null }>`
        select owner_id, created_by from code_projects where id = ${scope.projectId}`.execute(db);
      const row = project.rows[0];
      const owner = row?.owner_id ?? row?.created_by ?? null;
      if (owner !== null) return owner;
    } catch {
      // a server without one of these tables (a test of one module): the fallback below decides
    }
  }
  return scope.orgId === LOCAL_ORG_ID ? LOCAL_USER_ID : null;
}

export async function knowledgeWho(db: Kysely<CoreTables>, scope: KnowledgeAIScope): Promise<KnowledgeWho> {
  const orgId = isUuid(scope.orgId) ? scope.orgId : null;
  const userId = await ledgerUserOf(db, scope);
  // Background work and a person's work read accounts the same way: the person's own, and the organisation's that
  // no rule closes (never as a manager: nobody chose to spend a manager's reach here).
  const actor: Actor | null = orgId === null || userId === null ? null : { userId, orgId, manager: false, roleId: '' };
  return { orgId, userId, actor };
}

const NO_RERANKER = 'no reranker: add a Fireworks key (an AI account), or set VOYAGE_API_KEY or COHERE_API_KEY';

/** The reranker the configuration and the person's accounts give (null with the reason in words). */
export async function rerankerChoice(
  services: AppServices,
  db: Kysely<CoreTables>,
  actor: Actor | null,
  options: KnowledgeAIOptions = {},
  orgId: string | null = actor?.orgId ?? null,
): Promise<{
  readonly choice: RerankerChoice | null;
  readonly note: string | null;
  /** The organisation's picked reranker (Lab › Models), when it picked one: null means the environment's applies. */
  readonly picked: PickedService | null;
}> {
  const fetchOpt = options.fetch === undefined ? {} : { fetch: options.fetch };
  // 0. the Reranker job's picked model: used, or reranking stops; never another reranker in its place.
  const picked = await pickedService(services, db, orgId, actor, 'reranker', selfHostedUrl);
  if (picked !== null) {
    if (picked.state !== 'ready')
      return { choice: null, note: pickedStopNote('reranker', picked, 'results keep their search order'), picked };
    const { entry, key } = picked;
    const apiKey = key.apiKey.reveal();
    const reranker: RerankerPort =
      entry.vendor === 'fireworks'
        ? new FireworksReranker({ apiKey, baseUrl: key.baseUrl, model: entry.vendorModel, ...fetchOpt })
        : new CohereCompatibleReranker({
            apiKey,
            keyless: key.keyless,
            baseUrl: key.baseUrl,
            vendor: vendorOfUrl(key.baseUrl),
            model: entry.vendorModel,
            ...fetchOpt,
          });
    return {
      choice: {
        reranker,
        source: 'chain',
        account: { accountId: key.accountId, accountLabel: key.accountLabel },
        keyFingerprint: keyFingerprint(key.keyless ? key.baseUrl : apiKey),
      },
      note: null,
      picked,
    };
  }
  const fromEnvironment = await environmentReranker(services, db, actor, options);
  return { ...fromEnvironment, picked: null };
}

/** Why a picked model does not run, in the status line's words (it is never replaced by another). */
export function pickedStopNote(role: ServiceRole, picked: PickedService, meanwhile: string): string {
  const name = picked.entry?.displayName ?? picked.modelId;
  const why =
    picked.state === 'not-listed'
      ? 'its vendor no longer lists it'
      : 'no account you can bill serves it (add one, or pick another model in Lab › Models)';
  return `the ${role} picked in Lab › Models (${name}) can't run: ${why}. It is never swapped for another, so ${meanwhile}`;
}

/** The reranker the environment and the person's Fireworks account give (no Reranker picked). */
async function environmentReranker(
  services: AppServices,
  db: Kysely<CoreTables>,
  actor: Actor | null,
  options: KnowledgeAIOptions,
): Promise<{ readonly choice: RerankerChoice | null; readonly note: string | null }> {
  const config = services.config;
  const fetchOpt = options.fetch === undefined ? {} : { fetch: options.fetch };
  const model = config.KNOWLEDGE_RERANK_MODEL === undefined ? {} : { model: config.KNOWLEDGE_RERANK_MODEL };
  // A URL set for a named vendor's adapter is governed as the host it points at, not as that vendor.
  const at = () =>
    config.KNOWLEDGE_RERANK_URL === undefined
      ? {}
      : { baseUrl: config.KNOWLEDGE_RERANK_URL, vendor: vendorOfUrl(config.KNOWLEDGE_RERANK_URL) };
  const env = (accountLabel: string) => ({ accountId: null, accountLabel });
  const choose = (
    reranker: RerankerPort,
    source: RerankerSource,
    account: RerankerChoice['account'],
    apiKey: string,
  ): { readonly choice: RerankerChoice; readonly note: null } => ({
    choice: { reranker, source, account, keyFingerprint: keyFingerprint(apiKey) },
    note: null,
  });
  const provider = config.KNOWLEDGE_RERANK_PROVIDER;
  if (provider === 'none') return { choice: null, note: 'reranking is off (KNOWLEDGE_RERANK_PROVIDER=none)' };
  if (provider !== undefined) {
    const explicit = config.KNOWLEDGE_RERANK_KEY;
    const from = 'KNOWLEDGE_RERANK_PROVIDER' as const;
    if (provider === 'fireworks') {
      if (explicit !== undefined)
        return choose(
          new FireworksReranker({ apiKey: explicit, ...model, ...at(), ...fetchOpt }),
          from,
          env('KNOWLEDGE_RERANK_KEY'),
          explicit,
        );
    } else if (provider === 'voyage') {
      const key = explicit ?? config.VOYAGE_API_KEY;
      if (key === undefined) return { choice: null, note: 'KNOWLEDGE_RERANK_PROVIDER=voyage needs VOYAGE_API_KEY' };
      return choose(new VoyageReranker({ apiKey: key, ...model, ...at(), ...fetchOpt }), from, env('Voyage key'), key);
    } else if (provider === 'cohere') {
      const key = explicit ?? config.COHERE_API_KEY;
      if (key === undefined) return { choice: null, note: 'KNOWLEDGE_RERANK_PROVIDER=cohere needs COHERE_API_KEY' };
      return choose(
        new CohereCompatibleReranker({ apiKey: key, ...model, ...at(), ...fetchOpt }),
        from,
        env('Cohere key'),
        key,
      );
    } else {
      const base = config.KNOWLEDGE_RERANK_URL;
      if (base === undefined)
        return { choice: null, note: 'KNOWLEDGE_RERANK_PROVIDER=openai-compatible needs KNOWLEDGE_RERANK_URL' };
      return choose(
        new CohereCompatibleReranker({
          apiKey: explicit ?? '',
          keyless: true,
          baseUrl: base,
          vendor: vendorOfUrl(base),
          model: config.KNOWLEDGE_RERANK_MODEL ?? 'reranker',
          ...fetchOpt,
        }),
        from,
        env('Reranker server'),
        explicit ?? '',
      );
    }
  }
  // Fireworks: the person's account (vault, else the environment's), then FIREWORKS_API_KEY.
  const account = actor === null ? null : await vendorKeyFor(services, db, actor, 'fireworks');
  if (account !== null) {
    const apiKey = account.apiKey.reveal();
    return choose(
      new FireworksReranker({ apiKey, baseUrl: account.baseUrl, ...model, ...fetchOpt }),
      account.source,
      { accountId: account.accountId, accountLabel: account.accountLabel },
      apiKey,
    );
  }
  if (config.FIREWORKS_API_KEY !== undefined && config.FIREWORKS_BASE_URL.replace(/\/+$/, '') === FIREWORKS_API)
    return choose(
      new FireworksReranker({ apiKey: config.FIREWORKS_API_KEY, ...model, ...fetchOpt }),
      'FIREWORKS_API_KEY',
      env('Fireworks key from the environment'),
      config.FIREWORKS_API_KEY,
    );
  if (provider === 'fireworks')
    return { choice: null, note: 'KNOWLEDGE_RERANK_PROVIDER=fireworks: no Fireworks key is held' };
  if (config.VOYAGE_API_KEY !== undefined)
    return choose(
      new VoyageReranker({ apiKey: config.VOYAGE_API_KEY, ...fetchOpt }),
      'VOYAGE_API_KEY',
      env('Voyage key'),
      config.VOYAGE_API_KEY,
    );
  if (config.COHERE_API_KEY !== undefined)
    return choose(
      new CohereCompatibleReranker({ apiKey: config.COHERE_API_KEY, ...fetchOpt }),
      'COHERE_API_KEY',
      env('Cohere key'),
      config.COHERE_API_KEY,
    );
  return { choice: null, note: NO_RERANKER };
}

interface EmbedderPick {
  readonly config: Omit<ApiEmbedderConfig, 'onUsage'>;
  readonly vendor: string;
  /** Texts per request in an index run (memory/engine.ts › embedLimits). */
  readonly batchSize: number;
  readonly accountId: string | null;
  readonly label: string;
  /** A server of the person's own network that takes no key: its pauses are keyed by its URL, not a key. */
  readonly keyless?: boolean;
}

/**
 * The embedder for this work: the Embedder job's picked model (Lab › Models) when the organisation picked one, else
 * the environment's. `stopped`: the picked model cannot run; embedding stops (never another embedder in its place).
 */
type EmbedderOutcome =
  | { readonly kind: 'pick'; readonly pick: EmbedderPick; readonly from: 'chain' | 'environment' }
  | { readonly kind: 'stopped'; readonly picked: PickedService }
  | { readonly kind: 'none' };

/** What an ApiEmbedder sends as the key of a server that takes none (it refuses an empty one). */
const KEYLESS = 'none';

async function embedderOutcome(
  services: AppServices,
  db: Kysely<CoreTables>,
  orgId: string | null,
  actor: Actor | null,
  env: NodeJS.ProcessEnv,
): Promise<EmbedderOutcome> {
  const dimensions = embedderDimensions(env);
  const picked = await pickedService(services, db, orgId, actor, 'embedder', selfHostedUrl);
  if (picked === null) {
    const pick = await embedderPick(services, db, actor, env);
    return pick === null ? { kind: 'none' } : { kind: 'pick', pick, from: 'environment' };
  }
  if (picked.state !== 'ready') return { kind: 'stopped', picked };
  const { entry, key } = picked;
  const limits = embedLimits(key.baseUrl, env);
  return {
    kind: 'pick',
    from: 'chain',
    pick: {
      config: {
        baseUrl: key.baseUrl,
        apiKey: key.keyless ? KEYLESS : key.apiKey.reveal(),
        model: entry.vendorModel,
        dimensions,
        timeoutMs: limits.timeoutMs,
      },
      vendor: vendorOfUrl(key.baseUrl),
      batchSize: limits.batchSize,
      accountId: key.accountId,
      label: key.accountLabel,
      keyless: key.keyless,
    },
  };
}

/** The vector size asked for: MEMORY_EMBEDDINGS_DIMENSIONS, else the store's 768 (both paths ask the same). */
export function embedderDimensions(env: NodeJS.ProcessEnv): number {
  return Number(env['MEMORY_EMBEDDINGS_DIMENSIONS'] ?? EMBEDDING_DIMENSIONS) || EMBEDDING_DIMENSIONS;
}

/** The environment's embedder, in the one key order (the module comment): no Embedder is picked. */
async function embedderPick(
  services: AppServices,
  db: Kysely<CoreTables>,
  actor: Actor | null,
  env: NodeJS.ProcessEnv,
): Promise<EmbedderPick | null> {
  const dimensions = embedderDimensions(env);
  const chosen = embedderChoice(env);
  const fromChoice = (): EmbedderPick | null => {
    if (chosen.source === 'none' || chosen.baseUrl === null || chosen.model === null) return null;
    const limits = embedLimits(chosen.baseUrl, env);
    return {
      config: {
        baseUrl: chosen.baseUrl,
        apiKey: chosen.apiKey,
        model: chosen.model,
        dimensions,
        timeoutMs: limits.timeoutMs,
      },
      vendor: vendorOfUrl(chosen.baseUrl),
      batchSize: limits.batchSize,
      accountId: null,
      label: chosen.source,
    };
  };
  const fromAccount = (account: VendorKey): EmbedderPick => ({
    config: {
      baseUrl: account.baseUrl,
      apiKey: account.apiKey.reveal(),
      model: env['MEMORY_EMBEDDINGS_MODEL'] ?? FIREWORKS_EMBED_MODEL,
      dimensions,
      timeoutMs: embedLimits(account.baseUrl, env).timeoutMs,
    },
    vendor: vendorOfUrl(account.baseUrl),
    batchSize: embedLimits(account.baseUrl, env).batchSize,
    accountId: account.accountId,
    label: account.accountLabel,
  });
  // 1. an explicit embeddings server wins
  if (chosen.source === 'MEMORY_EMBEDDINGS_URL') return fromChoice();
  const account = actor === null ? null : await vendorKeyFor(services, db, actor, 'fireworks');
  // 2. a key the person saved
  if (account?.source === 'account') return fromAccount(account);
  // 3. the environment (OPENAI_API_KEY, then FIREWORKS_API_KEY, as memory picks), else its Fireworks account
  return fromChoice() ?? (account === null ? null : fromAccount(account));
}

/**
 * An API embedder whose every call is ledgered (`knowledge.embed`): a fresh adapter per call, so the usage it hears
 * is that call's even with several in flight.
 */
function ledgeredEmbedder(
  config: Omit<ApiEmbedderConfig, 'onUsage'>,
  record: (outcome: 'ok' | 'failed', inputTokens: number | null, chars: number, latencyMs: number) => Promise<unknown>,
): EmbedderPort {
  return {
    model: config.model,
    dimensions: config.dimensions,
    async embed(texts, signal) {
      const chars = texts.reduce((n, t) => n + t.length, 0);
      let tokens: number | null = null;
      const adapter = new ApiEmbedder({
        ...config,
        onUsage: (usage) => {
          tokens = usage.inputTokens;
        },
      });
      const started = Date.now();
      try {
        const vectors = await adapter.embed(texts, signal);
        await record('ok', tokens, chars, Date.now() - started);
        return vectors;
      } catch (error) {
        await record('failed', null, chars, Date.now() - started);
        throw error;
      }
    },
  };
}

/** The embedder's own key in the transient pauses (./rerank/cooldown.ts): a hung embedder never pauses a reranker. */
const embedderPauseKey = (fingerprint: string): string => `embed:${fingerprint}`;

/** True when `signal` was aborted by its caller (a stopped reply), not by a deadline running out. */
function cancelledByCaller(signal: AbortSignal | undefined): boolean {
  if (signal?.aborted !== true) return false;
  const reason: unknown = signal.reason;
  return !(reason instanceof DOMException && reason.name === 'TimeoutError');
}

/**
 * The pauses around an embedder (./rerank/cooldown.ts), as around the reranker: a key the vendor refused
 * (401/402/403/412) is paused for the reranker and the embedder alike, and an embedder that timed out or failed
 * TRANSIENT_LIMIT times in a row is skipped for a minute (a hung vendor would otherwise make every search wait for
 * its deadline). A paused embedder sends nothing and writes no trail or ledger row; a request its caller stopped
 * counts as no failure.
 */
function pausedEmbedder(inner: EmbedderPort, fingerprint: string, now: () => Date): EmbedderPort {
  const transientKey = embedderPauseKey(fingerprint);
  return {
    model: inner.model,
    dimensions: inner.dimensions,
    async embed(texts, signal) {
      const at = now().getTime();
      const paused = accountRefusal(fingerprint, at);
      if (paused !== null) throw new Error(accountNote(paused.status));
      if (transientPaused(transientKey, at))
        throw new Error('the embedder failed repeatedly and is paused for a minute: search is by words for now');
      try {
        const vectors = await inner.embed(texts, signal);
        noteTransient(transientKey, true, now().getTime());
        return vectors;
      } catch (error) {
        if (error instanceof EmbeddingHttpError && ACCOUNT_REFUSALS.has(error.status))
          noteAccountRefusal(fingerprint, error.status, now().getTime());
        else if (!cancelledByCaller(signal)) noteTransient(transientKey, false, now().getTime());
        throw error;
      }
    },
  };
}

/**
 * How long a search waits for its query's vector (a chat reply, a knowledge tool call, the search route): past it
 * the search answers by words and symbols and says so. An index batch keeps the embedder's own, longer timeout.
 */
export const QUERY_EMBED_DEADLINE_MS = 2_500;

/**
 * The vector of one search query, or null (no embedder, a failure, a pause, or QUERY_EMBED_DEADLINE_MS passed):
 * never throws, and never keeps a search waiting longer than the deadline. The query is sent in the embedder's
 * query form (Qwen3-Embedding's `Instruct: … Query: …`, @cuckcode/memory › embeddingQueryText); passages are
 * always embedded plain.
 */
export async function embedQuery(
  embedder: EmbedderPort | null,
  query: string,
  signal?: AbortSignal,
): Promise<readonly number[] | null> {
  if (embedder === null) return null;
  const deadline = AbortSignal.timeout(QUERY_EMBED_DEADLINE_MS);
  const vectors = await safeEmbed(
    embedder,
    [embeddingQueryText(embedder.model, query, CODE_QUERY_INSTRUCTION)],
    signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
  );
  return vectors?.[0] ?? null;
}

const SOURCE_WORDS: Readonly<Record<RerankerSource, string>> = {
  chain: 'picked in Lab › Models',
  KNOWLEDGE_RERANK_PROVIDER: 'set by KNOWLEDGE_RERANK_PROVIDER',
  account: 'from your Fireworks account',
  'environment-account': 'from the Fireworks key in the environment',
  FIREWORKS_API_KEY: 'from FIREWORKS_API_KEY',
  VOYAGE_API_KEY: 'from VOYAGE_API_KEY',
  COHERE_API_KEY: 'from COHERE_API_KEY',
};

/** The embedder and the reranker for `scope`. Never throws for a missing key. */
export async function knowledgeAI(
  services: AppServices,
  scope: KnowledgeAIScope,
  options: KnowledgeAIOptions = {},
): Promise<KnowledgeAI> {
  const db = scope.db ?? services.db;
  const who = await knowledgeWho(db, scope);
  const work = { projectId: scope.projectId, sessionId: scope.sessionId ?? null };

  // The reranker: its id and its status words (./rerank-stage.ts governs every call).
  let rerankerPicked: PickedService | null = null;
  let rerankerChoiceMade: RerankerChoice | null = null;
  let rerankerId: string | null = null;
  let rerankerNote: string | null;
  if (!CAPABILITIES.knowledge.rerank) rerankerNote = 'reranking is switched off in this build';
  else if (options.only === 'embedder') rerankerNote = null;
  else {
    const { choice, note, picked } = await rerankerChoice(services, db, who.actor, options, who.orgId);
    rerankerPicked = picked;
    rerankerChoiceMade = choice;
    rerankerId = choice?.reranker.id ?? null;
    const paused = choice === null ? null : accountRefusal(choice.keyFingerprint, services.now().getTime());
    const cap = services.config.KNOWLEDGE_RERANK_DAILY_USD;
    // The daily cap (./rerank/governed.ts) said where a person looks: past it, searches keep their fused order.
    const capped =
      choice !== null &&
      paused === null &&
      who.orgId !== null &&
      (await daySpendUsd(db, who.orgId, 'knowledge.rerank', services.now())) >= cap;
    rerankerNote =
      choice === null
        ? note
        : paused !== null
          ? `${choice.reranker.model}: ${accountNote(paused.status)}`
          : capped
            ? `${choice.reranker.model}: reranking stopped for today: the organisation's daily reranking spend ($${cap.toFixed(2)}, KNOWLEDGE_RERANK_DAILY_USD) is reached, so results keep their search order until midnight UTC`
            : `${choice.reranker.model} (${SOURCE_WORDS[choice.source]})`;
  }

  // The embedder: the Embedder job's picked model, else the environment's; governed, ledgered and paused with the
  // account. A picked model that cannot run stops embedding (never another embedder: vectors are never mixed).
  const env = options.env ?? process.env;
  const outcome = await embedderOutcome(services, db, who.orgId, who.actor, env);
  const pick = outcome.kind === 'pick' ? outcome.pick : null;
  let embedder: EmbedderPort | null = null;
  let embedderNote: string | null =
    outcome.kind === 'stopped'
      ? pickedStopNote('embedder', outcome.picked, 'search is by words and symbols until it can run')
      : 'no embedder: search is by words and symbols only (add a Fireworks or OpenAI key)';
  let embedderPaused = false;
  if (pick !== null) {
    const fingerprint = keyFingerprint(pick.keyless === true ? pick.config.baseUrl : pick.config.apiKey);
    const paused = accountRefusal(fingerprint, services.now().getTime());
    embedderPaused = paused !== null || transientPaused(embedderPauseKey(fingerprint), services.now().getTime());
    // MEMORY_EMBEDDINGS_VECTOR_ID: the id this embedder's vectors are recorded under, when they are the SAME vectors as
    // another server's for the same model (measured, never assumed): buildbox's Q4 Qwen3 Embedding 8B answers within
    // cosine 0.989 of Fireworks' (2026-11-25), so the index Fireworks built stays valid and nothing re-embeds.
    // A change of embedder the person has not re-indexed after (./embedder-keep.ts) keeps the id the
    // organisation's vectors were made under, so nothing re-embeds by itself; `options.ownId` asks for the model's own.
    const kept = options.ownId === true || who.orgId === null ? null : await keptVectorsOf(db, who.orgId);
    const vectorId = kept?.vectorId ?? (options.env ?? process.env)['MEMORY_EMBEDDINGS_VECTOR_ID']?.trim();
    const id = vectorId !== undefined && vectorId !== '' ? vectorId : embedderIdOf(pick.vendor, pick.config.model);
    if (paused !== null) embedderNote = `no vectors for now: ${accountNote(paused.status)}`;
    else if (who.orgId === null || who.userId === null) {
      // Work for no organisation (the boot's look at which model the index uses) learns the model and its size,
      // and may embed nothing: no call is governed or paid for without one.
      embedderNote = 'no embedder: the work names no organisation or person to govern and pay for it';
      const note = embedderNote;
      embedder = {
        model: id,
        dimensions: pick.config.dimensions,
        embed: () => Promise.reject(new Error(note)),
      };
    } else {
      const actor: GateActor = { orgId: who.orgId, userId: who.userId };
      const orgId = who.orgId;
      const destination = { vendor: pick.vendor, modelId: catalogueIdOf(pick.vendor, pick.config.model) };
      const ledgered = ledgeredEmbedder(
        { ...pick.config, ...(options.fetch === undefined ? {} : { fetch: options.fetch }) },
        (outcome, inputTokens, chars, latencyMs) =>
          knowledgeLedgerRow(
            db,
            {
              feature: 'knowledge.embed',
              orgId,
              userId: actor.userId,
              projectId: scope.projectId,
              vendor: pick.vendor,
              model: pick.config.model,
              accountId: pick.accountId,
              accountLabel: pick.label,
              outcome,
              inputTokens,
              chars,
              latencyMs,
              at: services.now(),
            },
            (error) => {
              services.log.warn({ err: error }, 'knowledge embed: the ledger row was not written');
            },
          ),
      );
      const wrapped = pausedEmbedder(
        governedEmbedder(ledgered, db, actor, destination, services.now, work),
        fingerprint,
        services.now,
      );
      // Recorded and compared under the embedder's id (vendor + model; the dimensions are kept beside it).
      embedder = { model: id, dimensions: wrapped.dimensions, embed: (texts, signal) => wrapped.embed(texts, signal) };
      embedderNote = null;
    }
  }
  return {
    embedder,
    embedderNote,
    rerankerId,
    rerankerNote,
    embedderInUse: embedderInUseOf(outcome, embedderPaused, embedderDimensions(env)),
    rerankerInUse: rerankerInUseOf(rerankerPicked, rerankerChoiceMade, rerankerNote, services.now()),
    // a server of this machine or its network costs nothing per token: the spend guard never waits for it
    embedUsdPerMillionTokens:
      pick === null ? null : selfHostedUrl(pick.config.baseUrl) ? 0 : usdPerMillionInput(pick.config.model),
    ...(pick === null ? {} : { embedBatchSize: pick.batchSize }),
  };
}

/** The catalogue's id of a model as a vendor names it (`accounts/fireworks/models/qwen3-embedding-8b`), or null. */
const catalogueIdOrNull = (model: string): string | null => servicePrice(model)?.id ?? null;

function embedderInUseOf(outcome: EmbedderOutcome, paused: boolean, dimensions: number): ServiceInUse {
  if (outcome.kind === 'none')
    return {
      modelId: null,
      model: null,
      host: null,
      from: 'none',
      state: 'none',
      accountLabel: null,
      dimensions: null,
    };
  if (outcome.kind === 'stopped')
    return {
      modelId: outcome.picked.modelId,
      model: outcome.picked.entry?.vendorModel ?? null,
      host: null,
      from: 'chain',
      state: outcome.picked.state,
      accountLabel: null,
      dimensions,
    };
  const { pick } = outcome;
  return {
    modelId: catalogueIdOrNull(pick.config.model),
    model: pick.config.model,
    host: pick.vendor,
    from: outcome.from,
    state: paused ? 'paused' : 'ready',
    // a server of this machine or its network costs nothing: nobody pays for it
    accountLabel: selfHostedUrl(pick.config.baseUrl) ? null : pick.label,
    dimensions: pick.config.dimensions,
  };
}

function rerankerInUseOf(
  picked: PickedService | null,
  choice: RerankerChoice | null,
  note: string | null,
  now: Date,
): ServiceInUse {
  const empty = { modelId: null, model: null, host: null, accountLabel: null, dimensions: null } as const;
  if (!CAPABILITIES.knowledge.rerank) return { ...empty, from: 'none', state: 'off' };
  if (picked !== null && picked.state !== 'ready')
    return {
      ...empty,
      modelId: picked.modelId,
      model: picked.entry?.vendorModel ?? null,
      from: 'chain',
      state: picked.state,
    };
  if (choice === null)
    return note?.includes('KNOWLEDGE_RERANK_PROVIDER=none') === true
      ? { ...empty, from: 'environment', state: 'off' }
      : { ...empty, from: 'none', state: 'none' };
  const { reranker } = choice;
  return {
    modelId: catalogueIdOrNull(reranker.model),
    model: reranker.model,
    host: reranker.vendor,
    from: choice.source === 'chain' ? 'chain' : 'environment',
    state: accountRefusal(choice.keyFingerprint, now.getTime()) === null ? 'ready' : 'paused',
    accountLabel: reranker.vendor === 'local' || selfHostedHost(reranker.vendor) ? null : choice.account.accountLabel,
    dimensions: null,
  };
}

/** A governance vendor name that is a host of this machine or its network (`10.0.0.5`). */
const selfHostedHost = (host: string): boolean => !VENDOR_NAMES.has(host) && selfHostedUrl(`http://${host}/`);
