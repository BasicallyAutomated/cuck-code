/**
 * ModelNotice — why a 3D model is not on screen (the props' JSDoc in ../../types.ts says when to use it): a compact
 * EmptyState per refusal, its numbers from the limits the model went over, and Try again after a failed download.
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import { MODEL_LIMITS } from '../../lib/gltf/prepare.ts';
import type { ModelNoticeKind, ModelNoticeProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { EmptyState } from '../../EmptyState/EmptyState.tsx';
import { formatBytes, formatWhole } from '../lib/format.ts';
import type { ModelLimits } from '../../lib/gltf/prepare.ts';

function description(kind: ModelNoticeKind, limits: ModelLimits): CopyText {
  switch (kind) {
    case 'tooLarge':
      return t('ui.threeD.notice.tooLarge.description', { limit: formatBytes(limits.maxBytes) });
    case 'tooComplex':
      return t('ui.threeD.notice.tooComplex.description', {
        triangles: formatWhole(limits.maxTriangles),
        drawCalls: formatWhole(limits.maxDrawCalls),
      });
    case 'textures':
      return t('ui.threeD.notice.textures.description', { size: formatWhole(limits.maxTextureSize) });
    default:
      return t(`ui.threeD.notice.${kind}.description`);
  }
}

export function ModelNotice({ kind, limits = MODEL_LIMITS, onRetry }: ModelNoticeProps) {
  const retry =
    kind === 'failed' && onRetry !== undefined ? (
      <Button variant="secondary" icon="regenerate" onClick={onRetry}>
        {t('ui.threeD.notice.retry')}
      </Button>
    ) : undefined;
  return (
    <div data-ui="model-notice" data-kind={kind} role={kind === 'failed' ? 'alert' : 'status'}>
      <EmptyState
        icon={kind === 'failed' ? 'error' : 'model3d'}
        title={t(`ui.threeD.notice.${kind}.title`)}
        description={description(kind, limits)}
        {...(retry === undefined ? {} : { action: retry })}
      />
    </div>
  );
}
