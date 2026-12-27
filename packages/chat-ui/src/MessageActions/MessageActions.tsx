/**
 * MessageActions — the row under a message: Copy, Regenerate, Edit, FeedbackButtons and More, in that order, in a
 * named group (each control its own tab stop, like the rest of a message's controls).
 *  - Copy writes `copyText` (the library’s copy behaviour, ../../lib/use-copy-feedback.ts), started inside
 *    the click; the icon turns into a check for a moment and the outcome is announced once ("Message copied").
 *  - On the compact layout (`overflow="auto"`, read from `html[data-layout]`) or always with `overflow="menu"`,
 *    Regenerate and Edit move to the top of the More menu (the library Menu: arrow keys, Escape back to the
 *    trigger); `moreItems` follow them. Copy and feedback stay in the row.
 */
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { MenuItemSpec, MessageActionsProps } from '@cuckcode/ui/internal/types.ts';
import { useCopyFeedback } from '@cuckcode/ui/internal/lib/use-copy-feedback.ts';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { useLayoutClass } from '@cuckcode/ui/internal/lib/layout-class.ts';
import { Menu } from '@cuckcode/ui/internal/Menu/Menu.tsx';
import { FeedbackButtons } from '../FeedbackButtons/FeedbackButtons.tsx';
import styles from './MessageActions.module.css';

function useCopyAction(text: string | undefined): { readonly copied: boolean; readonly copy: () => void } {
  const { state, copy } = useCopyFeedback({
    copied: t('ui.messageActions.copied'),
    failed: t('ui.messageActions.copyFailed'),
  });
  return {
    copied: state === 'copied',
    copy: () => {
      if (text !== undefined) copy(text);
    },
  };
}

export function MessageActions({
  label = t('ui.messageActions.label'),
  copyText,
  onRegenerate,
  onEdit,
  feedback,
  moreItems = [],
  overflow = 'auto',
}: MessageActionsProps) {
  const layout = useLayoutClass();
  const { copied, copy } = useCopyAction(copyText);
  const collapsed = overflow === 'menu' || (overflow === 'auto' && layout === 'compact');

  const moved: MenuItemSpec[] = [];
  if (collapsed && onRegenerate !== undefined) {
    moved.push({
      id: 'regenerate',
      label: t('ui.messageActions.regenerate'),
      icon: 'regenerate',
      onSelect: onRegenerate,
    });
  }
  if (collapsed && onEdit !== undefined) {
    moved.push({ id: 'edit', label: t('ui.messageActions.edit'), icon: 'edit', onSelect: onEdit });
  }
  const menuItems: readonly MenuItemSpec[] =
    moved.length > 0 && moreItems.length > 0
      ? [...moved, { id: 'moved-separator', separator: true }, ...moreItems]
      : [...moved, ...moreItems];

  return (
    <div className={styles['message-actions']} role="group" aria-label={label} data-ui="message-actions">
      {copyText === undefined ? null : (
        <IconButton icon={copied ? 'check' : 'copy'} size="sm" label={t('ui.messageActions.copy')} onClick={copy} />
      )}
      {!collapsed && onRegenerate !== undefined ? (
        <IconButton icon="regenerate" size="sm" label={t('ui.messageActions.regenerate')} onClick={onRegenerate} />
      ) : null}
      {!collapsed && onEdit !== undefined ? (
        <IconButton icon="edit" size="sm" label={t('ui.messageActions.edit')} onClick={onEdit} />
      ) : null}
      {feedback === undefined ? null : <FeedbackButtons {...feedback} />}
      {menuItems.length > 0 ? (
        <Menu label={t('ui.messageActions.more')} icon="more" items={menuItems} align="end" />
      ) : null}
    </div>
  );
}
