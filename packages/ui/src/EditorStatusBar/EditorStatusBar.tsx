/**
 * EditorStatusBar — the line under a writing surface: counts, where saving stands, and controls at its end (the
 * props' JSDoc in ../types.ts says when to use it). DocumentEditor and RichTextEditor both draw it.
 *
 *  - Counts come from the deferred text, so typing never waits on counting.
 *  - The save status is the library's SaveStatus (not a live region: it changes with every pause in typing; going
 *    offline or failing is announced once, politely, when it happens).
 */
import { useDeferredValue, useMemo } from 'react';
import { t } from '../adapters/strings.ts';
import type { EditorStatusBarProps } from '../types.ts';
import { countText } from '../DocumentEditor/format.ts';
import { formatCount, pluralForm } from '../lib/count.ts';
import { SaveStatus } from '../SaveStatus/SaveStatus.tsx';
import styles from './EditorStatusBar.module.css';

export function EditorStatusBar({ text, saveState, onRetry, actions }: EditorStatusBarProps) {
  return (
    <div className={styles['status']} data-ui="editor-status-bar">
      {text === undefined ? <span /> : <Counts text={text} />}
      <div className={styles['end']}>
        {saveState === undefined ? null : <SaveStatus state={saveState} onRetry={onRetry} />}
        {actions}
      </div>
    </div>
  );
}

/** "120 words · 640 characters", counted from the deferred text. */
function Counts({ text }: { readonly text: string }) {
  const deferred = useDeferredValue(text);
  const { words, characters } = useMemo(() => countText(deferred), [deferred]);
  return (
    <p className={styles['counts']}>
      <span>
        {pluralForm(words) === 'one'
          ? t('ui.documentEditor.words.one', { count: formatCount(words) })
          : t('ui.documentEditor.words.other', { count: formatCount(words) })}
      </span>
      <span aria-hidden="true">{t('ui.documentEditor.countSeparator')}</span>
      <span>
        {pluralForm(characters) === 'one'
          ? t('ui.documentEditor.characters.one', { count: formatCount(characters) })
          : t('ui.documentEditor.characters.other', { count: formatCount(characters) })}
      </span>
    </p>
  );
}
