/**
 * Mounts the settings dialog (its own lazy chunk) the first time `?settings` is in the URL, then keeps it mounted so
 * closing plays its exit motion. The dialog reads its address and moves through the URL by the callbacks here,
 * which keep their identity across navigations: a change elsewhere in the URL never re-renders the dialog's body.
 */
import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { loadSettingsDialog, settingsDialogIfLoaded } from '../../features/settings/feature.ts';
import { useSettingsDialog, type SettingsDialogControl } from './settings-dialog.ts';

const LazySettingsDialog = lazy(() => loadSettingsDialog().then((Component) => ({ default: Component })));

/** The dialog to mount: the loaded one directly (prefetched from the profile menu), else through React.lazy. */
const pickDialog = () => settingsDialogIfLoaded() ?? LazySettingsDialog;

export function SettingsHost() {
  const dialog = useSettingsDialog();
  // Chosen once, when the dialog first mounts (switching type later would remount it).
  const [SettingsDialog, setSettingsDialog] = useState<ReturnType<typeof pickDialog> | null>(() =>
    dialog.open ? pickDialog() : null,
  );
  if (dialog.open && SettingsDialog === null) setSettingsDialog(() => pickDialog());
  // While closing, the body keeps the address it showed (no flash of the start during the exit motion).
  const [shown, setShown] = useState(dialog.address);
  if (dialog.open && dialog.address !== shown) setShown(dialog.address);

  const latest = useRef<SettingsDialogControl>(dialog);
  useLayoutEffect(() => {
    latest.current = dialog;
  });
  const onOpenChange = useCallback((next: boolean) => {
    if (!next) latest.current.close();
  }, []);
  const onNavigate = useCallback((address: string, how: 'push' | 'replace') => {
    latest.current.go(address, how);
  }, []);
  const onBack = useCallback(() => {
    latest.current.back();
  }, []);

  if (SettingsDialog === null) return null;
  return (
    <Suspense fallback={null}>
      <SettingsDialog
        open={dialog.open}
        onOpenChange={onOpenChange}
        address={shown}
        onNavigate={onNavigate}
        onBack={onBack}
      />
    </Suspense>
  );
}
