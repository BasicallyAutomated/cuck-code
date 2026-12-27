/**
 * Menu — a button that opens a list of actions (Base UI Menu: arrow keys, typeahead, Home/End, Escape
 * returns focus to the trigger). It is the `menu` Popout preset (../Popout/presets.ts): placement and the rest come
 * from there. The trigger is an IconButton (with `icon`) or a Button; the items (MenuItems, shared with
 * ContextMenu) render through Pressable with the shared `item` palette and an inset focus ring.
 *
 * MenuButton is the engine (internal): any trigger element, any menu preset; `<Popout preset="menu">` uses it too.
 * An item that takes the menu away with its trigger (a chat row it removes: a reply regenerated from a phone's More)
 * leaves focus on the nearest place still there that takes it (the row's list), never on <body>.
 */
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { useLayoutEffect, useRef, type ReactElement } from 'react';
import type { MenuItemSpec, MenuProps } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import { positionerProps } from '../Overlay/placement.ts';
import { POPOUT_PRESETS, type PopoutConfig } from '../Popout/presets.ts';
import motion from '../primitives/popup-motion.module.css';
import { MenuItems } from './MenuItems.tsx';
import styles from './Menu.module.css';

export interface MenuButtonProps {
  readonly config: PopoutConfig;
  readonly trigger: ReactElement;
  readonly items: readonly MenuItemSpec[];
  readonly defaultOpen?: boolean | undefined;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}

/**
 * The menu unmounts (its trigger's part of the page went away) while focus is in its popup: once the page has let go of
 * it, focus goes to the nearest ancestor the trigger had that is still there and takes focus (a `tabindex`: a list
 * that parks focus, a dialog), not to <body>. Focus that moved anywhere meanwhile stays where it is.
 */
function keepFocusAfter(popup: HTMLElement | null, trigger: HTMLElement | null): void {
  if (popup === null || trigger === null || !popup.contains(document.activeElement)) return;
  const ancestors: HTMLElement[] = [];
  for (let element = trigger.parentElement; element !== null; element = element.parentElement) ancestors.push(element);
  queueMicrotask(() => {
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    ancestors
      .find((element) => element.isConnected && element.hasAttribute('tabindex'))
      ?.focus({ preventScroll: true });
  });
}

export function MenuButton({ config, trigger, items, defaultOpen = false, open, onOpenChange }: MenuButtonProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  // A layout cleanup runs before React removes the nodes: the popup still holds focus then.
  useLayoutEffect(
    () => () => {
      keepFocusAfter(popupRef.current, triggerRef.current);
    },
    [],
  );
  return (
    <BaseMenu.Root
      defaultOpen={defaultOpen}
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined
        ? {}
        : {
            onOpenChange: (next: boolean) => {
              onOpenChange(next);
            },
          })}
    >
      <BaseMenu.Trigger ref={triggerRef} render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner {...positionerProps(config.placement)} className={styles['positioner']}>
          <BaseMenu.Popup
            ref={popupRef}
            className={cx(styles['popup'], motion['scale'], motion['exit'])}
            data-ui={config.ui}
          >
            <MenuItems items={items} />
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function Menu({ label, icon, items, align = 'start', variant = 'ghost', defaultOpen = false }: MenuProps) {
  const trigger =
    icon !== undefined ? (
      <IconButton icon={icon} label={label} variant={variant} />
    ) : (
      <Button variant={variant} icon="chevronDown" iconPosition="end">
        {label}
      </Button>
    );
  const preset = POPOUT_PRESETS.menu;
  return (
    <MenuButton
      config={align === preset.placement.align ? preset : { ...preset, placement: { ...preset.placement, align } }}
      trigger={trigger}
      items={items}
      defaultOpen={defaultOpen}
    />
  );
}
