/**
 * CallControls — a call's controls (props and when to use it: ../../types.ts): an APG toolbar on Base UI Toolbar
 * (one tab stop, arrows rove, Home/End jump), one round Pressable per CallControlSpec in the list's order, named by
 * its label (also its tooltip), `aria-pressed` for toggles, the danger palette for `tone: 'danger'`. Unavailable
 * controls stay focusable (`aria-disabled`).
 */
import { Toolbar as BaseToolbar } from '@base-ui/react/toolbar';
import type { KeyboardEvent } from 'react';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import { Tooltip } from '../../Tooltip/Tooltip.tsx';
import type { CallControlsProps } from '../../types.ts';
import styles from './CallControls.module.css';

function jumpToEnd(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'Home' && event.key !== 'End') return;
  const buttons = event.currentTarget.querySelectorAll<HTMLElement>('[data-ui="call-control"]');
  const target = event.key === 'Home' ? buttons[0] : buttons[buttons.length - 1];
  if (target === undefined) return;
  event.preventDefault();
  target.focus();
}

export function CallControls({ label, controls, size = 'md' }: CallControlsProps) {
  return (
    <BaseToolbar.Root
      aria-label={label}
      data-ui="call-controls"
      className={cx(styles['controls'], styles[size])}
      onKeyDown={jumpToEnd}
    >
      {controls.map((control) => (
        <Tooltip key={control.id} content={control.label} side="top">
          <BaseToolbar.Button
            disabled={control.disabled === true}
            focusableWhenDisabled
            onClick={control.onPress}
            render={
              <Pressable
                appearance={control.tone === 'danger' ? 'danger' : control.pressed === true ? 'primary' : 'secondary'}
                className={cx(styles['control'], control.tone === 'danger' && styles['leave'])}
                data-ui="call-control"
                aria-label={control.label}
                {...(control.pressed === undefined ? {} : { 'aria-pressed': control.pressed })}
              >
                <Icon name={control.icon} size={size === 'sm' ? 'sm' : 'md'} />
              </Pressable>
            }
          />
        </Tooltip>
      ))}
    </BaseToolbar.Root>
  );
}
