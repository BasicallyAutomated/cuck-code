/**
 * TypingIndicator — who is writing now: the compact swell (the same rolling motion as a streaming reply, breathing
 * in opacity under reduced motion) and the words. Props and when to use it: ../../types.ts.
 *
 * Not a live region: typing starts and stops too often to announce; the words are read when the reader reaches
 * them. Renders nothing when nobody is typing, so it takes no space then.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { TypingIndicatorProps } from '@cuckcode/ui/internal/types.ts';
import { SwellIndicator } from '@cuckcode/ui/internal/SwellIndicator/SwellIndicator.tsx';
import { formatCount } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from './TypingIndicator.module.css';

export function TypingIndicator({ people }: TypingIndicatorProps) {
  const t = useCopy();
  const [first] = people;
  if (first === undefined) return null;
  const words =
    people.length === 1
      ? t('ui.chat.typing.one', { name: first })
      : t('ui.chat.typing.other', { count: formatCount(people.length) });
  return (
    <div className={styles['typing']} data-ui="typing-indicator">
      <SwellIndicator compact />
      <span>{words}</span>
    </div>
  );
}
