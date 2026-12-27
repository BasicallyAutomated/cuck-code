/**
 * The model gateway: the catalog users pick from — the pins (LLM_MODELS, `provider/model`), then every chat model each
 * configured vendor lists for its key (./live-catalogue.ts, newest first per vendor) — the provider adapters that serve
 * it (keys from config, never sent to clients), and one `stream()` that walks a fallback chain — the chosen model,
 * then LLM_FALLBACK_MODELS — moving on only while nothing has been streamed yet (an outage, a rate limit, no first
 * token within LLM_TIMEOUT_MS). Routes per task and data boundaries (6W) slot in here, in `chainFor`.
 */
import {
  isListed,
  isServiceModel,
  knownCatalogue,
  liveCatalogue,
  type CatalogueEntry,
  type VendorKind,
} from '@cuckcode/model-routing';
import type { ServerConfig } from '../config.ts';
import type { LiveCatalogueService, VendorSource, VendorStatus } from './live-catalogue.ts';
import { anthropicProvider } from './providers/anthropic.ts';
import { fakeProvider } from './providers/fake.ts';
import { fireworksProvider } from './providers/fireworks.ts';
import { googleProvider } from './providers/google.ts';
import { ollamaProvider } from './providers/ollama.ts';
import { openAiProvider } from './providers/openai.ts';
import { isSelfHostedBase } from './self-hosted.ts';
import { ProviderError, type ModelEvent, type ModelMessage, type ModelProvider } from './types.ts';

type ModelTag = 'fast' | 'reasoning' | 'vision' | 'beta';

/** One pickable model (the contract's ModelInfo, plus where it is served). */
export interface CatalogModel {
  /** `provider/model`, as in LLM_MODELS. */
  readonly id: string;
  readonly provider: string;
  /** The provider's own name for it. */
  readonly model: string;
  readonly name: string;
  readonly description: string;
  readonly tags: readonly ModelTag[];
  readonly contextWindow?: number;
  /** False when its provider is not configured (no key): listed, but never tried. */
  readonly available: boolean;
}

export interface GatewayRequest {
  /** A catalog id; the default model when absent. */
  readonly modelId?: string;
  readonly system?: string;
  readonly messages: readonly ModelMessage[];
  readonly maxOutputTokens?: number;
  readonly signal: AbortSignal;
}

/** The provider's events, after one `model` event naming the model that answered. */
export type GatewayEvent = ModelEvent | { readonly type: 'model'; readonly modelId: string };

export interface ModelGateway {
  /** The picker's models, now (the vendors' lists change it after a refresh). */
  readonly models: readonly CatalogModel[];
  readonly defaultModelId: string;
  /** A picker model, a pin by the name it was pinned with, or any known catalogue model. */
  find(modelId: string): CatalogModel | undefined;
  /** Asks the vendors again when their lists are stale (or always, `force`). */
  refresh?(options?: { readonly force?: boolean }): Promise<void>;
  /** Waits briefly for the first listing (started now when none has). */
  ready?(timeoutMs?: number): Promise<void>;
  /** The AI accounts' keys, asked for their vendors' model lists too (../../features/accounts/model-lists.ts). */
  setAccountSources?(read: () => Promise<readonly VendorSource[]>): void;
  /** Each model-list source's last listing, and why the AI accounts could not be read (or null). */
  listingStatus?(): { readonly sources: readonly VendorStatus[]; readonly accountsError: string | null };
  /** Throws ProviderError when every model in the chain failed before answering. */
  stream(request: GatewayRequest): AsyncGenerator<GatewayEvent>;
}

interface Preset {
  readonly match: RegExp;
  readonly name?: (model: string) => string;
  readonly description: string;
  readonly tags: readonly ModelTag[];
  readonly contextWindow?: number;
}

/** What the picker shows for well-known models; anything else is listed by its own name. */
const PRESETS: readonly Preset[] = [
  {
    match: /^fake\/echo$/,
    name: () => 'Echo (test)',
    description: 'Repeats your message. No key needed.',
    tags: ['fast'],
  },
  {
    match: /^fake\/think$/,
    name: () => 'Echo, thinking (test)',
    description: 'Thinks, then repeats you.',
    tags: ['reasoning'],
  },
  {
    match: /^fake\/fail$/,
    name: () => 'Always down (test)',
    description: 'Fails, to exercise fallbacks.',
    tags: ['beta'],
  },
  {
    match: /^anthropic\/claude-.*opus/,
    description: 'Anthropic’s most capable model.',
    tags: ['reasoning', 'vision'],
    contextWindow: 200_000,
  },
  {
    match: /^anthropic\/claude-.*sonnet/,
    description: 'Anthropic’s balanced model.',
    tags: ['reasoning', 'vision'],
    contextWindow: 200_000,
  },
  {
    match: /^anthropic\/claude-.*fable/,
    description: 'Anthropic’s frontier model, for the hardest work.',
    tags: ['reasoning', 'vision'],
    contextWindow: 1_000_000,
  },
  {
    match: /^anthropic\/claude-.*haiku/,
    description: 'Anthropic’s fastest model.',
    tags: ['fast', 'vision'],
    contextWindow: 200_000,
  },
  { match: /^openai\/(gpt-5|gpt-4\.1|gpt-4o)/, description: 'OpenAI.', tags: ['vision'], contextWindow: 128_000 },
  { match: /^openai\/o\d/, description: 'OpenAI reasoning model.', tags: ['reasoning'], contextWindow: 200_000 },
  {
    match: /^google\/gemini-.*flash/,
    description: 'Google’s fast model.',
    tags: ['fast', 'vision'],
    contextWindow: 1_000_000,
  },
  {
    match: /^google\/gemini-.*pro/,
    description: 'Google’s most capable model.',
    tags: ['reasoning', 'vision'],
    contextWindow: 1_000_000,
  },
  {
    match: /^fireworks\/(accounts\/fireworks\/models\/)?kimi-k3p1-pro$/,
    name: () => 'Kimi K3.1 Pro',
    description: 'Moonshot’s strongest open-weight model, on Fireworks.',
    tags: ['reasoning', 'vision'],
    contextWindow: 1_048_576,
  },
  { match: /^fireworks\//, description: 'Open-weight models on Fireworks.', tags: [] },
  { match: /^(ollama|local)\//, description: 'Runs on your own hardware.', tags: [] },
];

/** The configured provider adapters, by id; a provider with no key is absent. */
export function configuredProviders(config: ServerConfig): Map<string, ModelProvider> {
  const providers = new Map<string, ModelProvider>();
  providers.set('fake', fakeProvider({ delayMs: config.LLM_FAKE_DELAY_MS }));
  if (config.OPENAI_API_KEY !== undefined) {
    providers.set(
      'openai',
      openAiProvider({
        id: 'openai',
        baseUrl: config.OPENAI_BASE_URL,
        apiKey: config.OPENAI_API_KEY,
        // OPENAI_BASE_URL on the person's own network (the buildbox gateway) is a server of their own: `max_tokens`, and
        // its model may be starting (providers/openai.ts `coldStart`).
        ...(isSelfHostedBase(config.OPENAI_BASE_URL)
          ? { tokenField: 'max_tokens' as const, coldStart: {} }
          : { tokenField: 'max_completion_tokens' as const }),
      }),
    );
  }
  if (config.OPENAI_COMPATIBLE_BASE_URL !== undefined) {
    providers.set(
      'local',
      openAiProvider({
        id: 'local',
        baseUrl: config.OPENAI_COMPATIBLE_BASE_URL,
        ...(config.OPENAI_COMPATIBLE_API_KEY === undefined ? {} : { apiKey: config.OPENAI_COMPATIBLE_API_KEY }),
        tokenField: 'max_tokens',
        coldStart: {},
      }),
    );
  }
  if (config.ANTHROPIC_API_KEY !== undefined) {
    providers.set(
      'anthropic',
      anthropicProvider({ id: 'anthropic', baseUrl: config.ANTHROPIC_BASE_URL, apiKey: config.ANTHROPIC_API_KEY }),
    );
  }
  if (config.FIREWORKS_API_KEY !== undefined) {
    providers.set('fireworks', fireworksProvider(config.FIREWORKS_BASE_URL, config.FIREWORKS_API_KEY));
  }
  if (config.GOOGLE_API_KEY !== undefined) {
    providers.set(
      'google',
      googleProvider({ id: 'google', baseUrl: config.GOOGLE_BASE_URL, apiKey: config.GOOGLE_API_KEY }),
    );
  }
  providers.set('ollama', ollamaProvider({ id: 'ollama', baseUrl: config.OLLAMA_BASE_URL }));
  return providers;
}

function catalogEntry(id: string, providers: ReadonlyMap<string, ModelProvider>): CatalogModel {
  const slash = id.indexOf('/');
  const provider = slash < 0 ? id : id.slice(0, slash);
  const model = slash < 0 ? '' : id.slice(slash + 1);
  const preset = PRESETS.find((candidate) => candidate.match.test(id));
  return {
    id,
    provider,
    model,
    name: preset?.name?.(model) ?? model,
    description: preset?.description ?? '',
    tags: preset?.tags ?? [],
    ...(preset?.contextWindow === undefined ? {} : { contextWindow: preset.contextWindow }),
    available: model !== '' && providers.has(provider),
  };
}

/**
 * Waits for the stream's next event, giving up (and aborting the call) after `ms` (also the billing router's
 * first-word bound, ../../features/accounts/first-word.ts).
 */
export async function firstEvent(
  iterator: AsyncIterator<ModelEvent>,
  ms: number,
  abort: () => void,
): Promise<IteratorResult<ModelEvent>> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      abort();
      reject(new ProviderError('timeout', `no answer within ${String(ms)} ms`));
    }, ms);
  });
  try {
    return await Promise.race([iterator.next(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The gateway provider that serves a catalogue vendor's models. */
const PROVIDER_OF: Readonly<Record<VendorKind, string>> = {
  anthropic: 'anthropic',
  fireworks: 'fireworks',
  'openai-compatible': 'openai',
  local: 'local',
  ollama: 'ollama',
  // Decision-model vendors have no chat provider (server/features/models/decision.ts speaks their wire).
  cloudflare: 'cloudflare',
  aimlapi: 'aimlapi',
};
/** The picker's vendor order: listed models come in this order, newest first within a vendor. */
const VENDOR_ORDER: readonly VendorKind[] = ['anthropic', 'fireworks', 'openai-compatible', 'local', 'ollama'];

/** A Fireworks pin by its short name (`fireworks/glm-5p3`) is the model at `accounts/fireworks/models/glm-5p3`. */
export function fireworksPath(model: string): string {
  return model.includes('/') ? model : `accounts/fireworks/models/${model}`;
}

/** A catalogue entry as a picker model (names, window and tags from the catalogue, the description from PRESETS). */
function fromCatalogue(entry: CatalogueEntry, providers: ReadonlyMap<string, ModelProvider>): CatalogModel {
  const provider = PROVIDER_OF[entry.vendor];
  const preset = PRESETS.find((candidate) => candidate.match.test(entry.id));
  const tags: ModelTag[] = [
    ...(entry.tier === 'fast' ? (['fast'] as const) : []),
    ...(entry.capabilities.includes('reasoning') ? (['reasoning'] as const) : []),
    ...(entry.capabilities.includes('images') ? (['vision'] as const) : []),
  ];
  return {
    id: entry.id,
    provider,
    model: entry.vendorModel,
    name: entry.displayName,
    description: preset?.description ?? '',
    tags: tags.length === 0 ? (preset?.tags ?? []) : tags,
    contextWindow: entry.contextTokens,
    available: providers.has(provider) && isListed(entry),
  };
}

const chatCapable = (entry: CatalogueEntry): boolean => !isServiceModel(entry);

export interface GatewayOptions {
  /** The vendors' own lists (./live-catalogue.ts); none: the shipped catalogue and the pins only. */
  readonly live?: LiveCatalogueService;
}

export function createGateway(
  config: ServerConfig,
  providers = configuredProviders(config),
  options: GatewayOptions = {},
): ModelGateway {
  /** A pin as a picker model: the catalogue's entry when it names one (by id or, for Fireworks, by path). */
  function pinned(id: string, known: ReadonlyMap<string, CatalogueEntry>): CatalogModel {
    const own = known.get(id);
    if (own !== undefined) return fromCatalogue(own, providers);
    const slash = id.indexOf('/');
    if (slash > 0 && id.slice(0, slash) === 'fireworks') {
      const path = fireworksPath(id.slice(slash + 1));
      const byPath = [...known.values()].find((entry) => entry.vendor === 'fireworks' && entry.vendorModel === path);
      if (byPath !== undefined) return fromCatalogue(byPath, providers);
      const listed = liveCatalogue().listedVendors.has('fireworks');
      const entry = catalogEntry(`fireworks/${path}`, providers);
      return { ...entry, available: entry.available && !listed };
    }
    return catalogEntry(id, providers);
  }

  interface Snapshot {
    readonly models: readonly CatalogModel[];
    readonly byId: ReadonlyMap<string, CatalogModel>;
    readonly defaultModelId: string;
  }
  let cached: { readonly state: unknown; readonly snapshot: Snapshot } | null = null;

  function snapshot(): Snapshot {
    const state = liveCatalogue();
    if (cached?.state === state) return cached.snapshot;
    const knownList = knownCatalogue();
    const known = new Map(knownList.map((entry) => [entry.id, entry]));
    const aliases = new Map<string, CatalogModel>();
    const models: CatalogModel[] = [];
    const add = (model: CatalogModel) => {
      if (!models.some((other) => other.id === model.id)) models.push(model);
    };
    for (const pin of config.LLM_MODELS) {
      const model = pinned(pin, known);
      if (model.id !== pin) aliases.set(pin, model);
      add(model);
    }
    // Then what each vendor lists for its key, newest first (a vendor whose list could not be read adds nothing).
    for (const vendor of VENDOR_ORDER) {
      if (!state.listedVendors.has(vendor) || !providers.has(PROVIDER_OF[vendor])) continue;
      const listed = state.entries
        .filter((entry) => entry.vendor === vendor && chatCapable(entry))
        .sort((a, b) => (state.createdAt.get(b.id) ?? 0) - (state.createdAt.get(a.id) ?? 0));
      for (const entry of listed) add(fromCatalogue(entry, providers));
    }
    // Nothing pinned and nothing listed yet: the shipped models of each configured vendor, else the test model.
    if (models.length === 0) {
      for (const entry of knownList) {
        if (chatCapable(entry) && entry.vendor !== 'ollama' && providers.has(PROVIDER_OF[entry.vendor])) {
          add(fromCatalogue(entry, providers));
        }
      }
    }
    if (models.length === 0) add(catalogEntry('fake/echo', providers));
    const byId = new Map<string, CatalogModel>(models.map((model) => [model.id, model]));
    const lookup = (id: string): CatalogModel | undefined => byId.get(id) ?? aliases.get(id);
    const wanted = config.LLM_DEFAULT_MODEL === undefined ? undefined : lookup(config.LLM_DEFAULT_MODEL);
    // The default: the one named, else the first pinned model a key can use, else the first listed STANDARD-tier
    // model (the list is newest first, so its top is often the dearest), else the first that can answer.
    const firstPin = models.slice(0, config.LLM_MODELS.length).find((model) => model.available);
    const standard = models.find((model) => model.available && known.get(model.id)?.tier === 'standard');
    const defaultModelId =
      wanted?.available === true
        ? wanted.id
        : ((firstPin ?? standard ?? models.find((model) => model.available) ?? models[0])?.id ?? 'fake/echo');
    for (const [alias, model] of aliases) byId.set(alias, model);
    const result = { models, byId, defaultModelId };
    cached = { state, snapshot: result };
    return result;
  }

  function find(modelId: string): CatalogModel | undefined {
    const shown = snapshot().byId.get(modelId);
    if (shown !== undefined) return shown;
    const entry = knownCatalogue().find((candidate) => candidate.id === modelId);
    return entry === undefined ? undefined : fromCatalogue(entry, providers);
  }

  const fallbacks = () => config.LLM_FALLBACK_MODELS.map((id) => find(id) ?? catalogEntry(id, providers));

  function chainFor(modelId: string | undefined): CatalogModel[] {
    const { defaultModelId } = snapshot();
    const first = find(modelId ?? defaultModelId) ?? find(defaultModelId);
    const chain = [first, ...fallbacks()].filter((model): model is CatalogModel => model?.available === true);
    return chain.filter((model, index) => chain.findIndex((other) => other.id === model.id) === index);
  }

  return {
    get models() {
      return snapshot().models;
    },
    get defaultModelId() {
      return snapshot().defaultModelId;
    },
    find,
    refresh: (opts) => options.live?.refresh(opts) ?? Promise.resolve(),
    ready: (timeoutMs) => options.live?.ready(timeoutMs) ?? Promise.resolve(),
    setAccountSources: (read) => options.live?.setAccountSources(read),
    listingStatus: () => ({
      sources: options.live?.status() ?? [],
      accountsError: options.live?.accountsError() ?? null,
    }),
    async *stream(request) {
      const chain = chainFor(request.modelId);
      let lastError: unknown = new ProviderError('unavailable', 'no configured model can answer');
      for (const model of chain) {
        const provider = providers.get(model.provider);
        if (provider === undefined) continue;
        const attempt = new AbortController();
        const onAbort = () => {
          attempt.abort(request.signal.reason);
        };
        request.signal.addEventListener('abort', onAbort, { once: true });
        const events = provider.stream({
          model: model.model,
          ...(request.system === undefined ? {} : { system: request.system }),
          messages: request.messages,
          maxOutputTokens: request.maxOutputTokens ?? config.LLM_MAX_OUTPUT_TOKENS,
          signal: attempt.signal,
        });
        const iterator = events[Symbol.asyncIterator]();
        try {
          let first: IteratorResult<ModelEvent>;
          try {
            first = await firstEvent(iterator, config.LLM_TIMEOUT_MS, () => {
              attempt.abort(new ProviderError('timeout', 'timed out'));
            });
          } catch (error) {
            if (request.signal.aborted) throw error;
            if (error instanceof ProviderError && error.retryable) {
              lastError = error;
              await iterator.return?.();
              continue;
            }
            throw error;
          }
          yield { type: 'model', modelId: model.id };
          if (first.done === true) return;
          yield first.value;
          for (;;) {
            const next = await iterator.next();
            if (next.done === true) return;
            yield next.value;
          }
        } finally {
          request.signal.removeEventListener('abort', onAbort);
        }
      }
      throw lastError;
    },
  };
}
