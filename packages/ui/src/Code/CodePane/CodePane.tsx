/**
 * CodePane — a code surface's frame: a title bar (icon, title, a MetaLine of facts, the pane's controls) over its
 * body. The pane is a region named by its title. With `height="fill"` it takes the parent's block size and its body
 * fills the rest (a CodeEditor, a DiffView or a Terminal with their own `fill` height).
 */
import { useId } from 'react';
import type { CodePaneProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import styles from './CodePane.module.css';

export function CodePane({ title, mono = false, icon, meta, actions, children, height = 'fill' }: CodePaneProps) {
  const titleId = useId();
  return (
    <section
      className={cx(styles['code-pane'], height === 'fill' && styles['fill'])}
      aria-labelledby={titleId}
      data-ui="code-pane"
    >
      <div className={styles['bar']}>
        {icon === undefined ? null : (
          <span className={styles['icon']}>
            <Icon name={icon} size="sm" />
          </span>
        )}
        <span id={titleId} className={cx(styles['title'], mono && styles['mono'])}>
          {title}
        </span>
        {meta === undefined || meta.length === 0 ? null : (
          <span className={styles['meta']}>
            <MetaLine items={meta} />
          </span>
        )}
        {actions === undefined ? null : <div className={styles['actions']}>{actions}</div>}
      </div>
      <div className={styles['body']}>{children}</div>
    </section>
  );
}
