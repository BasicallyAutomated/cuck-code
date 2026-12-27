/**
 * The topology view on a phone: the phone's Code view has no bottom panel (A2.38), so this is a section above the
 * agent's transcript that opens the same view as a bottom sheet. On wider layouts it draws nothing (the bottom
 * panel's Runs tab is there). The view itself loads only when the sheet opens (its own chunk).
 */
import { lazy, Suspense, useState } from 'react';
import { useShellLayout } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Dialog, Spinner } from '@cuckcode/ui';

const TopologyView = lazy(() => import('./TopologyView.tsx').then((module) => ({ default: module.TopologyView })));

export function PhoneRuns() {
  const t = useCopy();
  const { layout } = useShellLayout();
  const [open, setOpen] = useState(false);
  if (layout !== 'compact') return null;
  return (
    <>
      <Button
        variant="secondary"
        icon="server"
        fullWidth
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('code.runs.tab')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t('code.runs.tab')} presentation="sheet">
        {open ? (
          <Suspense fallback={<Spinner label={t('code.runs.region')} />}>
            <TopologyView />
          </Suspense>
        ) : null}
      </Dialog>
    </>
  );
}
