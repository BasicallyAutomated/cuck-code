/**
 * Toolbar — Base UI Toolbar (APG toolbar): one tab stop, arrow keys rove across every button of every group (and
 * wrap), Home/End jump to the ends. Each button is an IconButton (Pressable) named by its label, with that label
 * as its tooltip; a toggle reports `aria-pressed`. Unavailable buttons stay focusable (`aria-disabled`), so the
 * roving focus never skips or drops. Groups are `role="group"` with their label, divided by separators.
 */
import { Toolbar as BaseToolbar } from '@base-ui/react/toolbar';
import { Fragment, type KeyboardEvent } from 'react';
import type { ToolbarProps } from '../types.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { Tooltip } from '../Tooltip/Tooltip.tsx';
import styles from './Toolbar.module.css';

/** Home/End (optional in the APG toolbar; Base UI's leaves them out): focus the first or last button. */
function jumpToEnd(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'Home' && event.key !== 'End') return;
  const buttons = event.currentTarget.querySelectorAll<HTMLElement>('[data-ui="icon-button"]');
  const target = event.key === 'Home' ? buttons[0] : buttons[buttons.length - 1];
  if (target === undefined) return;
  event.preventDefault();
  target.focus();
}

export function Toolbar({ label, groups, orientation = 'horizontal', overflow = 'wrap', onEscape, ref }: ToolbarProps) {
  return (
    <BaseToolbar.Root
      ref={ref}
      aria-label={label}
      orientation={orientation}
      data-ui="toolbar"
      data-overflow={overflow}
      className={styles['toolbar']}
      onKeyDown={jumpToEnd}
      // Escape in the capture phase: a button's tooltip, open while the button has focus, takes Escape for itself
      // (and stops it) before it could bubble here.
      {...(onEscape === undefined
        ? {}
        : {
            onKeyDownCapture: (event: KeyboardEvent<HTMLDivElement>) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              onEscape();
            },
          })}
    >
      {groups.map((group, index) => (
        <Fragment key={group.id}>
          {index > 0 ? <BaseToolbar.Separator className={styles['separator']} /> : null}
          <BaseToolbar.Group aria-label={group.label} className={styles['group']}>
            {group.items.map((item) => (
              <Tooltip key={item.id} content={item.label} side={orientation === 'vertical' ? 'end' : 'top'}>
                <BaseToolbar.Button
                  disabled={item.disabled === true}
                  onClick={item.onClick}
                  render={
                    <IconButton
                      icon={item.icon}
                      label={item.label}
                      tooltip={false}
                      {...(item.pressed === undefined ? {} : { pressed: item.pressed })}
                      {...(item.shortcut === undefined ? {} : { 'aria-keyshortcuts': item.shortcut })}
                    />
                  }
                />
              </Tooltip>
            ))}
          </BaseToolbar.Group>
        </Fragment>
      ))}
    </BaseToolbar.Root>
  );
}
