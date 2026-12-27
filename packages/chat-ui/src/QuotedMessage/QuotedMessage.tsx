/**
 * QuotedMessage — the message a reply quotes, inside the reply (props and when to use it: ../../types.ts): the
 * author and up to two lines, on a quiet bar. With `onJump` it is a button whose name is the quote itself and whose
 * description says where it goes ("Go to the original message").
 */
import { useId } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { QuotedMessageProps } from '@cuckcode/ui/internal/types.ts';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import hidden from '@cuckcode/ui/internal/primitives/visually-hidden.module.css';
import styles from '../quote.module.css';

export function QuotedMessage({ author, excerpt, onJump }: QuotedMessageProps) {
  const t = useCopy();
  const hintId = useId();
  const content = (
    <>
      <span className={styles['author']}>{author}</span>
      <span className={cx(styles['excerpt'], styles['two-lines'])}>{excerpt}</span>
    </>
  );
  if (onJump === undefined) {
    return (
      <span className={cx(styles['quote'], styles['standalone'])} data-ui="quoted-message">
        {content}
      </span>
    );
  }
  return (
    <>
      <Pressable
        appearance="bare"
        className={cx(styles['quote'], styles['standalone'], styles['jump'])}
        aria-describedby={hintId}
        onClick={onJump}
      >
        {content}
      </Pressable>
      <span id={hintId} className={hidden['visually-hidden']}>
        {t('ui.chat.quote.jump')}
      </span>
    </>
  );
}
