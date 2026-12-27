/** The Brand sections' view of the active brand: the brand (live, ./active-brand.ts) with its contrast index. */
import { useMemo } from 'react';
import { t, type CopyText } from '../../copy/index.ts';
import { useActiveBrand, type ActiveBrand } from './active-brand.ts';
import { contrastIndex, type ContrastIndex, type Scheme } from './brand-data.ts';

export interface BrandView extends ActiveBrand {
  readonly contrast: ContrastIndex;
}

/** The active brand (live with `pnpm brand:use` and the tuning panel) and its contrast pairs. */
export function useBrandView(): BrandView {
  const active = useActiveBrand();
  const contrast = useMemo(() => contrastIndex(active.brand), [active.brand]);
  return { ...active, contrast };
}

export const schemeLabel = (scheme: Scheme): CopyText => t(`gallery.brand.schemes.${scheme}`);
