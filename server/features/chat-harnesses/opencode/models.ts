/**
 * Which models OpenCode offers a chat, and how a turn names one to it (pure). The person's own accounts decide: every
 * catalogue model one of their OpenCode accounts serves (../../accounts: a key account of a vendor OpenCode takes, or
 * their own model server, e.g. a local Qwen behind an OpenAI-compatible endpoint).
 *
 *  - An Anthropic account runs OpenCode's own `anthropic` provider (`anthropic/<model>`), at the account's base URL when
 *    it has one.
 *  - Every other vendor runs as ONE provider of the run's own, `cuck`: OpenAI-compatible (`@ai-sdk/openai-compatible`),
 *    at the account's base URL (or the vendor's default), its key from the run's environment (`{env:…}`, never in the
 *    config). The model is `cuck/<vendor's model id>`.
 *
 * A chat's `modelId` is the catalogue id (`local/qwen3-coder-30b`, `fireworks/…`), the same id the rest of the app
 * uses, so the model menu, the ledger and a later switch back to this app's agent all read it the same way.
 */
import type { ChatHarnessModel } from '../../../../src/api/contract/index.ts';
import type { EngineKeyVendor } from '../../engines/sign-in.ts';

/** The provider id OpenCode is given for every OpenAI-shaped account. */
export const OPENCODE_PROVIDER = 'cuck';

/** A vendor's own endpoint, for an account with no base URL of its own (a local server always names its own). */
const DEFAULT_BASE: Readonly<Partial<Record<EngineKeyVendor, string>>> = {
  'openai-compatible': 'https://api.openai.com/v1',
  fireworks: 'https://api.fireworks.ai/inference/v1',
  ollama: 'http://127.0.0.1:11434/v1',
};

/** The variable the run's key is in (../../engines/sign-in.ts `engineEnv` puts it there). */
const KEY_ENV: Readonly<Record<EngineKeyVendor, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  'openai-compatible': 'OPENAI_API_KEY',
  fireworks: 'FIREWORKS_API_KEY',
  local: 'OPENAI_API_KEY',
  ollama: 'OPENAI_API_KEY',
};

/** One catalogue model as OpenCode needs it. */
export interface OpenCodeCatalogueModel {
  readonly id: string;
  readonly vendorModel: string;
  readonly displayName: string;
}

/** What a turn hands OpenCode: the model by its name there, and the provider settings that make that name work. */
export interface OpenCodeModelPlan {
  readonly engineModel: string;
  readonly providerConfig: Readonly<Record<string, unknown>> | undefined;
}

/**
 * The plan for `model` on an account of `vendor` at `baseUrl`; null when the account cannot run it here (a local
 * server with no address).
 */
export function openCodeModelPlan(
  vendor: EngineKeyVendor,
  baseUrl: string | null,
  model: OpenCodeCatalogueModel,
  label: string,
): OpenCodeModelPlan | null {
  if (vendor === 'anthropic') {
    return {
      engineModel: `anthropic/${model.vendorModel}`,
      providerConfig: baseUrl === null ? undefined : { anthropic: { options: { baseURL: baseUrl } } },
    };
  }
  const base = baseUrl ?? DEFAULT_BASE[vendor] ?? null;
  if (base === null) return null;
  return {
    engineModel: `${OPENCODE_PROVIDER}/${model.vendorModel}`,
    providerConfig: {
      [OPENCODE_PROVIDER]: {
        npm: '@ai-sdk/openai-compatible',
        name: label,
        options: { baseURL: base, apiKey: `{env:${KEY_ENV[vendor]}}` },
        models: { [model.vendorModel]: { name: model.displayName } },
      },
    },
  };
}

/** The model menu's entries: each model once (the first account that serves it names it), in catalogue order. */
export function openCodeMenu(
  models: readonly OpenCodeCatalogueModel[],
  servedBy: (modelId: string) => { readonly label: string } | null,
): readonly ChatHarnessModel[] {
  const out: ChatHarnessModel[] = [];
  for (const model of models) {
    const account = servedBy(model.id);
    if (account === null) continue;
    out.push({ id: model.id, name: model.displayName, note: account.label });
  }
  return out;
}
