/**
 * Inputs longer than an embedding model takes (2026-11-26: the local Qwen3-Embedding runs with a 2,048-token context,
 * and one knowledge passage above it failed its whole batch at every run, so that base never got another vector).
 * The server says so, with its limit; the embedder learns it per server and model, cuts each input that is too long
 * to fit, and asks again (./embed.ts › ApiEmbedder). A vector of a passage's opening is far better than none: the
 * passage is still searched by its words and symbols in full.
 */

/** What a server said when an input is longer than the model takes: its limit in tokens, and what was sent if said. */
export interface ContextLimit {
  readonly limit: number;
  readonly sent: number | null;
}

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

/**
 * The limit from a refusal's body, or null when it is not a too-long refusal:
 *  - llama.cpp: `{"error":{"type":"exceed_context_size_error","n_prompt_tokens":9002,"n_ctx":2048,…}}`;
 *  - OpenAI and vLLM: "maximum context length is 8192 tokens, however you requested 9000 tokens";
 *  - Text Embeddings Inference: "must have less than 512 tokens. Given: 600".
 */
export function contextLimitOf(body: string): ContextLimit | null {
  try {
    const parsed = JSON.parse(body) as { readonly error?: Readonly<Record<string, unknown>> };
    const error = parsed.error;
    if (error?.['type'] === 'exceed_context_size_error') {
      const limit = num(error['n_ctx']);
      if (limit !== null) return { limit, sent: num(error['n_prompt_tokens']) };
    }
  } catch {
    // not JSON: the words below
  }
  const openai = /maximum context length is (\d+) tokens(?:[^\d]*?requested (\d+))?/i.exec(body);
  if (openai !== null) return { limit: Number(openai[1]), sent: openai[2] === undefined ? null : Number(openai[2]) };
  const tei = /less than (\d+) tokens\.?\s*Given:\s*(\d+)/i.exec(body);
  if (tei !== null) return { limit: Number(tei[1]), sent: Number(tei[2]) };
  // llama.cpp's words, when its body is not the JSON above: "request (9002 tokens) exceeds the available context size
  // (2048 tokens)".
  const llama = /request \((\d+) tokens\) exceeds the available context size \((\d+) tokens\)/i.exec(body);
  if (llama !== null) return { limit: Number(llama[2]), sent: Number(llama[1]) };
  return null;
}

/** Characters per token assumed when a server gave its limit but not what was sent (code runs near 2.5–3). */
export const SAFE_CHARS_PER_TOKEN = 2.5;

/**
 * The characters an input may have after a refusal: the longest input scaled down to the limit (with 5% to spare)
 * when the server said what was sent, else the limit at SAFE_CHARS_PER_TOKEN; always below `longest`, so each
 * refusal makes the inputs shorter.
 */
export function charsAfter(refusal: ContextLimit, longest: number): number {
  const scaled =
    refusal.sent === null
      ? Math.floor(refusal.limit * SAFE_CHARS_PER_TOKEN)
      : Math.floor((longest * refusal.limit * 0.95) / refusal.sent);
  return Math.max(1, Math.min(scaled, Math.floor(longest * 0.9)));
}

/** `text` cut to at most `chars` characters, at the last line or word end in its final fifth when there is one. */
export function fitText(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const cut = text.slice(0, chars);
  const floor = Math.floor(chars * 0.8);
  const line = cut.lastIndexOf('\n');
  if (line >= floor) return cut.slice(0, line);
  const space = cut.lastIndexOf(' ');
  return space >= floor ? cut.slice(0, space) : cut;
}

/** Per server and model: the characters an input may have, once a server has said its limit. */
const learned = new Map<string, number>();

export function learnedChars(key: string): number | null {
  return learned.get(key) ?? null;
}

export function learnChars(key: string, chars: number): void {
  const before = learned.get(key);
  if (before === undefined || chars < before) learned.set(key, chars);
}

/** Forget what was learned (a verifier starting clean). */
export function forgetLearnedChars(): void {
  learned.clear();
}
