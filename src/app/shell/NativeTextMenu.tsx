/**
 * The Linux desktop app's text menu: Cut / Copy / Paste / Select all on a right-click in a text field or an editor,
 * Copy over selected text (./text-menu.ts). WebKitGTK's own menu is off there (the native context menu policy,
 * ./route-effects.ts), so this is what a right-click on text shows; anywhere else nothing opens, and the app's own
 * menus (a file-tree row, a conversation, a card) open as before: they take the right-click first and stop it.
 *
 * It wraps the whole app in one ContextMenu. React events follow the component tree, so text in dialogs and other
 * portalled layers reaches it too. Its items are worked out from the right-clicked target in the capture phase of
 * that same event, before the menu opens.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ContextMenu } from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import { useServices } from '../services.ts';
import { textMenuItems, textMenuTargetOf, wantsNativeTextMenu, type TextMenuTarget } from './text-menu.ts';

export function NativeTextMenu({ children }: { readonly children: ReactNode }) {
  const t = useCopy();
  const { platform } = useServices();
  const enabled = wantsNativeTextMenu(platform.kind, platform.os);
  const [target, setTarget] = useState<TextMenuTarget | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    const onContextMenu = (event: MouseEvent): void => {
      setTarget(textMenuTargetOf(event.target, document));
    };
    document.addEventListener('contextmenu', onContextMenu, { capture: true });
    return () => {
      document.removeEventListener('contextmenu', onContextMenu, { capture: true });
    };
  }, [enabled]);

  const items = useMemo(
    () =>
      textMenuItems(target, {
        copyText: (text) => platform.copyText(text),
        readClipboardText: platform.readClipboardText?.bind(platform),
        t,
      }),
    [platform, t, target],
  );

  if (!enabled) return children;
  return (
    <ContextMenu label={t('shell.textMenu.label')} items={items}>
      {children}
    </ContextMenu>
  );
}
