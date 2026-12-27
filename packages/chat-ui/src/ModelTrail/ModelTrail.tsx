/**
 * ModelTrail — one quiet line under an assistant reply naming the models it ran through ("GLM 5.3 · routed by GLM
 * Flash · reviewed by Qwen 27B utility · 4 calls · $0.03"), and the button that opens the reply's call details. A
 * phrase in the warning tone (the reply ran on another model than the one the person picked) takes the warning ink
 * and leads the line; its words say it too. The phrases are separate catalog texts drawn with the separator between
 * them; the accessible name joins them with commas and says what pressing does.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import type { CopyText } from '@cuckcode/ui';
import styles from './ModelTrail.module.css';

export interface ModelTrailPhrase {
  readonly key: string;
  readonly text: CopyText;
  readonly tone?: 'warning';
}

export interface ModelTrailProps {
  /** The facts, in order; an empty list draws nothing. */
  readonly phrases: readonly ModelTrailPhrase[];
  /** Opens the details (the reply's every call). */
  readonly onOpen: () => void;
  /** The details are open (the line is their toggle). */
  readonly open?: boolean;
}

export function ModelTrail({ phrases, onOpen, open = false }: ModelTrailProps) {
  const t = useCopy();
  if (phrases.length === 0) return null;
  const warned = phrases.some((phrase) => phrase.tone === 'warning');
  const name = `${phrases.map((phrase) => phrase.text).join(', ')}. ${t('ui.chat.modelTrail.open')}`;
  return (
    <Pressable
      appearance="ghost"
      className={styles['trail']}
      aria-label={name}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
      data-ui="model-trail"
    >
      <span className={styles['icon']} data-tone={warned ? 'warning' : undefined}>
        <Icon name={warned ? 'warning' : 'info'} />
      </span>
      <span className={styles['phrases']}>
        {phrases.map((phrase, index) => (
          <span key={phrase.key} className={styles['phrase']} data-tone={phrase.tone}>
            {index > 0 ? (
              <span className={styles['separator']} aria-hidden="true">
                {t('ui.chat.modelTrail.separator')}
              </span>
            ) : null}
            {phrase.text}
          </span>
        ))}
      </span>
    </Pressable>
  );
}
