/**
 * Disclosure — a Pressable toggle (aria-expanded/aria-controls) revealing a panel. The library's stand-in for
 * <details>/<summary>, which the element rules keep out of components: this way the toggle shares the
 * Pressable focus ring and states.
 */
import { useId, useState } from 'react';
import type { DisclosureProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './Disclosure.module.css';

export function Disclosure({
  showLabel,
  hideLabel,
  children,
  defaultOpen = false,
  lazy = false,
  open: controlled,
  onOpenChange,
  touch = false,
}: DisclosureProps) {
  const [own, setOwn] = useState(controlled ?? defaultOpen);
  const open = controlled ?? own;
  // Lazy: mounted on first open, then kept (closing only hides it again, like the eager panel).
  const [opened, setOpened] = useState(open);
  const panelId = useId();
  return (
    <div className={styles['disclosure']}>
      <Pressable
        appearance="bare"
        data-ui="disclosure"
        aria-expanded={open}
        aria-controls={panelId}
        className={cx(styles['toggle'], touch && styles['touch'])}
        onClick={() => {
          setOwn(!open);
          setOpened(true);
          onOpenChange?.(!open);
        }}
      >
        <span className={cx(styles['chevron'], open && styles['open'])}>
          <Icon name="disclosure" size="sm" />
        </span>
        {open ? hideLabel : showLabel}
      </Pressable>
      <div id={panelId} hidden={!open} className={styles['panel']}>
        {!lazy || opened || open ? children : null}
      </div>
    </div>
  );
}
