/** CommentThread — comments oldest first, then the composer (CommentThreadProps). */
import { t } from '../../adapters/strings.ts';
import type { CommentThreadProps } from '../../types.ts';
import { CommentItem } from '../CommentItem/CommentItem.tsx';
import styles from './CommentThread.module.css';

export function CommentThread({ label, comments, composer, emptyLabel }: CommentThreadProps) {
  return (
    <div className={styles['comment-thread']} data-ui="comment-thread">
      {comments.length === 0 ? (
        <p className={styles['empty']}>{emptyLabel ?? t('ui.work.comments.empty')}</p>
      ) : (
        <ol className={styles['list']} aria-label={label}>
          {comments.map(({ id, body, ...item }) => (
            <li key={id}>
              <CommentItem {...item}>{body}</CommentItem>
            </li>
          ))}
        </ol>
      )}
      {composer}
    </div>
  );
}
