/**
 * A provider for ONE account's credential (A1c.5). The gateway's configured providers carry the deployment's own
 * keys from config; a pooled call uses the key of the account that pays, opened from the vault for this call only.
 * The plaintext is `reveal()`ed here and nowhere else: it goes into the vendor's request header and no further.
 */
import type { VendorKind } from '@cuckcode/model-routing';
import type { Secret } from '../secrets/secret.ts';
import { anthropicProvider } from './providers/anthropic.ts';
import { FIREWORKS_BASE_URL, fireworksProvider } from './providers/fireworks.ts';
import { ollamaProvider } from './providers/ollama.ts';
import { openAiProvider } from './providers/openai.ts';
import { isSelfHostedBase } from './self-hosted.ts';
import type { ModelProvider } from './types.ts';

export interface AccountProviderOptions {
  readonly vendor: VendorKind;
  readonly secret: Secret | null;
  /** The vendor's API base when it is not the default (a proxy, a self-hosted server). */
  readonly baseUrl?: string;
}

/** Null when the vendor needs a key and none was given: the caller refuses, it never tries another account's. */
export function providerForAccount(options: AccountProviderOptions): ModelProvider | null {
  const key = options.secret?.reveal();
  switch (options.vendor) {
    case 'anthropic':
      return key === undefined
        ? null
        : anthropicProvider({ id: 'anthropic', baseUrl: options.baseUrl ?? 'https://api.anthropic.com', apiKey: key });
    case 'openai-compatible': {
      if (key === undefined) return null;
      const baseUrl = options.baseUrl ?? 'https://api.openai.com/v1';
      // A server of the person's own (the buildbox gateway) reads `max_tokens` and may be starting its model.
      const own = isSelfHostedBase(baseUrl);
      return openAiProvider({
        id: 'openai',
        baseUrl,
        apiKey: key,
        tokenField: own ? 'max_tokens' : 'max_completion_tokens',
        ...(own ? { coldStart: {} } : {}),
      });
    }
    case 'fireworks':
      return key === undefined ? null : fireworksProvider(options.baseUrl ?? FIREWORKS_BASE_URL, key);
    case 'ollama':
      return ollamaProvider({ id: 'ollama', baseUrl: options.baseUrl ?? 'http://127.0.0.1:11434' });
    case 'cloudflare':
    case 'aimlapi':
      // Decision-model vendors: they answer choices (server/features/models/decision.ts), never chat.
      return null;
    case 'local':
      return options.baseUrl === undefined
        ? null
        : openAiProvider({
            id: 'local',
            baseUrl: options.baseUrl,
            ...(key === undefined ? {} : { apiKey: key }),
            tokenField: 'max_tokens',
            coldStart: {},
          });
  }
}
