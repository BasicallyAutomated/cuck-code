/** Fireworks AI: an OpenAI-compatible Chat Completions API (provider `fireworks`; models `accounts/fireworks/models/…`). */
import type { ModelProvider } from '../types.ts';
import { openAiProvider } from './openai.ts';

export const FIREWORKS_BASE_URL = 'https://api.fireworks.ai/inference/v1';

export function fireworksProvider(baseUrl: string, apiKey: string): ModelProvider {
  // Isolated, never the shared cache (OpenAiOptions.promptCacheIsolation).
  return openAiProvider({ id: 'fireworks', baseUrl, apiKey, tokenField: 'max_tokens', promptCacheIsolation: true });
}
