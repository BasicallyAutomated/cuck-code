/**
 * EditorTabs — the open files over the editor, as APG tabs with MANUAL activation, on Pressable rather than Base UI
 * Tabs: Base UI activates the tab it focuses or nothing, and has no notion of closing one, while editor tabs need
 * "move without opening" (opening a file is a load) plus Delete-to-close with focus kept on a neighbour.
 *
 * Keyboard (one tab stop, roving): Left/Right move focus (mirrored in right-to-left text, wrapping at the ends),
 * Home/End the first/last tab, Enter or Space open the focused tab, Delete closes it and focus moves to the tab
 * that takes its place (else the one before). Pointer: a click opens; the close mark at a tab's end (pointer-only,
 * hidden from assistive technology, whose users read "Press Delete to close" as the tab's description) or a middle
 * click closes.
 *
 * Each tab shows the file icon, the name (with its `description`, the path, when two tabs share a name), its git
 * state, and a dot for unsaved changes (", unsaved changes" in its name) that turns into the close mark on hover
 * and focus. The strip scrolls sideways (never wraps) and keeps the active and the focused tab in view; once the
 * tabs overflow it, an "Open editors" menu at the end lists every tab. `children` is the tab panel.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { t } from '../../adapters/strings.ts';
import type { EditorTab, EditorTabsProps, MenuItemSpec } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { Menu } from '../../Menu/Menu.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import hidden from '../../primitives/visually-hidden.module.css';
import { GitStatusBadge } from '../GitStatusBadge/GitStatusBadge.tsx';
import styles from './EditorTabs.module.css';

/** The main mouse button's sibling: the wheel (middle) button closes a tab. */
const MIDDLE_BUTTON = 1;

/**
 * Brings a tab into view inside the strip, scrolling the strip alone (sideways). Never `scrollIntoView`: that scrolls
 * every scrolling ancestor too, so an editor further down a page would pull the page to itself when it mounts.
 * (A scrollLeft change moves the content the same way in both directions of text, so the deltas hold in RTL.)
 */
function reveal(strip: HTMLElement | null, element: HTMLElement | undefined): void {
  if (strip === null || element === undefined) return;
  const frame = strip.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  if (box.left < frame.left) strip.scrollLeft -= frame.left - box.left;
  else if (box.right > frame.right) strip.scrollLeft += box.right - frame.right;
}

function menuItems(tabs: readonly EditorTab[], onSelect: (id: string) => void): MenuItemSpec[] {
  return tabs.map((tab) => ({
    id: tab.id,
    label:
      tab.dirty === true
        ? t('ui.code.chrome.tabs.menuItemUnsaved', { title: tab.title })
        : t('ui.code.chrome.tabs.menuItem', { title: tab.title }),
    icon: tab.icon ?? 'file',
    onSelect: () => {
      onSelect(tab.id);
    },
  }));
}

export function EditorTabs({ label, tabs, activeId, onSelect, onClose, children }: EditorTabsProps) {
  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const hintId = `${baseId}-hint`;
  const strip = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  /** After a close: the tab to focus once it has rendered in its new place. */
  const pendingFocus = useRef<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [overflowing, setOverflowing] = useState(false);

  const has = (id: string | null): id is string => id !== null && tabs.some((tab) => tab.id === id);
  const stopId = has(focusedId) ? focusedId : has(activeId) ? activeId : (tabs[0]?.id ?? null);
  const domId = (index: number): string => `${baseId}-tab-${String(index)}`;
  const activeIndex = tabs.findIndex((tab) => tab.id === activeId);

  // Two tabs with one name show where each file is.
  const nameCounts = new Map<string, number>();
  for (const tab of tabs) nameCounts.set(tab.title, (nameCounts.get(tab.title) ?? 0) + 1);

  // The active tab stays in view (opened from the tree, the menu or the palette).
  useEffect(() => {
    if (activeId !== null) reveal(strip.current, buttons.current.get(activeId));
  }, [activeId]);

  // Focus follows a closed tab to its neighbour as soon as the new strip is in the DOM.
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const button = buttons.current.get(target);
    if (button !== undefined) {
      setFocusedId(target);
      button.focus();
    }
  }, [tabs]);

  // The overflow menu appears only while the tabs do not fit the strip.
  useLayoutEffect(() => {
    const element = strip.current;
    if (element === null) return undefined;
    const measure = (): void => {
      setOverflowing(element.scrollWidth > element.clientWidth + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [tabs]);

  const focusTab = (tab: EditorTab | undefined): void => {
    if (tab === undefined) return;
    const button = buttons.current.get(tab.id);
    setFocusedId(tab.id);
    button?.focus();
    reveal(strip.current, button);
  };

  const close = (index: number): void => {
    const tab = tabs[index];
    if (tab === undefined || onClose === undefined) return;
    const neighbour = tabs[index + 1] ?? tabs[index - 1];
    if (neighbour !== undefined && strip.current?.contains(document.activeElement) === true) {
      pendingFocus.current = neighbour.id;
    }
    onClose(tab.id);
  };

  const onKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const next = rtl ? 'ArrowLeft' : 'ArrowRight';
    const previous = rtl ? 'ArrowRight' : 'ArrowLeft';
    const count = tabs.length;
    switch (event.key) {
      case next:
        focusTab(tabs[(index + 1) % count]);
        break;
      case previous:
        focusTab(tabs[(index - 1 + count) % count]);
        break;
      case 'Home':
        focusTab(tabs[0]);
        break;
      case 'End':
        focusTab(tabs[count - 1]);
        break;
      case 'Delete':
        if (onClose === undefined) return;
        close(index);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const onClick = (index: number, event: MouseEvent<HTMLButtonElement>): void => {
    const tab = tabs[index];
    if (tab === undefined) return;
    setFocusedId(tab.id);
    if (event.target instanceof Element && event.target.closest('[data-close]') !== null) close(index);
    else onSelect(tab.id);
  };

  return (
    <div className={styles['editor-tabs']} data-ui="editor-tabs">
      <div className={styles['bar']}>
        <div ref={strip} role="tablist" aria-label={label} className={styles['strip']}>
          {tabs.map((tab, index) => {
            const selected = tab.id === activeId;
            const showPath = tab.description !== undefined && (nameCounts.get(tab.title) ?? 0) > 1;
            return (
              <Pressable
                key={tab.id}
                ref={(element: HTMLButtonElement | null) => {
                  if (element === null) buttons.current.delete(tab.id);
                  else buttons.current.set(tab.id, element);
                }}
                appearance="tab"
                inset
                data-ui="editor-tab"
                role="tab"
                id={domId(index)}
                aria-selected={selected}
                aria-controls={selected ? panelId : undefined}
                aria-describedby={onClose === undefined ? undefined : hintId}
                title={tab.description}
                tabIndex={tab.id === stopId ? 0 : -1}
                data-dirty={tab.dirty === true ? '' : undefined}
                className={styles['tab']}
                onFocus={() => {
                  setFocusedId(tab.id);
                }}
                onKeyDown={(event) => {
                  onKeyDown(index, event);
                }}
                onClick={(event) => {
                  onClick(index, event);
                }}
                onMouseDown={(event) => {
                  // No autoscroll cursor on a middle press: the release closes the tab.
                  if (event.button === MIDDLE_BUTTON) event.preventDefault();
                }}
                onAuxClick={(event) => {
                  if (event.button === MIDDLE_BUTTON) close(index);
                }}
              >
                <span className={styles['icon']}>
                  <Icon name={tab.icon ?? 'file'} size="sm" />
                </span>
                <span className={styles['title']}>{tab.title}</span>
                {showPath ? <span className={styles['description']}>{tab.description}</span> : null}
                {tab.git === undefined || tab.git === null ? null : <GitStatusBadge state={tab.git} />}
                {tab.dirty === true ? (
                  <span className={hidden['visually-hidden']}>{t('ui.code.chrome.tabs.unsaved')}</span>
                ) : null}
                <span className={styles['end']} aria-hidden="true" data-close={onClose === undefined ? undefined : ''}>
                  {tab.dirty === true ? <span className={styles['dot']} /> : null}
                  {onClose === undefined ? null : (
                    <span className={styles['close']}>
                      <Icon name="close" size="sm" />
                    </span>
                  )}
                </span>
              </Pressable>
            );
          })}
        </div>
        {overflowing ? (
          <span className={styles['overflow']}>
            <Menu
              label={t('ui.code.chrome.tabs.openEditors')}
              icon="chevronDown"
              items={menuItems(tabs, onSelect)}
              align="end"
            />
          </span>
        ) : null}
        {onClose === undefined ? null : (
          <span id={hintId} hidden>
            {t('ui.code.chrome.tabs.closeHint')}
          </span>
        )}
      </div>
      {activeIndex < 0 ? (
        <div className={styles['panel']}>{children}</div>
      ) : (
        <div role="tabpanel" id={panelId} aria-labelledby={domId(activeIndex)} className={cx(styles['panel'])}>
          {children}
        </div>
      )}
    </div>
  );
}
