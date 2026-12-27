/**
 * React access to the device-local view preferences. The controllers are created and started once by the
 * app root (src/app/App.tsx) and provided through ThemeContext; components read them with the hooks below.
 */
import { createContext, use, useSyncExternalStore } from 'react';
import type { Personalization } from '../../config/personalize.ts';
import type { ThemePreference } from '../platform/types.ts';
import type { OsSignals, PersonalizeController } from './personalize-controller.ts';
import type { ThemeController } from './theme-controller.ts';
import type { ZoomController } from './zoom-controller.ts';

export interface ThemeServices {
  readonly theme: ThemeController;
  readonly zoom: ZoomController;
  /** The person's theme and accessibility choices (capability group `personalize`). */
  readonly personalize: PersonalizeController;
}

export const ThemeContext = createContext<ThemeServices | null>(null);

export function useThemeServices(): ThemeServices {
  const services = use(ThemeContext);
  if (!services) throw new Error('useThemeServices() outside <ThemeContext>');
  return services;
}

/** The current theme preference (re-renders only when it changes). */
export function useThemePreference(): ThemePreference {
  const { theme } = useThemeServices();
  return useSyncExternalStore(theme.subscribe, theme.getPreference);
}

/** The current app zoom factor (1 = 100%). */
export function useZoomLevel(): number {
  const { zoom } = useThemeServices();
  return useSyncExternalStore(zoom.subscribe, zoom.getZoom);
}

/** The person's theme and accessibility choices (re-renders when they change). */
export function usePersonalization(): Personalization {
  const { personalize } = useThemeServices();
  return useSyncExternalStore(personalize.subscribe, personalize.get);
}

/** What the OS asks for (reduced motion, more contrast): what "System" follows right now. */
export function useOsSignals(): OsSignals {
  const { personalize } = useThemeServices();
  return useSyncExternalStore(personalize.subscribe, personalize.osSignals);
}
