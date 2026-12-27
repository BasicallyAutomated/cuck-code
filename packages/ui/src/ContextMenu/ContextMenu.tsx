/**
 * ContextMenu — actions for the area it wraps (Base UI ContextMenu), opened three ways:
 *  - a right click (at the pointer) or a long press on touch (Base UI);
 *  - Shift+F10 or the Menu key while focus is inside the area: the menu opens at the focused element's
 *    inline-start bottom corner. Browsers fire a native `contextmenu` for those keys only on some platforms
 *    (never on macOS), so the keydown is handled here on every platform and the native event it would cause
 *    is swallowed;
 *  - assistive technology's "show menu" command, which dispatches `contextmenu` on the focused element.
 * Items are Menu's (MenuItems: same model, look and keyboard). Focus returns to the element that had it when
 * the menu opened. A menu with no item to act on (no items, or separators only) never shows: the right click is
 * still taken (the area's own menu replaces the browser's), but no empty popup opens. Callers that compute their
 * items from the right-clicked target (a tree row) do so in the same event, so the open sees the new items. The
 * wrapper is `display: contents`: it adds no box to the layout. It is the `context-menu` Popout preset (../Popout/presets.ts); `<Popout preset="context-menu" trigger={…} items={…}>` renders it too.
 */
import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ContextMenuProps, MenuItemSpec } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from '../Menu/Menu.module.css';
import { isMenuAction } from '../Menu/menu-action.ts';
import { MenuItems } from '../Menu/MenuItems.tsx';
import { POPOUT_PRESETS } from '../Popout/presets.ts';
import motion from '../primitives/popup-motion.module.css';
import own from './ContextMenu.module.css';

/** How long a native `contextmenu` caused by the handled key is swallowed (it follows keydown or keyup). */
const NATIVE_FOLLOW_UP_MS = 600;

const isMenuKey = (event: KeyboardEvent): boolean =>
  event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');

/** Whether the menu has something to act on: an empty menu, or one of separators and headings only, would be a strip. */
function hasMenuActions(items: readonly MenuItemSpec[]): boolean {
  return items.some(isMenuAction);
}

/** Swallows the next `contextmenu` the browser raises for a key we already handled (Windows: on keyup). */
function swallowNativeFollowUp(doc: Document): void {
  const swallow = (event: Event): void => {
    if (event.isTrusted) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  doc.addEventListener('contextmenu', swallow, { capture: true, once: true });
  doc.defaultView?.setTimeout(() => {
    doc.removeEventListener('contextmenu', swallow, { capture: true });
  }, NATIVE_FOLLOW_UP_MS);
}

export function ContextMenu({ label, items, children, disabled = false }: ContextMenuProps) {
  // The element focused when the menu opened: focus goes back there when it closes.
  const returnFocus = useRef<HTMLElement | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  // Opened by a key: the first available item takes focus (APG menu), as when a Menu button opens by key.
  const fromKeyboard = useRef(false);
  const [open, setOpen] = useState(false);
  const actionable = hasMenuActions(items);

  // Asked to open where there is nothing to act on: forget the request, so later items never pop it open unasked.
  if (open && !actionable) setOpen(false);

  useEffect(() => {
    if (!open || !actionable || !fromKeyboard.current) return undefined;
    fromKeyboard.current = false;
    // After Base UI has moved focus into the popup on this open.
    const frame = requestAnimationFrame(() => {
      popupRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [open, actionable]);

  const openFromKeyboard = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (disabled || !isMenuKey(event) || !(event.target instanceof HTMLElement)) return;
    event.preventDefault();
    const target = event.target;
    const box = target.getBoundingClientRect();
    const rtl = getComputedStyle(target).direction === 'rtl';
    swallowNativeFollowUp(target.ownerDocument);
    fromKeyboard.current = true;
    target.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: rtl ? box.right : box.left,
        clientY: box.bottom,
      }),
    );
  };

  return (
    <BaseContextMenu.Root
      disabled={disabled}
      open={open && actionable}
      onOpenChange={(next, details) => {
        // A pointer's right-click (trusted) is never the key's open, even after a key open that had no items.
        if (next && details.event.isTrusted) fromKeyboard.current = false;
        setOpen(next);
        if (next) {
          const active = document.activeElement;
          returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
        }
      }}
    >
      <BaseContextMenu.Trigger className={own['area']} data-ui="context-menu-area" onKeyDown={openFromKeyboard}>
        {children}
      </BaseContextMenu.Trigger>
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className={styles['positioner']}>
          <BaseContextMenu.Popup
            ref={popupRef}
            aria-label={label}
            data-ui={POPOUT_PRESETS['context-menu'].ui}
            className={cx(styles['popup'], motion['scale'], motion['exit'])}
            finalFocus={() => returnFocus.current ?? true}
          >
            <MenuItems items={items} />
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}
