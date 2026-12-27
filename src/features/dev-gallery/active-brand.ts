/**
 * The brand the gallery is showing right now (dev and e2e builds only): the built brand (`#brand`: the main brand
 * file, a `pnpm brand:use` variant or a BRAND_FILE fixture), or, while the tuning panel (`?tune`) changes anything,
 * the tuned brand it paints the page with. The Brand sections read it here so their values, notes and contrast
 * ratios follow every slider and colour pick live, from the same brand object the page is painted from.
 *
 * A tiny external store rather than a context: the panel publishes, the sections subscribe, and neither has to wrap
 * the other (the panel sits in the toolbar, the sections in the page).
 */
import { brand } from '#brand';
import { useSyncExternalStore } from 'react';
import type { BrandConfig } from '../../../brand/types.ts';

const built = brand as BrandConfig;
let tuned: BrandConfig | null = null;
const listeners = new Set<() => void>();

/** Called by the tuning panel: the tuned brand while it differs from the built one, else null. */
export function publishTunedBrand(next: BrandConfig | null): void {
  if (next === tuned) return;
  tuned = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = (): BrandConfig | null => tuned;

export interface ActiveBrand {
  readonly brand: BrandConfig;
  /** True while the tuning panel's unsaved changes are showing. */
  readonly tuned: boolean;
  /** The brand file the build uses (repo-relative), and the `pnpm brand:use` variant, if one is previewed. */
  readonly source: { readonly file: string; readonly variant: string | null };
}

export function useActiveBrand(): ActiveBrand {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  return { brand: current ?? built, tuned: current !== null, source: __BRAND_SOURCE__ };
}
