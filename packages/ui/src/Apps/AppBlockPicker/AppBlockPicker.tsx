/**
 * AppBlockPicker — "Add block" (the props' JSDoc in ../../types.ts says when to use it): a Menu listing the registry's
 * block types in its order (those it does not hide), each with its icon and name.
 */
import type { AppBlockType } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { AppBlockPickerProps, MenuItemSpec } from '../../types.ts';
import { Menu } from '../../Menu/Menu.tsx';
import { APP_BLOCKS } from '../registry.ts';

export function AppBlockPicker({ onPick, registry = APP_BLOCKS, label, variant = 'secondary' }: AppBlockPickerProps) {
  const offered = (Object.keys(registry) as AppBlockType[]).filter((type) => registry[type].hidden !== true);
  const items: MenuItemSpec[] = offered.map((type) => ({
    id: type,
    label: registry[type].label(),
    icon: registry[type].icon,
    onSelect: () => {
      onPick(type);
    },
  }));
  return <Menu label={label ?? t('ui.apps.builder.add')} items={items} variant={variant} />;
}
