/**
 * RichTextToolbar — the rich-text editor's formatting toolbar: registry items drawn as a Toolbar (the props' JSDoc in
 * ../../types.ts says when to use it). Groups keep the order their first item has; each button carries its item's
 * live state and shortcut. Escape inside it calls `onEscape` (the editor puts the caret back in the text).
 */
import { toAriaKeyShortcuts } from '../../lib/keyboard.ts';
import type { RichTextToolbarProps, ToolbarGroupSpec, ToolbarItemSpec } from '../../types.ts';
import { currentOs } from '../../lib/os.ts';
import { Toolbar } from '../../Toolbar/Toolbar.tsx';
import { toolbarGroupLabel } from '../RichTextEditor/commands.ts';

export function RichTextToolbar({ label, items, state, onRun, onEscape, ref }: RichTextToolbarProps) {
  const os = currentOs();
  const groups: {
    readonly id: string;
    readonly label: ToolbarGroupSpec['label'];
    readonly items: ToolbarItemSpec[];
  }[] = [];
  for (const item of items) {
    const found = groups.find((entry) => entry.id === item.group);
    const group = found ?? { id: item.group, label: toolbarGroupLabel(item.group, item.groupLabel), items: [] };
    if (found === undefined) groups.push(group);
    const live = state?.[item.id];
    const spec: ToolbarItemSpec = {
      id: item.id,
      label: item.label,
      icon: item.icon,
      onClick: () => {
        onRun(item);
      },
      ...(live?.pressed === undefined ? {} : { pressed: live.pressed }),
      ...(live?.disabled === true ? { disabled: true } : {}),
      ...(item.shortcut === undefined ? {} : { shortcut: toAriaKeyShortcuts([item.shortcut], os) }),
    };
    group.items.push(spec);
  }
  return (
    <Toolbar
      label={label}
      groups={groups}
      {...(ref === undefined ? {} : { ref })}
      {...(onEscape === undefined ? {} : { onEscape })}
    />
  );
}
