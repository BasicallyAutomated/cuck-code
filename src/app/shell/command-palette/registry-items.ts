/**
 * The palette's "Commands" group (A1.14/A1.15): every command the one registry (`@cuckcode/ui/commands`) offers on
 * the `palette` surface, titled in the person's naming style (`commands.<id>.title.<style>`) and hinted with the
 * alias in that style (`/bulls` or `/model`). Both aliases stay searchable, whichever style is shown.
 */
import type { CommandId, CommandRegistry, NamingStyle } from '@cuckcode/ui/commands';
import type { CommandPaletteItem } from '@cuckcode/ui';
import type { CopyText } from '../../../copy/index.ts';

export interface RegistryPaletteItem {
  readonly commandId: CommandId;
  readonly item: CommandPaletteItem;
}

export function registryPaletteItems(
  registry: CommandRegistry,
  style: NamingStyle,
  styled: (key: never) => string | CopyText,
): readonly RegistryPaletteItem[] {
  return registry.forSurface('palette').map((definition) => ({
    commandId: definition.id,
    item: {
      id: `command:${definition.id}`,
      title: String(styled(`commands.${definition.titleKey}` as never)),
      hint: `/${definition.aliases[style]}`,
      keywords: [definition.aliases.cuck, definition.aliases.standard],
    },
  }));
}
