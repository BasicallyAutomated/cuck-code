/**
 * ReplyPreview — above the composer while the user writes a reply (props and when to use it: ../../types.ts):
 * "Replying to Robin", one line of the quoted message, and Cancel reply. A plain block, not a live region: the
 * action that starts a reply moves focus to the composer, and the composer's description can point here.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { ReplyPreviewProps } from '@cuckcode/ui/internal/types.ts';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import styles from '../quote.module.css';

export function ReplyPreview({ author, excerpt, onCancel }: ReplyPreviewProps) {
  const t = useCopy();
  return (
    <div className={styles['preview']} data-ui="reply-preview">
      <span className={styles['quote']}>
        <span className={styles['author']}>{t('ui.chat.reply.replyingTo', { name: author })}</span>
        <span className={styles['excerpt']}>{excerpt}</span>
      </span>
      <IconButton icon="close" size="sm" label={t('ui.chat.reply.cancel')} onClick={onCancel} />
    </div>
  );
}
