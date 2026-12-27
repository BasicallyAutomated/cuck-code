/**
 * Which knob a model has for "how hard to think" (the field a provider adapter sends), or none. One table, read by the
 * provider adapters (server/core/llm/effort.ts) and by the catalogue the app shows ("no effort control for this
 * model"), so the screen never offers a setting no vendor would receive.
 *  - `anthropic-effort`: `output_config.effort` (Opus 4.5+, Sonnet 4.6+, Haiku 5+, Fable, Mythos; not Haiku 4.5 or
 *    Sonnet 4.5, which refuse it);
 *  - `openai-reasoning-effort`: `reasoning_effort` on OpenAI's o-series and GPT-5;
 *  - `fireworks-reasoning-effort`: `reasoning_effort` on Fireworks reasoning models (GLM, Kimi, Qwen, DeepSeek, …);
 *  - `template-kwargs`: `chat_template_kwargs` on a server of the person's own (llama.cpp, vLLM): low turns thinking off.
 * Ollama and Google have none here: effort is ignored and the app says so.
 */
import type { VendorKind } from './types.ts';

export type EffortKnob =
  'anthropic-effort' | 'openai-reasoning-effort' | 'fireworks-reasoning-effort' | 'template-kwargs';

const OPEN_REASONING = /(glm|kimi|qwen|deepseek|gpt-oss|minimax|nemotron|gemma|think|reason|r1\b)/i;

/** The vendor's own model name (`claude-opus-5-5`, `accounts/fireworks/models/glm-5p3`) → its effort knob, or null. */
export function effortKnob(vendor: VendorKind, vendorModel: string): EffortKnob | null {
  const name = vendorModel.slice(vendorModel.lastIndexOf('/') + 1);
  switch (vendor) {
    case 'anthropic': {
      if (/^claude-(fable|mythos)-/.test(name)) return 'anthropic-effort';
      const match = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(name);
      if (match === null) return null;
      const major = Number(match[2]);
      const minor = Number(match[3] ?? 0);
      if (major >= 5) return 'anthropic-effort';
      if (major === 4 && match[1] === 'opus' && minor >= 5) return 'anthropic-effort';
      if (major === 4 && match[1] === 'sonnet' && minor >= 6) return 'anthropic-effort';
      return null;
    }
    case 'openai-compatible':
      return /^(o\d|gpt-5)/.test(name) ? 'openai-reasoning-effort' : null;
    case 'fireworks':
      return OPEN_REASONING.test(name) ? 'fireworks-reasoning-effort' : null;
    case 'local':
      return OPEN_REASONING.test(name) ? 'template-kwargs' : null;
    case 'ollama':
    case 'cloudflare':
    case 'aimlapi':
      // Ollama has no knob wired; a decision model (Cloudflare, AIMLAPI) generates no text, so it has nothing to think.
      return null;
  }
}
