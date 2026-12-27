/**
 * A benchmark run on the owner's own GPU (2026-11-23): llama.cpp's `llama-server`
 * speaks the OpenAI chat API, so a local model is an `openai/<alias>` catalogue entry (packages/model-routing) served
 * by an `openai-compatible` account whose base URL is that server. The run's engine gets that one account and no
 * other vendor's key, so nothing it does can reach a paid API; the models are priced at zero, so no price, cap or
 * wallet is asked for.
 *
 * llama-server answers whatever model it has loaded, whatever name a request gives, so before any trial the run asks
 * the server what it serves (`GET <base>/models`) and refuses a server that is down or serves another model: a result
 * filed under the wrong model would be worse than no result.
 *
 * The servers are the owner's user units on buildbox (`llama-qwen.service` on :8080, `llama-inkling.service` on :8081;
 * one at a time, they share the 5090). Starting one is the operator's step, never the benchmark's.
 */
import type { Catalogue } from '@cuckcode/model-routing';

/** Where each local model's server listens on buildbox; `--base-url` names another. */
export const LOCAL_ENDPOINTS: Readonly<Record<string, string>> = {
  'openai/qwen3.8-27b': 'http://127.0.0.1:8080/v1',
  'openai/inkling-2-mini': 'http://127.0.0.1:8081/v1',
  // Named modes of the same two servers (packages/model-routing catalogue): the env file picks quant and context.
  'openai/qwen3.8-27b-128k': 'http://127.0.0.1:8080/v1',
};

/** llama-server checks no key unless started with `--api-key`; the adapter sends one, so it gets a placeholder. */
const PLACEHOLDER_KEY = 'local-llama-server';

export interface LocalRun {
  readonly baseUrl: string;
  /** What the run's engine reads its key and base URL from (instead of the process's environment). */
  readonly source: Readonly<Record<string, string>>;
}

export type LocalChoice =
  | { readonly kind: 'vendor' }
  | ({ readonly kind: 'local' } & LocalRun)
  | { readonly kind: 'refused'; readonly why: string };

/**
 * Whether a run is local: a model with a known endpoint, or any `openai-compatible` model given `--base-url`.
 * `--base-url` on another vendor's model is refused.
 */
export function localRunFor(catalogue: Catalogue, modelId: string, baseUrl: string | undefined): LocalChoice {
  const entry = catalogue.get(modelId);
  if (entry === undefined) return { kind: 'refused', why: `${modelId} is not in the catalogue` };
  const base = (baseUrl ?? LOCAL_ENDPOINTS[modelId] ?? '').replace(/\/+$/, '');
  if (base === '') return { kind: 'vendor' };
  if (entry.vendor !== 'openai-compatible')
    return { kind: 'refused', why: `--base-url serves openai-compatible models; ${modelId} is ${entry.vendor}` };
  return { kind: 'local', baseUrl: base, source: { OPENAI_API_KEY: PLACEHOLDER_KEY, OPENAI_BASE_URL: base } };
}

/** True when the model costs nothing per token (a local model): no price or cap is needed to run it. */
export function isFree(catalogue: Catalogue, modelId: string): boolean {
  const price = catalogue.get(modelId)?.price ?? null;
  return (
    price !== null &&
    price.inputPerMTok === 0 &&
    price.outputPerMTok === 0 &&
    (price.cacheReadPerMTok ?? 0) === 0 &&
    (price.cacheWritePerMTok ?? 0) === 0
  );
}

/** Null when the server at `baseUrl` serves `vendorModel`; else why the run must not start. */
export async function checkLocalServer(
  baseUrl: string,
  vendorModel: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  let body: unknown;
  try {
    const response = await fetchFn(`${baseUrl}/models`, {
      headers: { accept: 'application/json', authorization: `Bearer ${PLACEHOLDER_KEY}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return `${baseUrl}/models answered HTTP ${String(response.status)} (is the model still loading?)`;
    body = await response.json();
  } catch (error) {
    return `no server at ${baseUrl} (${error instanceof Error ? error.message : 'unknown'}): start its unit first`;
  }
  const data = typeof body === 'object' && body !== null ? (body as { data?: unknown }).data : undefined;
  const served = Array.isArray(data)
    ? data.flatMap((row) => {
        const id = typeof row === 'object' && row !== null ? (row as { id?: unknown }).id : undefined;
        return typeof id === 'string' ? [id] : [];
      })
    : [];
  if (served.includes(vendorModel)) return null;
  return `${baseUrl} serves ${served.length === 0 ? 'no model' : served.join(', ')}, not ${vendorModel}`;
}
