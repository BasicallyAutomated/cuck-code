/**
 * The Internet tab on a phone: the phone's Code view has no side bar (A2.38), so this is a section above the agent's
 * transcript that opens the same view as a bottom sheet. On wider layouts it draws nothing (the side bar's Network
 * tab is there). The view itself loads only when the sheet opens.
 */
import { lazy, Suspense, useState } from 'react';
import { useShellLayout } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Dialog, Skeleton } from '@cuckcode/ui';

const NetworkView = lazy(() => import('./NetworkView.tsx').then((module) => ({ default: module.NetworkView })));

export function PhoneNetwork() {
  const t = useCopy();
  const { layout } = useShellLayout();
  const [open, setOpen] = useState(false);
  if (layout !== 'compact') return null;
  return (
    <>
      <Button
        variant="secondary"
        icon="connector"
        fullWidth
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('code.network.label')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t('code.network.label')} presentation="sheet">
        <Suspense fallback={<Skeleton lines={6} />}>
          <NetworkView />
        </Suspense>
      </Dialog>
    </>
  );
}
