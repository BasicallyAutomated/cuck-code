/**
 * A projectless chat on a small screen (./ChatPage.tsx): a phone (the compact layout), or a page shorter than
 * SHORT_PAGE_REM root font sizes (a short window, 200% text). There the chat's own row (its session picker, Move into a
 * project, pin, settings, Archive) and its notice would leave the conversation a sliver between the page's header and
 * the composer, or push the composer under a phone's keyboard: they move behind one "Chat options" button in the page's
 * header, which opens them in a sheet. Elsewhere they stay above the conversation.
 */
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useShellLayout } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { IconButton, Sheet, Stack } from '@cuckcode/ui';

/**
 * "Chat options" in the page header's `slot` (an element the page keeps among its header actions), opening `children`
 * in a sheet: from the bottom on a phone, from the side elsewhere. `open` is the host's, so an action in it that opens
 * a dialog of the page's own (Move into a project) can close it first.
 */
export function ChatOptions({
  slot,
  open,
  onOpenChange,
  children,
}: {
  readonly slot: HTMLElement;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const t = useCopy();
  const { layout } = useShellLayout();
  return createPortal(
    <>
      <IconButton
        icon="settings"
        variant="ghost"
        label={t('code.chats.options')}
        onClick={() => {
          onOpenChange(true);
        }}
      />
      <Sheet
        open={open}
        onOpenChange={onOpenChange}
        title={t('code.chats.options')}
        edge={layout === 'compact' ? 'bottom' : 'end'}
      >
        <Stack gap="4">{children}</Stack>
      </Sheet>
    </>,
    slot,
  );
}
