/**
 * ModelLoadProgress — a 3D model on its way (the props' JSDoc in ../../types.ts says when to use it): a ProgressBar
 * named by the stage, with the bytes while they are known, indeterminate otherwise.
 */
import { t } from '../../adapters/strings.ts';
import type { ModelLoadProgressProps } from '../../types.ts';
import { ProgressBar } from '../../ProgressBar/ProgressBar.tsx';
import { formatBytes } from '../lib/format.ts';

export function ModelLoadProgress({ stage, loaded, total }: ModelLoadProgressProps) {
  const known = stage === 'download' && loaded !== undefined && total !== undefined && total > 0;
  return (
    <div data-ui="model-load-progress" data-stage={stage}>
      <ProgressBar
        label={t(`ui.threeD.progress.${stage}`)}
        value={known ? loaded : null}
        {...(known
          ? {
              max: total,
              valueText: t('ui.threeD.progress.bytes', { loaded: formatBytes(loaded), total: formatBytes(total) }),
            }
          : {})}
      />
    </div>
  );
}
