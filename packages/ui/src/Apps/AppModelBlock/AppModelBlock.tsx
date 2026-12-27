/**
 * AppModelBlock — an app's 3D model (the props' JSDoc in ../../types.ts says when to use it): a ModelViewer (the
 * door: the 3D chunk loads only when a model block shows) over the runtime's model loader, named by the block's
 * description. Without a loader (the app runs where models are not fetched) a compact notice says so; without an
 * address, that one is needed.
 */
import { useMemo } from 'react';
import { t } from '../../adapters/strings.ts';
import type { AppModelBlockProps, ModelSource } from '../../types.ts';
import { EmptyState } from '../../EmptyState/EmptyState.tsx';
import { ModelViewer } from '../../ThreeD/ModelViewer/ModelViewer.tsx';
import { dataText, useAppRuntime } from '../runtime.ts';

export function AppModelBlock({ block }: AppModelBlockProps) {
  const { loadModel } = useAppRuntime();
  const { url } = block;
  const source = useMemo<ModelSource | null>(
    () =>
      loadModel === null || url === '' ? null : { key: url, load: (signal: AbortSignal) => loadModel(url, signal) },
    [loadModel, url],
  );
  if (loadModel === null) {
    return (
      <EmptyState
        icon="model3d"
        title={t('ui.apps.model.unavailable.title')}
        description={t('ui.apps.model.unavailable.description')}
      />
    );
  }
  if (source === null) {
    return <EmptyState icon="model3d" title={t('ui.apps.blocks.model')} description={t('ui.apps.model.noAddress')} />;
  }
  return <ModelViewer label={dataText(block.alt)} source={source} showStats={false} size="sm" />;
}
