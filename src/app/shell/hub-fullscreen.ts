/**
 * The account menu's Full screen toggle (the hub build: src/platform/hub.ts, `Platform.hub.fullscreen`). Inside
 * AutoHUB, fullscreen hides the hub's header, sidebar and dock so this app fills the window. The hub's page owns it
 * and says its state; this hook reads that state, asks for a change, and while the toggle is on screen tells the hub,
 * which then draws no Exit control over the app. The toggle and Esc are then the way out.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { HubFullscreenState } from '../../platform/index.ts';
import { useServices } from '../services.ts';

export interface HubFullscreenToggle {
  /** The hub's chrome is hidden right now. */
  readonly on: boolean;
  /** Asks the hub for it on or off (call it inside the person's click: the hub refuses an enter without one). */
  readonly set: (on: boolean) => void;
}

const noSubscribe = (): (() => void) => () => undefined;
const noState = (): HubFullscreenState | null => null;

/** The toggle, or null where there is none to show (not the hub build, or a hub page without fullscreen). */
export function useHubFullscreenToggle(): HubFullscreenToggle | null {
  const { platform } = useServices();
  const hub = platform.hub?.fullscreen;
  const state = useSyncExternalStore(hub?.subscribe ?? noSubscribe, hub?.state ?? noState, noState);
  const shown = state?.available === true ? hub : undefined;
  // Offered for as long as the toggle is on screen (this hook's component is mounted and shows it).
  useEffect(() => shown?.offerToggle(), [shown]);
  return shown === undefined || state === null ? null : { on: state.on, set: shown.set };
}
