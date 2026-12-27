/**
 * StatusBarEntry — one item of a StatusBar. With `onSelect` it is a quiet button named by its visible text (so a
 * voice user can say what they see) with the fuller `description` read after it; otherwise it is text, and the
 * `description` (when given) is what assistive technology reads instead of the terse visible text.
 */
import { useId } from 'react';
import type { StatusBarEntryProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import hidden from '../../primitives/visually-hidden.module.css';
import styles from './StatusBar.module.css';

export function StatusBarEntry({ item, children }: StatusBarEntryProps) {
  const descriptionId = useId();
  const { label, icon, description, onSelect, tone } = item;
  const visible = children ?? (
    <>
      {icon === undefined ? null : (
        <span className={styles['icon']}>
          <Icon name={icon} size="sm" />
        </span>
      )}
      <span className={styles['text']}>{label}</span>
    </>
  );
  const toneClass = tone === undefined ? undefined : styles[tone];
  if (onSelect !== undefined) {
    return (
      <Pressable
        appearance="ghost"
        inset
        data-ui="status-bar-entry"
        className={cx(styles['entry'], styles['button'], toneClass)}
        aria-describedby={description === undefined ? undefined : descriptionId}
        onClick={onSelect}
      >
        {visible}
        {description === undefined ? null : (
          <span id={descriptionId} hidden>
            {description}
          </span>
        )}
      </Pressable>
    );
  }
  return (
    <span className={cx(styles['entry'], toneClass)} data-ui="status-bar-entry">
      {description === undefined ? (
        visible
      ) : (
        <>
          <span className={styles['visible']} aria-hidden="true">
            {visible}
          </span>
          <span className={hidden['visually-hidden']}>{description}</span>
        </>
      )}
    </span>
  );
}
