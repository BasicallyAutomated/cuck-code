/**
 * What CodeEditor and DiffView show until their engine's chunk has loaded: the text itself in the code face (its
 * first lines, at the editor's metrics, so nothing jumps when the engine takes over), the loading state for
 * assistive technology, and — when the chunk failed to load — the reason with "Try again".
 */
import { t } from '../../adapters/strings.ts';
import { Button } from '../../Button/Button.tsx';
import type { LazyModuleState } from '../../lib/lazy-module.ts';
import { Text } from '../../Text/Text.tsx';
import { VisuallyHidden } from '../../VisuallyHidden/VisuallyHidden.tsx';
import styles from './CodeEditor.module.css';

/** Lines drawn while loading: enough to fill a tall pane, never a whole large file. */
const PREVIEW_LINES = 120;

function preview(text: string): string {
  let end = -1;
  for (let line = 0; line < PREVIEW_LINES; line += 1) {
    end = text.indexOf('\n', end + 1);
    if (end < 0) return text;
  }
  return text.slice(0, end);
}

export function EngineFallback({ state, text }: { readonly state: LazyModuleState<unknown>; readonly text: string }) {
  if (state.status === 'ready') return null;
  if (state.status === 'error') {
    return (
      <div className={styles['failed']} role="alert">
        <Text size="sm" tone="danger">
          {t('ui.code.editor.loadFailed')}
        </Text>
        <Button size="sm" variant="secondary" icon="regenerate" onClick={state.retry}>
          {t('ui.code.editor.retry')}
        </Button>
      </div>
    );
  }
  return (
    <div className={styles['fallback']}>
      <VisuallyHidden>{t('ui.code.editor.loading')}</VisuallyHidden>
      <pre className={styles['preview']} aria-hidden="true">
        {preview(text)}
      </pre>
    </div>
  );
}
