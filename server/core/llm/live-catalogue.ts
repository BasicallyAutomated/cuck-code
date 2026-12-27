/**
 * The live model catalogue: the engine asks each configured vendor which models its key can use (Anthropic
 * `GET /v1/models`, Fireworks `GET /inference/v1/models`, any OpenAI-compatible `GET /v1/models`), at start and again
 * when the answer is older than LLM_CATALOGUE_REFRESH_HOURS, and merges what they list with the shipped catalogue
 * (packages/model-routing/src/catalogue.ts): a listed model the catalogue knows keeps its name, tier, price and
 * capabilities and takes the vendor's own context window; a listed model it does not know gets an entry of its own,
 * addressed by the vendor's full id (a Fireworks model by its `accounts/…/models/…` path); a shipped model its vendor
 * no longer lists is never routed to (`usableCatalogue`). The picker (./gateway.ts) and the billing router read it.
 *
 * A vendor that does not answer keeps its last good list (or, before any, its shipped entries): the catalogue
 * degrades to the shipped one, never to nothing. Keys go into the request header and nowhere else.
 *
 * The AI accounts' keys ask too (`setAccountSources`, ../../features/accounts/model-lists.ts): an install whose keys
 * are saved in Settings › My AI accounts, with no vendor key in its environment, listed only the shipped Fireworks
 * models (2026-12-03). Each account is one source; the lists of one vendor's sources are merged.
 */
import {
  DEFAULT_CATALOGUE,
  publishedPrice,
  setLiveCatalogue,
  type Capability,
  type CatalogueEntry,
  type LiveCatalogue,
  type Tier,
  type VendorKind,
} from '@cuckcode/model-routing';
import type { ServerConfig } from '../config.ts';
import { isSelfHostedBase } from './self-hosted.ts';

/** One model a vendor lists, as read from its answer. */
export interface ListedModel {
  /** The id the vendor's API takes. */
  readonly vendorModel: string;
  readonly displayName?: string;
  /** Milliseconds since the epoch. */
  readonly createdAt?: number;
  readonly contextTokens?: number;
  readonly maxOutputTokens?: number;
  /** `chat`: answers messages; `embeddings`: makes vectors; anything else (a reranker, speech, images) is left out. */
  readonly kind: 'chat' | 'embeddings' | 'other';
  readonly capabilities: readonly Capability[];
  /**
   * What the vendor's list says outright about reading images and documents (true or false), when it says anything:
   * it wins over a shipped entry's guess (`entriesFor`). Absent: the vendor said nothing, the shipped entry stands.
   */
  readonly stated?: { readonly images?: boolean; readonly documents?: boolean };
}

/** A stated yes or no from a vendor's capability object (`{ supported: boolean }`), or undefined when absent. */
const statedFlag = (value: unknown): boolean | undefined =>
  typeof value === 'object' && value !== null && typeof (value as { supported?: unknown }).supported === 'boolean'
    ? (value as { supported: boolean }).supported
    : undefined;

/** Anthropic's stated image and PDF answers, as a spreadable `{ stated }` (empty when it states neither). */
function statedOf(caps: Record<string, unknown>): { readonly stated: NonNullable<ListedModel['stated']> } | object {
  const images = statedFlag(caps['image_input']);
  const documents = statedFlag(caps['pdf_input']);
  if (images === undefined && documents === undefined) return {};
  return {
    stated: { ...(images === undefined ? {} : { images }), ...(documents === undefined ? {} : { documents }) },
  };
}

/** `capabilities` with the vendor's stated image and document answers applied (added or removed). */
export function withStated(capabilities: readonly Capability[], stated: ListedModel['stated']): readonly Capability[] {
  if (stated === undefined) return capabilities;
  let out = [...capabilities];
  for (const [flag, capability] of [
    [stated.images, 'images'],
    [stated.documents, 'documents'],
  ] as const) {
    if (flag === true && !out.includes(capability)) out = [...out, capability];
    if (flag === false) out = out.filter((one) => one !== capability);
  }
  return out;
}

export interface VendorSource {
  readonly vendor: VendorKind;
  /** The catalogue id prefix (`anthropic`, `fireworks`, `openai`, `local`). */
  readonly prefix: string;
  /** Which source this is, when a vendor has more than one (an AI account: `account:<id>`); the vendor otherwise. */
  readonly key?: string;
  /** What a person calls it (an AI account's label), for the log and Settings › My AI accounts. Never the key. */
  readonly label?: string;
  list(fetchFn: typeof fetch, signal: AbortSignal): Promise<readonly ListedModel[]>;
}

/** How many pages one listing may take (a vendor that pages forever is cut off, never followed). */
const MAX_PAGES = 20;

/** How long one source's listing may take, per listing. */
export const LISTING_TIMEOUT_MS = 10_000;

/**
 * After a listing that failed (the accounts could not be read, or a source did not answer): ask again this soon, then
 * twice as late each time, up to RETRY_MAX_MS (and never later than the refresh interval).
 */
export const RETRY_FIRST_MS = 30_000;
const RETRY_MAX_MS = 30 * 60_000;

async function getJson(fetchFn: typeof fetch, url: string, headers: Record<string, string>, signal: AbortSignal) {
  const response = await fetchFn(url, { headers: { accept: 'application/json', ...headers }, signal });
  if (!response.ok) throw new Error(`model list: HTTP ${String(response.status)}`);
  return (await response.json()) as Record<string, unknown>;
}

const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const supported = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && (value as { supported?: unknown }).supported === true;

/** Anthropic: `GET /v1/models`, paged by `has_more` and `last_id` (sent back as `after_id`). */
export function anthropicSource(baseUrl: string, apiKey: string): VendorSource {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    vendor: 'anthropic',
    prefix: 'anthropic',
    async list(fetchFn, signal) {
      const out: ListedModel[] = [];
      let after: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = new URLSearchParams({ limit: '1000', ...(after === undefined ? {} : { after_id: after }) });
        const body = await getJson(
          fetchFn,
          `${base}/v1/models?${query.toString()}`,
          { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          signal,
        );
        for (const row of Array.isArray(body['data']) ? (body['data'] as Record<string, unknown>[]) : []) {
          const id = str(row['id']);
          if (id === undefined) continue;
          const caps = (row['capabilities'] ?? {}) as Record<string, unknown>;
          const created = Date.parse(str(row['created_at']) ?? '');
          const displayName = str(row['display_name']);
          const contextTokens = num(row['max_input_tokens']);
          const maxOutputTokens = num(row['max_tokens']);
          out.push({
            vendorModel: id,
            ...(displayName === undefined ? {} : { displayName }),
            ...(Number.isNaN(created) ? {} : { createdAt: created }),
            ...(contextTokens === undefined ? {} : { contextTokens }),
            ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
            kind: 'chat',
            ...statedOf(caps),
            capabilities: [
              'tools',
              ...(supported(caps['image_input']) || row['capabilities'] === undefined ? (['images'] as const) : []),
              ...(supported(caps['pdf_input']) || row['capabilities'] === undefined ? (['documents'] as const) : []),
              ...(supported(caps['thinking']) ? (['reasoning'] as const) : []),
              'prompt-cache',
            ],
          });
        }
        after = body['has_more'] === true ? str(body['last_id']) : undefined;
        if (after === undefined) break;
      }
      return out;
    },
  };
}

const RERANK = /rerank/i;
const EMBED = /embed/i;
/**
 * Routers that stand for other models (Fireworks' `accounts/…/routers/…` speed and price variants, `auto`,
 * `firerouter/auto`): left out of the picker, so it lists models rather than routes to them (it listed 26 Fireworks
 * entries, two of them both named "auto", overnight 2026-11-19). LLM_MODELS can still pin one.
 */
const ROUTER = /\/routers\/|(^|\/)auto$|firerouter/i;
/** OpenAI's own list mixes in speech, images, moderation and the old completion models: none answers a chat. */
const NOT_CHAT =
  /whisper|tts|dall-e|moderation|transcribe|image|audio|realtime|search|davinci|babbage|sora|computer-use/i;

/** A model on a server of the person's own may write up to its whole context window; this when the server names none. */
export const SELF_HOSTED_OUTPUT_TOKENS = 32_768;

/**
 * OpenAI-compatible `GET …/models` (OpenAI itself, Fireworks, vLLM, LM Studio…). Follows `next_page_token` /
 * `nextPageToken` (sent back as `page_token`) and `has_more` + `last_id` (as `after`) when a server pages. Fireworks
 * adds `kind`, `supports_chat`, `supports_tools`, `supports_image_input` and `context_length`.
 */
export function openAiCompatibleSource(
  vendor: VendorKind,
  prefix: string,
  baseUrl: string,
  apiKey: string | undefined,
): VendorSource {
  const base = baseUrl.replace(/\/+$/, '');
  // A server of the person's own (a LAN llama.cpp gateway) that names no output limit: its only bound is the context
  // (the server stops a reply when the window is full), and a thinking model reasons inside its output, so the cloud's
  // cautious 16,384 cut its plans short (2026-11-27 planning
  // the refactor round). Owner: the full window. A vendor's API keeps the cautious default.
  const ownServerOutput = (contextTokens: number | undefined): number | undefined =>
    isSelfHostedBase(base) ? (contextTokens ?? SELF_HOSTED_OUTPUT_TOKENS) : undefined;
  return {
    vendor,
    prefix,
    async list(fetchFn, signal) {
      const out: ListedModel[] = [];
      let cursor: Record<string, string> = {};
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = new URLSearchParams(cursor).toString();
        const body = await getJson(
          fetchFn,
          `${base}/models${query === '' ? '' : `?${query}`}`,
          apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` },
          signal,
        );
        for (const row of Array.isArray(body['data']) ? (body['data'] as Record<string, unknown>[]) : []) {
          const id = str(row['id']);
          if (id === undefined) continue;
          const kind = str(row['kind']) ?? '';
          const embedding = kind === 'EMBEDDING_MODEL' || EMBED.test(id);
          const chat =
            !embedding && !RERANK.test(id) && !NOT_CHAT.test(id) && !ROUTER.test(id) && row['supports_chat'] !== false
              ? 'chat'
              : 'other';
          const created = num(row['created']);
          const contextTokens = num(row['context_length']);
          const maxOutputTokens =
            num(row['max_output_tokens']) ?? num(row['max_completion_tokens']) ?? ownServerOutput(contextTokens);
          out.push({
            vendorModel: id,
            ...(created === undefined ? {} : { createdAt: created * 1000 }),
            ...(contextTokens === undefined ? {} : { contextTokens }),
            ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
            kind: RERANK.test(id) ? 'other' : embedding ? 'embeddings' : chat,
            ...(typeof row['supports_image_input'] === 'boolean' && !embedding
              ? { stated: { images: row['supports_image_input'] } }
              : {}),
            capabilities: embedding
              ? ['embeddings']
              : [
                  ...(row['supports_tools'] === false ? [] : (['tools'] as const)),
                  ...(row['supports_image_input'] === true ? (['images'] as const) : []),
                ],
          });
        }
        const token = str(body['next_page_token']) ?? str(body['nextPageToken']);
        const last = body['has_more'] === true ? str(body['last_id']) : undefined;
        if (token !== undefined) cursor = { page_token: token };
        else if (last !== undefined) cursor = { after: last };
        else break;
      }
      return out;
    },
  };
}

/** The vendors this configuration has a key (or a server) for. */
export function vendorSources(config: ServerConfig): VendorSource[] {
  const sources: VendorSource[] = [];
  if (config.ANTHROPIC_API_KEY !== undefined) {
    sources.push(anthropicSource(config.ANTHROPIC_BASE_URL, config.ANTHROPIC_API_KEY));
  }
  if (config.FIREWORKS_API_KEY !== undefined) {
    sources.push(openAiCompatibleSource('fireworks', 'fireworks', config.FIREWORKS_BASE_URL, config.FIREWORKS_API_KEY));
  }
  if (config.OPENAI_API_KEY !== undefined) {
    sources.push(openAiCompatibleSource('openai-compatible', 'openai', config.OPENAI_BASE_URL, config.OPENAI_API_KEY));
  }
  if (config.OPENAI_COMPATIBLE_BASE_URL !== undefined) {
    sources.push(
      openAiCompatibleSource('local', 'local', config.OPENAI_COMPATIBLE_BASE_URL, config.OPENAI_COMPATIBLE_API_KEY),
    );
  }
  return sources;
}

/** An unknown model's tier, from its name: a small or fast variant is `fast`, anything else `standard` (placed by default). */
function tierOfName(name: string): Tier {
  return /flash|fast|lite|mini|nano|haiku|small|spot|\b\d{1,2}b\b|a3b/i.test(name) ? 'fast' : 'standard';
}

/** Words a model id spells that have a cased form of their own. */
const CASED: Readonly<Record<string, string>> = {
  deepseek: 'DeepSeek',
  glm: 'GLM',
  gpt: 'GPT',
  minimax: 'MiniMax',
  qwen: 'Qwen',
  kimi: 'Kimi',
  llama: 'Llama',
  mistral: 'Mistral',
  mixtral: 'Mixtral',
  gemma: 'Gemma',
  phi: 'Phi',
  oss: 'OSS',
};

/** Where a vendor's own models are, said after the name as the presets say it (`GLM 5.3 (Fireworks)`). */
const VENDOR_LABEL: Readonly<Partial<Record<VendorKind, string>>> = { fireworks: 'Fireworks' };

/**
 * The name of a model no preset names, readable: the last part of its id with its version dotted and its words cased
 * (`accounts/fireworks/models/deepseek-v4p1-flash` → `DeepSeek V4.1 Flash (Fireworks)`; it showed the bare id).
 */
export function readableName(vendorModel: string, vendor: VendorKind): string {
  const last = vendorModel.slice(vendorModel.lastIndexOf('/') + 1);
  const words = last
    .replace(/(\d)p(\d)/g, '$1.$2')
    .split(/[-_\s]+/)
    .filter((word) => word !== '')
    .map((word) => {
      const lower = word.toLowerCase();
      const cased = CASED[lower];
      if (cased !== undefined) return cased;
      if (/^[a-z]\d/.test(lower) || /^\d+(\.\d+)?[a-z]$/.test(lower)) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    });
  const name = words.length === 0 ? last : words.join(' ');
  const label = VENDOR_LABEL[vendor];
  return label === undefined ? name : `${name} (${label})`;
}

/** A vendor's listed models as catalogue entries: the shipped entry for the same vendor model, else one of its own. */
export function entriesFor(
  source: Pick<VendorSource, 'vendor' | 'prefix'>,
  listed: readonly ListedModel[],
  presets: readonly CatalogueEntry[] = DEFAULT_CATALOGUE,
): { readonly entries: CatalogueEntry[]; readonly createdAt: Map<string, number> } {
  const entries: CatalogueEntry[] = [];
  const createdAt = new Map<string, number>();
  for (const model of listed) {
    const preset = presets.find((entry) => entry.vendor === source.vendor && entry.vendorModel === model.vendorModel);
    if (model.kind === 'other' && preset === undefined) continue;
    const entry: CatalogueEntry =
      preset === undefined
        ? {
            id: `${source.prefix}/${model.vendorModel}`,
            vendor: source.vendor,
            vendorModel: model.vendorModel,
            displayName: model.displayName ?? readableName(model.vendorModel, source.vendor),
            tier: tierOfName(model.vendorModel),
            tierSource: 'manual',
            capabilities: model.capabilities,
            contextTokens: model.contextTokens ?? 32_768,
            maxOutputTokens:
              model.kind === 'embeddings'
                ? 0
                : (model.maxOutputTokens ?? Math.min(16_384, model.contextTokens ?? 16_384)),
            // The vendor's published price when the shipped price list has one (HY4 Flash ran unpriced as the
            // supervisor, review 2026-11-25); null otherwise, and the ledger names the gap.
            price: publishedPrice(source.vendor, model.vendorModel),
          }
        : {
            ...preset,
            // What the vendor states outright about images and documents wins over the shipped guess (GLM 5.3 Flash
            // reads images though it was shipped without them, 2026-12-03); name, tier and price stay the preset's.
            capabilities: withStated(preset.capabilities, model.stated),
            contextTokens: model.contextTokens ?? preset.contextTokens,
            // What the server itself names (or, a server of the person's own, its whole window) wins over the preset.
            maxOutputTokens: model.maxOutputTokens ?? preset.maxOutputTokens,
          };
    if (entries.some((known) => known.id === entry.id)) continue;
    entries.push(entry);
    if (model.createdAt !== undefined) createdAt.set(entry.id, model.createdAt);
  }
  return { entries, createdAt };
}

export interface LiveCatalogueService {
  /** Asks every vendor again when the last answer is older than the refresh interval (or always, `force`). */
  refresh(options?: { readonly force?: boolean }): Promise<void>;
  /** Waits for the first listing (started now when none has), at most `timeoutMs`; never throws. */
  ready(timeoutMs?: number): Promise<void>;
  /** Each source's last listing: when, how many models, or why it failed. */
  status(): readonly VendorStatus[];
  /** Why the AI accounts' sources could not be read at the last listing, or null. */
  accountsError(): string | null;
  /** The AI accounts' sources, asked at every listing after the environment's (an account's key is read then). */
  setAccountSources(read: () => Promise<readonly VendorSource[]>): void;
  /**
   * The engine stops: a listing under way ends now and no vendor is asked again. A vendor that did not answer would
   * otherwise keep the process alive for the listing's whole timeout (the CLI's in-process engine after a Ctrl+C).
   */
  stop(): void;
}

export interface VendorStatus {
  readonly vendor: VendorKind;
  /** The source's key (`account:<id>` for an AI account's). */
  readonly source: string;
  /** The AI account's label, or null for the environment's key. */
  readonly label: string | null;
  readonly at: string | null;
  readonly models: number;
  readonly error: string | null;
}

export interface LiveCatalogueOptions {
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
  readonly sources?: readonly VendorSource[];
  /** Per vendor, per listing. */
  readonly timeoutMs?: number;
  /** Where a listing is said (the app's logger). Keys are never in what it is handed. */
  readonly log?: {
    warn(fields: Record<string, unknown>, message: string): void;
    info(fields: Record<string, unknown>, message: string): void;
  };
}

interface VendorResult {
  readonly at: number;
  readonly listed: { readonly entries: CatalogueEntry[]; readonly createdAt: Map<string, number> } | null;
  readonly error: string | null;
}

export function createLiveCatalogue(config: ServerConfig, options: LiveCatalogueOptions = {}): LiveCatalogueService {
  // Tests make no network calls unless they hand in their own fetch or sources.
  const offline = config.NODE_ENV === 'test' && options.fetch === undefined && options.sources === undefined;
  const sources = offline ? [] : (options.sources ?? vendorSources(config));
  const fetchFn = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const ttlMs = config.LLM_CATALOGUE_REFRESH_HOURS * 3_600_000;
  const results = new Map<string, VendorResult & { readonly vendor: VendorKind }>();
  let accountSources: (() => Promise<readonly VendorSource[]>) | null = null;
  let current: readonly VendorSource[] = sources;
  let accountsProblem: string | null = null;
  /**
   * When a listing is next due unforced: null before any, the refresh interval after one that worked, a backoff after
   * one that failed. A failed listing must not count as fresh: on 2026-12-03 the start-up's listing timed out (the
   * boot held the event loop ~18 s, past the 10 s per-source limit), was kept as the last run, and the accounts' models
   * stayed missing for LLM_CATALOGUE_REFRESH_HOURS, until someone saved an account.
   */
  let nextDue: number | null = null;
  let failures = 0;
  let retry: NodeJS.Timeout | undefined;
  let running: Promise<void> | null = null;
  const lifetime = new AbortController();

  const publish = () => {
    const entries: CatalogueEntry[] = [];
    const createdAt = new Map<string, number>();
    const listedVendors = new Set<VendorKind>();
    for (const result of results.values()) {
      if (result.listed === null) continue;
      listedVendors.add(result.vendor);
      // Two keys of one vendor list a model once (the first source's entry: the environment's, then each account's).
      for (const entry of result.listed.entries) {
        if (!entries.some((known) => known.id === entry.id)) entries.push(entry);
      }
      for (const [id, at] of result.listed.createdAt) if (!createdAt.has(id)) createdAt.set(id, at);
    }
    const state: LiveCatalogue = { entries, listedVendors, createdAt };
    setLiveCatalogue(state);
  };

  const keyOf = (source: VendorSource): string => source.key ?? source.vendor;
  const nameOf = (source: VendorSource): string => source.label ?? source.vendor;
  const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'failed');
  const run = async (): Promise<void> => {
    // Tests ask no account's vendor unless they hand in their own fetch (as for the environment's keys).
    let accounts: readonly VendorSource[] = [];
    accountsProblem = null;
    if (!offline && accountSources !== null) {
      try {
        accounts = await accountSources();
      } catch (error) {
        // Never an empty list in silence: said, shown, and asked again soon. The accounts' last lists stay meanwhile.
        accountsProblem = messageOf(error);
        options.log?.warn({ error: accountsProblem }, 'model lists: the AI accounts’ keys could not be read');
        accounts = current.filter((source) => source.key?.startsWith('account:') === true);
      }
    }
    current = [...sources, ...accounts];
    // A deleted (or revoked) account's list goes with it.
    const keys = new Set(current.map(keyOf));
    for (const key of results.keys()) if (!keys.has(key)) results.delete(key);
    await Promise.all(
      current.map(async (source) => {
        const at = now().getTime();
        const key = keyOf(source);
        try {
          const signal = AbortSignal.any([
            AbortSignal.timeout(options.timeoutMs ?? LISTING_TIMEOUT_MS),
            lifetime.signal,
          ]);
          const listed = await source.list(fetchFn, signal);
          results.set(key, { vendor: source.vendor, at, listed: entriesFor(source, listed), error: null });
        } catch (error) {
          if (lifetime.signal.aborted) return;
          // The last good list stays (a vendor that hiccups does not empty the picker).
          const previous = results.get(key)?.listed ?? null;
          const message = messageOf(error);
          options.log?.warn(
            { source: key, label: nameOf(source), vendor: source.vendor, error: message },
            `model lists: ${nameOf(source)} did not answer`,
          );
          results.set(key, { vendor: source.vendor, at, listed: previous, error: message });
        }
      }),
    );
    if (lifetime.signal.aborted) return;
    const failed = accountsProblem !== null || current.some((source) => results.get(keyOf(source))?.error != null);
    const finished = now().getTime();
    clearTimeout(retry);
    if (failed) {
      failures += 1;
      const wait = Math.min(RETRY_FIRST_MS * 2 ** (failures - 1), RETRY_MAX_MS, ttlMs > 0 ? ttlMs : Infinity);
      nextDue = finished + wait;
      // Asked again with no request waiting for it (at 0 hours the owner turned asking off: only a save asks).
      if (ttlMs > 0) {
        retry = setTimeout(() => void refresh(), wait);
        retry.unref();
      }
    } else {
      failures = 0;
      nextDue = finished + ttlMs;
    }
    const models = current.reduce((sum, source) => sum + (results.get(keyOf(source))?.listed?.entries.length ?? 0), 0);
    options.log?.info({ sources: current.length, models, failed }, 'model lists: read');
    publish();
  };

  const refresh = (force = false): Promise<void> => {
    // Forced while a listing runs (an account was just saved): once more after it, with what is saved by then.
    if (lifetime.signal.aborted) return Promise.resolve();
    if (running !== null) return force ? running.then(() => refresh(true)) : running;
    if (sources.length === 0 && (offline || accountSources === null)) return Promise.resolve();
    if (!force && (ttlMs <= 0 || (nextDue !== null && now().getTime() < nextDue))) return Promise.resolve();
    running = run().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    refresh: (opts) => refresh(opts?.force === true),
    async ready(timeoutMs = 8_000) {
      const pending = nextDue === null ? refresh() : (running ?? Promise.resolve());
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        pending,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
          timer.unref();
        }),
      ]);
      clearTimeout(timer);
      // Stale: answer from what is there and ask again in the background.
      void refresh();
    },
    stop() {
      lifetime.abort();
      clearTimeout(retry);
    },
    setAccountSources(read) {
      accountSources = read;
    },
    accountsError: () => accountsProblem,
    status: () =>
      current.map((source) => {
        const result = results.get(keyOf(source));
        return {
          vendor: source.vendor,
          source: keyOf(source),
          label: source.label ?? null,
          at: result === undefined ? null : new Date(result.at).toISOString(),
          models: result?.listed?.entries.length ?? 0,
          error: result?.error ?? null,
        };
      }),
  };
}
