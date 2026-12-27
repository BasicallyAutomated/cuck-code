/** Which of a menu's `MenuItemSpec`s the person acts on (internal to packages/ui/src: MenuItems, ContextMenu). */
import type { MenuItemSpec } from '../types.ts';

export type MenuActionSpec = Extract<MenuItemSpec, { readonly onSelect: () => void }>;

/** Whether the person can act on the item: not a separator (nor a group's heading, a separator with words). */
export const isMenuAction = (item: MenuItemSpec): item is MenuActionSpec => 'onSelect' in item;
