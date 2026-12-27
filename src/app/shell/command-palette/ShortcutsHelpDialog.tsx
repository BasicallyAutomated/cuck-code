/**
 * The keyboard-shortcuts help ("?"; its own lazy chunk): every shortcut registered right now that has a label (the
 * registry is the source, so a page's own shortcuts show while that page is open), each with its chords for this
 * runtime and OS (a key sequence, "G then I", as its keys in turn). The list is read each time the dialog opens and
 * kept while it closes.
 */
import { useState } from 'react';
import { useCopy } from '../../../copy/index.ts';
import type { RegisteredShortcut } from '../../../lib/keyboard.ts';
import { DescriptionList, Dialog, Inline, Kbd, Text, type DescriptionItem } from '@cuckcode/ui';
import { useShortcutRegistry } from '../shortcuts.ts';

export interface ShortcutsHelpDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

const listed = (shortcut: RegisteredShortcut): boolean =>
  shortcut.label !== undefined && (shortcut.chords.length > 0 || (shortcut.sequence?.length ?? 0) > 0);

export function ShortcutsHelpDialog({ open, onOpenChange }: ShortcutsHelpDialogProps) {
  const t = useCopy();
  const registry = useShortcutRegistry();
  const [snapshot, setSnapshot] = useState<{ readonly open: boolean; readonly list: readonly RegisteredShortcut[] }>({
    open: false,
    list: [],
  });
  if (open !== snapshot.open) setSnapshot({ open, list: open ? registry.list().filter(listed) : snapshot.list });

  const items = snapshot.list.map((shortcut): DescriptionItem => ({
    id: shortcut.id,
    term: shortcut.label,
    details:
      shortcut.sequence === undefined ? (
        <Inline gap="2" align="center" wrap>
          {shortcut.chords.map((chord, index) => (
            <Inline key={chord} gap="2" align="center">
              {index > 0 ? (
                <Text size="xs" tone="subtle">
                  {t('shell.shortcuts.or')}
                </Text>
              ) : null}
              <Kbd chord={chord} />
            </Inline>
          ))}
        </Inline>
      ) : (
        // A key sequence ("G then I"): each key in turn.
        <Inline gap="2" align="center" wrap>
          {shortcut.sequence.map((key, index) => (
            <Inline key={`${String(index)}-${key}`} gap="2" align="center">
              {index > 0 ? (
                <Text size="xs" tone="subtle">
                  {t('shell.shortcuts.then')}
                </Text>
              ) : null}
              <Kbd chord={key} />
            </Inline>
          ))}
        </Inline>
      ),
  }));

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('shell.shortcuts.title')}
      description={t('shell.shortcuts.description')}
      size="md"
    >
      <DescriptionList items={items} layout="columns" />
    </Dialog>
  );
}

export default ShortcutsHelpDialog;
