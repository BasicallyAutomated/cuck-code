/**
 * MoreMenu — ActionBar's overflow. The Menu (Base UI's menu with its list navigation, about 13.5 kB gzip) is a chunk
 * of its own, loaded when a bar with an overflow mounts, so a page whose bars have none (the project list, Images)
 * never downloads it. Until it is there a trigger that looks the same stands in, and it stays while it has focus, so
 * a press or a keyboard user is never cut off by the swap: a press (click, Enter, Space) swaps it for the menu, open;
 * otherwise the swap waits for focus to leave.
 */
import { useEffect, useRef, useState } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import type { MenuItemSpec } from '../types.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import styles from './ActionBar.module.css';

const loadMenu = () => import('../Menu/Menu.tsx');
type MenuComponent = Awaited<ReturnType<typeof loadMenu>>['Menu'];
/** The Menu once loaded: every later bar renders it at once. */
let loaded: MenuComponent | undefined;

interface MoreMenuProps {
  readonly label: CopyText;
  readonly items: readonly MenuItemSpec[];
}

/** The loaded menu, opened when the stand-in was pressed (and given focus if the swap left none anywhere). */
function LoadedMoreMenu({ label, items, open }: MoreMenuProps & { readonly open: boolean }) {
  const wrapper = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (open && document.activeElement === document.body) wrapper.current?.querySelector('button')?.focus();
  }, [open]);
  const Menu = loaded;
  if (Menu === undefined) return null;
  return (
    <span ref={wrapper} className={styles['more']}>
      <Menu label={label} icon="more" items={items} align="end" defaultOpen={open} />
    </span>
  );
}

export function MoreMenu({ label, items }: MoreMenuProps) {
  const [ready, setReady] = useState(() => loaded !== undefined);
  const [pressed, setPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (ready) return undefined;
    let live = true;
    loadMenu().then(
      (module) => {
        loaded = module.Menu;
        if (live) setReady(true);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [ready]);
  if (ready && (pressed || !focused)) return <LoadedMoreMenu label={label} items={items} open={pressed} />;
  return (
    <IconButton
      icon="more"
      label={label}
      variant="ghost"
      aria-haspopup="menu"
      onClick={() => {
        setPressed(true);
      }}
      onFocus={() => {
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
      }}
    />
  );
}
