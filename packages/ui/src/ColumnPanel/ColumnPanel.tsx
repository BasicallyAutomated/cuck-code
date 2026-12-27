/**
 * ColumnPanel — one column of a comparison: a `section` named by its title (`aria-busy` while busy) with a header
 * (title, status word, MetaLine, ActionBar) and a body that scrolls on its own when `maxHeight="viewport"` bounds it
 * (medium and expanded layouts; on compact the page scrolls): then it is a named, keyboard-scrollable ScrollArea.
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { ColumnPanelProps } from '../types.ts';
import { ActionBar } from '../ActionBar/ActionBar.tsx';
import { Heading } from '../Heading/Heading.tsx';
import { MetaLine } from '../MetaLine/MetaLine.tsx';
import { ScrollArea } from '../ScrollArea/ScrollArea.tsx';
import { StatusIndicator } from '../StatusIndicator/StatusIndicator.tsx';
import { cx } from '../lib/cx.ts';
import styles from './ColumnPanel.module.css';

export function ColumnPanel({
  title,
  status,
  meta,
  actions,
  actionsLabel,
  busy = false,
  children,
  maxHeight = 'none',
}: ColumnPanelProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      aria-busy={busy}
      className={cx(styles['column-panel'], maxHeight === 'viewport' && styles['bounded'])}
      data-ui="column-panel"
    >
      <header className={styles['header']}>
        <div className={styles['title-row']}>
          <Heading level={3} size="sm" id={titleId}>
            {title}
          </Heading>
          {status === undefined ? null : <StatusIndicator tone={status.tone}>{status.label}</StatusIndicator>}
        </div>
        {meta === undefined ? null : <MetaLine items={meta} />}
        {actions === undefined || actions.length === 0 || actionsLabel === undefined ? null : (
          <ActionBar label={actionsLabel} actions={actions} />
        )}
      </header>
      {maxHeight === 'viewport' ? (
        <div className={styles['body']}>
          <ScrollArea focusable label={t('ui.columnPanel.body', { title })}>
            <div className={styles['content']}>{children}</div>
          </ScrollArea>
        </div>
      ) : (
        <div className={styles['content']}>{children}</div>
      )}
    </section>
  );
}
