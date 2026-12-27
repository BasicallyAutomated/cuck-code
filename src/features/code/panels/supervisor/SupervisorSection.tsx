/**
 * The supervisor chip's section above the agent's transcript: the chip itself is its own chunk, loaded after the
 * Code tab. The registry renders agent sections without a Suspense boundary, so this file holds one. Its root is a
 * code.module.css `.section`, so the agent column gives it its own height and leaves the transcript the free one.
 */
import { lazy, Suspense } from 'react';
import { Spinner } from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';
import code from '../../code.module.css';

const SupervisorChip = lazy(() =>
  import('./SupervisorChip.tsx').then((module) => ({ default: module.SupervisorChip })),
);

export function SupervisorSection() {
  const t = useCopy();
  return (
    <div className={code['section']} data-ui="code-supervisor">
      <Suspense fallback={<Spinner label={t('code.supervisor.region')} />}>
        <SupervisorChip />
      </Suspense>
    </div>
  );
}
