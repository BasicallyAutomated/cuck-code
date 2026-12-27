/** CategoryIcon — a category's icon (CATEGORY_ICONS) on an IconTile; decorative, the name sits beside it. */
import type { CategoryIconProps } from '../../types.ts';
import { IconTile } from '../../IconTile/IconTile.tsx';
import { categoryIconName } from '../format.ts';

export function CategoryIcon({ icon, size = 'sm' }: CategoryIconProps) {
  return <IconTile icon={categoryIconName(icon)} size={size} />;
}
