/**
 * MenuItems — the items of a Menu or a ContextMenu, from `MenuItemSpec`s (internal to packages/ui/src). Base UI's
 * ContextMenu reuses Menu's own parts, so both popups render the same items: each through Pressable with the
 * shared `item` palette and an inset focus ring, an icon column, the label and an optional shortcut. An item with
 * `checked` is a setting (Base UI's CheckboxItem: `menuitemcheckbox`, `aria-checked`), with a tick at its end while on.
 * A separator with a `heading` starts a group instead of drawing a line (Base UI's Group and GroupLabel: `role="group"`,
 * labelled by the heading) holding the items after it, up to the next separator; the heading is words only (never
 * focused nor chosen).
 */
import { Menu as BaseMenu } from '@base-ui/react/menu';
import type { ReactNode } from 'react';
import type { MenuItemSpec } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { Kbd } from '../Kbd/Kbd.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './Menu.module.css';
import type { MenuActionSpec as ActionSpec } from './menu-action.ts';

type HeadingSpec = Extract<MenuItemSpec, { readonly separator: true }> & { readonly heading: ReactNode };

interface GroupPart {
  readonly kind: 'group';
  readonly heading: HeadingSpec;
  readonly items: ActionSpec[];
}

/** What the popup lays out: a separator, an item outside any group, or a heading with its items. */
type Part =
  | { readonly kind: 'separator'; readonly id: string }
  | { readonly kind: 'item'; readonly item: ActionSpec }
  | GroupPart;

/** The items as the popup lays them out: each heading takes the items after it, up to the next separator. */
function partsOf(items: readonly MenuItemSpec[]): readonly Part[] {
  const parts: Part[] = [];
  let group: GroupPart | null = null;
  for (const item of items) {
    if ('separator' in item && item.heading !== undefined) {
      group = { kind: 'group', heading: { ...item, heading: item.heading }, items: [] };
      parts.push(group);
    } else if ('separator' in item) {
      group = null;
      parts.push({ kind: 'separator', id: item.id });
    } else if (group === null) {
      parts.push({ kind: 'item', item });
    } else {
      group.items.push(item);
    }
  }
  return parts;
}

function ItemBody({ item }: { readonly item: ActionSpec }) {
  return (
    <>
      <span className={styles['item-icon']}>
        {item.icon !== undefined ? <Icon name={item.icon} size="sm" /> : null}
      </span>
      <span className={styles['item-label']}>{item.label}</span>
      {item.chord !== undefined ? <Kbd chord={item.chord} /> : null}
      {item.checked === undefined ? null : (
        <span className={styles['item-check']}>{item.checked ? <Icon name="check" size="sm" /> : null}</span>
      )}
    </>
  );
}

function Item({ item }: { readonly item: ActionSpec }) {
  const render = (
    <Pressable
      appearance="item"
      inset
      destructive={item.danger === true}
      data-ui="menu-item"
      className={styles['item']}
    />
  );
  return item.checked === undefined ? (
    <BaseMenu.Item
      label={item.label}
      disabled={item.disabled === true}
      nativeButton
      onClick={item.onSelect}
      render={render}
    >
      <ItemBody item={item} />
    </BaseMenu.Item>
  ) : (
    // Controlled by `checked`: the click runs `onSelect`, which flips the setting; the new value comes back as a prop.
    <BaseMenu.CheckboxItem
      label={item.label}
      disabled={item.disabled === true}
      checked={item.checked}
      closeOnClick
      nativeButton
      onClick={item.onSelect}
      render={render}
    >
      <ItemBody item={item} />
    </BaseMenu.CheckboxItem>
  );
}

export function MenuItems({ items }: { readonly items: readonly MenuItemSpec[] }) {
  return partsOf(items).map((part) => {
    if (part.kind === 'separator') return <BaseMenu.Separator key={part.id} className={styles['separator']} />;
    if (part.kind === 'item') return <Item key={part.item.id} item={part.item} />;
    return (
      <BaseMenu.Group key={part.heading.id} className={styles['group']}>
        <BaseMenu.GroupLabel className={styles['group-label']}>{part.heading.heading}</BaseMenu.GroupLabel>
        {part.items.map((item) => (
          <Item key={item.id} item={item} />
        ))}
      </BaseMenu.Group>
    );
  });
}
