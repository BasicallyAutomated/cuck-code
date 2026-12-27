/**
 * The Previews panel on a phone: the phone's Code view has no bottom panel (A2.38), so this is a section above the
 * agent's transcript that opens the same panel as a bottom sheet. On wider layouts it draws nothing (the bottom
 * panel's Previews tab is there).
 */
import { lazy, Suspense, useState } from 'react';
import { useShellLayout } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Dialog, Spinner } from '@cuckcode/ui';

/** The panel's own chunk, loaded when the sheet first opens (the sheet's content mounts only while it is open). */
const PreviewsPanel = lazy(() => import('./PreviewsPanel.tsx').then((module) => ({ default: module.PreviewsPanel })));

export function PhonePreviews() {
  const t = useCopy();
  const { layout } = useShellLayout();
  const [open, setOpen] = useState(false);
  if (layout !== 'compact') return null;
  return (
    <>
      <Button
        variant="secondary"
        icon="play"
        fullWidth
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('code.previews.label')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t('code.previews.label')} presentation="sheet">
        <Suspense fallback={<Spinner label={t('code.previews.label')} />}>
          <PreviewsPanel />
        </Suspense>
      </Dialog>
    </>
  );
}
