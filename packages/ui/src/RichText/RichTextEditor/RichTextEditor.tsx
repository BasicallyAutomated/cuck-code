/**
 * RichTextEditor — the shared rich-text editor (the props' JSDoc in ../../types.ts says when to use it). This module
 * is only the door: the editor (Tiptap, ProseMirror and the editor's parts) is its own lazy chunk,
 * ./RichTextEditorView.tsx, loaded the first time an editor renders; until then a skeleton of the same shape holds
 * its place, busy and named, so nothing shifts when it arrives.
 */
import { lazy, Suspense } from 'react';
import { t } from '../../adapters/strings.ts';
import type { RichTextEditorProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { LAZY_PENDING } from '../../lib/lazy-pending.ts';
import { Skeleton } from '../../Skeleton/Skeleton.tsx';
import styles from './RichTextEditor.module.css';

const RichTextEditorView = lazy(() => import('./RichTextEditorView.tsx'));

export function RichTextEditor(props: RichTextEditorProps) {
  const composer = props.variant === 'composer';
  return (
    <Suspense
      fallback={
        <div
          className={cx(styles['editor'], composer && styles['editor-composer'])}
          data-ui="rich-text-editor"
          role="group"
          aria-label={props.label}
          aria-busy="true"
        >
          <div className={cx(styles['frame'], composer && styles['frame-composer'])}>
            <div className={styles['loading']} {...LAZY_PENDING} role="status" aria-label={t('ui.richText.loading')}>
              <Skeleton lines={composer ? 1 : 4} />
            </div>
          </div>
        </div>
      }
    >
      <RichTextEditorView {...props} />
    </Suspense>
  );
}
