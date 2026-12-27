/**
 * SaveStatus — the save line: an icon or spinner and the state in words (the DocumentEditor's save copy), Retry after
 * a failure. Announces going offline and failing once, politely, when the state becomes one of them.
 */
import { useEffect, useRef } from 'react';
import { t } from '../adapters/strings.ts';
import type { DocumentSaveState, IconName, SaveStatusProps } from '../types.ts';
import { useAnnounce } from '../Announcer/useAnnounce.ts';
import { Button } from '../Button/Button.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { Spinner } from '../Spinner/Spinner.tsx';
import styles from './SaveStatus.module.css';

const SAVE_ICON: Readonly<Partial<Record<DocumentSaveState, IconName>>> = {
  saved: 'check',
  offline: 'offline',
  error: 'warning',
};

export function SaveStatus({ state, onRetry }: SaveStatusProps) {
  const announce = useAnnounce();
  const previous = useRef(state);
  useEffect(() => {
    if (previous.current === state) return;
    previous.current = state;
    if (state === 'offline') announce(t('ui.documentEditor.save.offline'));
    if (state === 'error') announce(t('ui.documentEditor.save.failed'));
  }, [state, announce]);

  if (state === 'idle') return null;
  const icon = SAVE_ICON[state];
  const text =
    state === 'unsaved'
      ? t('ui.documentEditor.save.unsaved')
      : state === 'saving'
        ? t('ui.documentEditor.save.saving')
        : state === 'saved'
          ? t('ui.documentEditor.save.saved')
          : state === 'offline'
            ? t('ui.documentEditor.save.offline')
            : t('ui.documentEditor.save.failed');
  return (
    <p
      className={cx(styles['save'], state === 'error' && styles['error'])}
      data-save-state={state}
      data-ui="save-status"
    >
      {state === 'saving' ? <Spinner size="sm" /> : null}
      {icon === undefined ? null : <Icon name={icon} size="sm" />}
      <span>{text}</span>
      {state === 'error' && onRetry !== undefined ? (
        <>
          <span aria-hidden="true">{t('ui.documentEditor.save.separator')}</span>
          <Button variant="ghost" size="sm" onClick={onRetry}>
            {t('ui.documentEditor.save.retry')}
          </Button>
        </>
      ) : null}
    </p>
  );
}
