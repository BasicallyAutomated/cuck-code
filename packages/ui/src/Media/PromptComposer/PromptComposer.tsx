/**
 * PromptComposer — write a generation prompt (props and when to use it: ../../types.ts): a raised panel with a
 * TextArea (its label visible), the `options` slot and the primary submit Button at the end (`loading` while
 * `pending`, so focus stays). Mod+Enter in the field submits too (`aria-keyshortcuts`).
 */
import { useId } from 'react';
import { Button } from '../../Button/Button.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import type { PromptComposerProps } from '../../types.ts';
import styles from './PromptComposer.module.css';

export function PromptComposer({
  label,
  value,
  onChange,
  placeholder,
  submitLabel,
  submitIcon = 'generate',
  onSubmit,
  pending = false,
  options,
  error,
  id,
}: PromptComposerProps) {
  const fallbackId = useId();
  return (
    <div className={styles['composer']} data-ui="prompt-composer">
      <TextArea
        id={id ?? fallbackId}
        label={label}
        value={value}
        onChange={onChange}
        rows={3}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        {...(placeholder === undefined ? {} : { placeholder })}
        {...(error === undefined ? {} : { error })}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || pending) return;
          event.preventDefault();
          onSubmit();
        }}
      />
      <div className={styles['footer']}>
        {options === undefined ? null : <div className={styles['options']}>{options}</div>}
        <Button variant="primary" icon={submitIcon} loading={pending} onClick={onSubmit}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}
