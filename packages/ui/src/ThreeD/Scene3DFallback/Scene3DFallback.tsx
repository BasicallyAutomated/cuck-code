/**
 * Scene3DFallback — what a 3D view shows instead of its canvas (the props' JSDoc in ../../types.ts says when to use
 * it): an EmptyState saying why, with Reload view when trying again can help (a lost context, a failed start).
 */
import { t } from '../../adapters/strings.ts';
import type { Scene3DFallbackProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { EmptyState } from '../../EmptyState/EmptyState.tsx';

export function Scene3DFallback({ reason, onRetry }: Scene3DFallbackProps) {
  const retry =
    onRetry !== undefined && reason !== 'unavailable' ? (
      <Button variant="secondary" icon="regenerate" onClick={onRetry}>
        {t('ui.threeD.fallback.retry')}
      </Button>
    ) : undefined;
  return (
    <div data-ui="scene-3d-fallback" data-reason={reason} role="status">
      <EmptyState
        icon="model3d"
        title={t(`ui.threeD.fallback.${reason}.title`)}
        description={t(`ui.threeD.fallback.${reason}.description`)}
        {...(retry === undefined ? {} : { action: retry })}
      />
    </div>
  );
}
