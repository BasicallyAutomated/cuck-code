/**
 * The enabled features' app-wide layers (manifest `overlays`, src/app/features/manifest.ts › FeatureOverlay): each
 * lazy-loaded once the shell is idle (never on the critical path of the first paint), then rendered after the pages
 * for the rest of the session, so it survives navigation. A layer that fails to load is left out (logged).
 */
import { Suspense, lazy, useEffect, useState, type ComponentType } from 'react';
import { onIdle } from '../../lib/schedule.ts';
import { getPlatform } from '../../platform/index.ts';
import type { AppOverlay } from '../features/derive.ts';

/** A layer loads at the latest this long after the shell mounts, idle or not. */
const LOAD_TIMEOUT_MS = 4_000;

function Nothing() {
  return null;
}

/** One lazy component per layer for the session (made once, outside any render). */
const components = new WeakMap<AppOverlay, ComponentType>();

function overlayComponent(overlay: AppOverlay): ComponentType {
  let component = components.get(overlay);
  if (component === undefined) {
    component = lazy(() =>
      overlay.load().then(
        (module): { default: ComponentType } => ({ default: module.Overlay }),
        async (): Promise<{ default: ComponentType }> => {
          (await getPlatform()).log('error', 'shell.overlay.load_failed', { id: overlay.id });
          return { default: Nothing };
        },
      ),
    );
    components.set(overlay, component);
  }
  return component;
}

export function FeatureOverlays({ overlays }: { readonly overlays: readonly AppOverlay[] }) {
  const [layers, setLayers] = useState<readonly ComponentType[]>([]);
  useEffect(() => {
    if (overlays.length === 0) return undefined;
    return onIdle(
      () => {
        setLayers(overlays.map(overlayComponent));
      },
      { timeoutMs: LOAD_TIMEOUT_MS },
    );
  }, [overlays]);
  return (
    <>
      {layers.map((Layer, index) => (
        <Suspense key={overlays[index]?.id ?? index} fallback={null}>
          <Layer />
        </Suspense>
      ))}
    </>
  );
}
