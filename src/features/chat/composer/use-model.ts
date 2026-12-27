/**
 * The model picker's state (CAPABILITIES.chat.modelPicker): the models from `GET /v1/models` (once per session)
 * and the user's choice (the chat UI store, this session). Until the user picks one, the server's default is shown
 * and requests name no model, so the server's default answers.
 *
 * While the list is loading, failed or empty there is no picker (`undefined`): the composer works without one and
 * the server's default answers. With the capability off, nothing is fetched and requests never name a model.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { ModelInfo } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import type { ModelBadge, ModelOption } from '@cuckcode/ui';
import { modelsQueryOptions } from '../state/queries.ts';
import type { ChatRuntime } from '../state/runtime.ts';
import type { ComposerModel } from './ComposerOptions.tsx';

export function useComposerModel(runtime: ChatRuntime): ComposerModel | undefined {
  const t = useCopy();
  const { store } = runtime.ui;
  const query = useQuery({ ...modelsQueryOptions(runtime.services.api), enabled: CAPABILITIES.chat.modelPicker });
  const chosen = useStore(store, (state) => state.modelId);
  const setModel = useStore(store, (state) => state.setModel);
  const { data } = query;
  return useMemo(() => {
    if (!CAPABILITIES.chat.modelPicker || data === undefined || data.models.length === 0) return undefined;
    const tagLabel = (tag: ModelInfo['tags'][number]): CopyText => t(`chat.composer.modelTags.${tag}`);
    const models = data.models.map((model): ModelOption => ({
      id: model.id,
      name: model.name,
      description: model.description,
      badges: model.tags.map((tag): ModelBadge => ({
        label: tagLabel(tag),
        ...(tag === 'beta' ? { tone: 'accent' as const } : {}),
      })),
      ...(model.available ? {} : { disabledReason: t('chat.composer.modelUnavailable') }),
    }));
    return { value: chosen ?? data.defaultModelId, models, onChange: setModel };
  }, [data, chosen, setModel, t]);
}

/** The model a request names: the user's choice, or none (the server's default). */
export function chosenModelId(runtime: ChatRuntime): { readonly modelId?: string } {
  if (!CAPABILITIES.chat.modelPicker) return {};
  const chosen = runtime.ui.store.getState().modelId;
  return chosen === null ? {} : { modelId: chosen };
}
