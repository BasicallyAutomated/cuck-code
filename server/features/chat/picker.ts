/**
 * The chat's model picker (`listModels`): the gateway's models (the LLM_MODELS pins, then what each vendor with an
 * environment key lists), then every catalogue chat model one of the person's own AI accounts can pay for (a key added
 * in Settings › My AI accounts). Before, a local install whose keys were added in the app, not in its environment,
 * offered only the test model "Echo (test)" (overnight 2026-11-19, gaps item 6). The test model stays only when it is
 * pinned or nothing else can answer.
 */
import type { CatalogueModel, ModelInfo } from '../../../src/api/contract/index.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import type { HandlerContext } from '../../core/http/routes.ts';
import { signedIn } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { actorOf, envOf } from '../accounts/context.ts';
import { catalogue } from '../models/service.ts';

const FAKE = 'fake/echo';

export interface PickerList {
  readonly models: readonly ModelInfo[];
  readonly defaultModelId: string;
}

/** The pool's chat models, merged after the gateway's (see the module comment). Pure. */
export function mergePicker(
  gateway: PickerList,
  pooled: readonly CatalogueModel[],
  pins: readonly string[],
): PickerList {
  const seen = new Set(gateway.models.map((model) => model.id));
  const extra = pooled
    .filter(
      (model) =>
        model.available &&
        !model.capabilities.includes('embeddings') &&
        !model.capabilities.includes('rerank') &&
        !seen.has(model.id),
    )
    .map((model): ModelInfo => ({
      id: model.id,
      name: model.displayName,
      description: '',
      tags: [],
      available: true,
      contextWindow: model.contextTokens,
    }));
  if (extra.length === 0) return gateway;
  const real = [...gateway.models, ...extra].filter((model) => model.id !== FAKE || pins.includes(FAKE));
  const keepsDefault = real.some((model) => model.id === gateway.defaultModelId && model.available);
  const standard = pooled.find((model) => extra.some((one) => one.id === model.id) && model.tier === 'standard');
  return {
    models: real,
    defaultModelId: keepsDefault ? gateway.defaultModelId : (standard?.id ?? extra[0]?.id ?? gateway.defaultModelId),
  };
}

/** The catalogue models the caller's AI accounts serve; none when this app has no accounts, or on any failure. */
export async function pooledModels(ctx: HandlerContext, services: AppServices): Promise<readonly CatalogueModel[]> {
  if (!moduleRuns(services, 'accounts') || !moduleRuns(services, 'models')) return [];
  try {
    return (await catalogue(envOf(ctx, services), actorOf(signedIn(ctx)))).models;
  } catch (error) {
    services.log.warn({ err: error }, 'the picker could not read the AI accounts’ models');
    return [];
  }
}
