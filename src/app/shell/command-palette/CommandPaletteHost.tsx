/**
 * Mounted once by the shell (capability `commandPalette`): registers Mod+K (the palette) and "?" (the
 * keyboard-shortcuts help) in the app-wide shortcut registry, and mounts each overlay — its own lazy chunk — the
 * first time it opens, then keeps it mounted so closing plays its exit motion.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { t } from '../../../copy/index.ts';
import { useShortcutRegistry } from '../shortcuts.ts';
import { closeOverlay, openOverlay, useShellOverlay, type ShellOverlay } from './palette-state.ts';
import { isTyping, SHELL_SHORTCUT_BINDINGS, SHELL_SHORTCUT_IDS } from './shortcuts.ts';

const CommandPaletteDialog = lazy(() => import('./CommandPaletteDialog.tsx'));
const ShortcutsHelpDialog = lazy(() => import('./ShortcutsHelpDialog.tsx'));

/** Mounted from the first opening on. */
function useMountedOnce(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted;
}

export function CommandPaletteHost() {
  const registry = useShortcutRegistry();
  const overlay = useShellOverlay();
  const paletteMounted = useMountedOnce(overlay === 'palette');
  const helpMounted = useMountedOnce(overlay === 'shortcuts');

  useEffect(() => {
    const off = [
      registry.register({
        id: SHELL_SHORTCUT_IDS.palette,
        bindings: SHELL_SHORTCUT_BINDINGS.palette,
        label: t('shell.shortcuts.names.palette'),
        handler: () => {
          openOverlay('palette');
        },
      }),
      registry.register({
        id: SHELL_SHORTCUT_IDS.help,
        bindings: SHELL_SHORTCUT_BINDINGS.help,
        label: t('shell.shortcuts.names.help'),
        when: () => !isTyping(),
        handler: () => {
          openOverlay('shortcuts');
        },
      }),
    ];
    return () => {
      for (const unregister of off) unregister();
      openOverlay(null);
    };
  }, [registry]);

  const onOpenChange = (which: ShellOverlay) => (next: boolean) => {
    if (next) openOverlay(which);
    else closeOverlay(which);
  };

  return (
    <>
      {paletteMounted ? (
        <Suspense fallback={null}>
          <CommandPaletteDialog open={overlay === 'palette'} onOpenChange={onOpenChange('palette')} />
        </Suspense>
      ) : null}
      {helpMounted ? (
        <Suspense fallback={null}>
          <ShortcutsHelpDialog open={overlay === 'shortcuts'} onOpenChange={onOpenChange('shortcuts')} />
        </Suspense>
      ) : null}
    </>
  );
}
