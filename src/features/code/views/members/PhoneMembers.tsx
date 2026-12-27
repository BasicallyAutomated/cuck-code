/**
 * The Members tab on a phone: the phone's Code view has no side bar (A2.38), so this is an opener on its More view
 * that opens the same panel as a bottom sheet (the walk of accounts phase 3: New project says to add people from the
 * Members panel, and a phone had no way there). On wider layouts it draws nothing (the side bar's tab is there). The
 * panel itself loads only when the sheet opens.
 */
import { lazy, Suspense, useState } from 'react';
import { useShellLayout } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Dialog, Skeleton } from '@cuckcode/ui';
import { MEMBERS_ICON } from './icon.ts';

const MembersView = lazy(() => import('./MembersView.tsx').then((module) => ({ default: module.MembersView })));

export function PhoneMembers() {
  const t = useCopy();
  const { layout } = useShellLayout();
  const [open, setOpen] = useState(false);
  if (layout !== 'compact') return null;
  return (
    <>
      <Button
        variant="secondary"
        icon={MEMBERS_ICON}
        fullWidth
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('projectMembers.label')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t('projectMembers.label')} presentation="sheet">
        <Suspense fallback={<Skeleton lines={4} />}>
          <MembersView />
        </Suspense>
      </Dialog>
    </>
  );
}
