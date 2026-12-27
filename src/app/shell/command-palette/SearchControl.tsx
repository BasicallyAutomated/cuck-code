/**
 * The way to the command palette without a keyboard (capability `commandPalette`): a NavAction in the rail's foot
 * (medium/expanded) or an IconButton in the compact header. It announces its shortcut (`aria-keyshortcuts`) and
 * says it opens a dialog.
 */
import { useCopy } from '../../../copy/index.ts';
import { chordsForRuntime, toAriaKeyShortcuts } from '../../../lib/keyboard.ts';
import { IconButton, NavAction } from '@cuckcode/ui';
import { useShortcutRegistry } from '../shortcuts.ts';
import { openOverlay, useShellOverlay } from './palette-state.ts';
import { SHELL_SHORTCUT_BINDINGS } from './shortcuts.ts';

export function SearchControl({ placement }: { readonly placement: 'rail' | 'header' }) {
  const t = useCopy();
  const registry = useShortcutRegistry();
  const open = useShellOverlay() === 'palette';
  // From the binding itself: the host registers it in an effect, after this first renders.
  const keys = toAriaKeyShortcuts(chordsForRuntime(SHELL_SHORTCUT_BINDINGS.palette, registry.runtime), registry.os);
  const shared = {
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': open,
    ...(keys === '' ? {} : { 'aria-keyshortcuts': keys }),
    onClick: () => {
      openOverlay('palette');
    },
  };
  if (placement === 'header') {
    return <IconButton icon="search" variant="ghost" label={t('shell.palette.open')} {...shared} />;
  }
  return (
    <NavAction
      placement="rail"
      icon="search"
      label={t('shell.palette.navLabel')}
      accessibleLabel={t('shell.palette.open')}
      {...shared}
    />
  );
}
