/**
 * Devices, places and sign-ins in words, shared by the security parts (DeviceRow, SessionList, LoginEventRow):
 * "Chrome 141 on macOS" (data names joined by the catalog), the app ("Desktop app"), "Berlin, Germany", the icon for
 * the kind of device, the sign-in method, and the order of a session list.
 */
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type {
  DeviceAppValue,
  DeviceKindValue,
  DeviceSessionItem,
  DeviceValue,
  IconName,
  LocationValue,
  LoginEventItem,
} from '../types.ts';

const DEVICE_ICONS = {
  desktop: 'deviceDesktop',
  mobile: 'deviceMobile',
  tablet: 'deviceTablet',
  unknown: 'deviceDesktop',
} as const satisfies Readonly<Record<DeviceKindValue, IconName>>;

export function deviceIcon(kind: DeviceKindValue): IconName {
  return DEVICE_ICONS[kind];
}

/** "Chrome 141 on macOS"; one of them alone when the other is unknown; "Unknown device" when both are. */
export function deviceName(device: DeviceValue): CopyText | string {
  if (device.client !== null && device.os !== null) {
    return t('ui.deviceRow.title', { client: device.client, os: device.os });
  }
  return device.client ?? device.os ?? t('ui.deviceRow.unknown');
}

export function appName(app: DeviceAppValue): CopyText {
  return t(`ui.deviceRow.app.${app}`);
}

/** "Berlin, Germany"; the one part known; null when neither is. */
export function locationName(location: LocationValue | null): CopyText | string | null {
  if (location === null) return null;
  if (location.city !== null && location.country !== null) {
    return t('ui.deviceRow.location', { city: location.city, country: location.country });
  }
  return location.city ?? location.country;
}

/** "Password", or "Password + authenticator code" when a second step was part of it. */
export function loginMethodLabel(event: Pick<LoginEventItem, 'method' | 'secondFactor'>) {
  const method = t(`ui.loginEvent.method.${event.method}`);
  return event.secondFactor === null ? method : t(`ui.loginEvent.secondFactor.${event.secondFactor}`, { method });
}

/** This device first, then the most recently active. */
export function orderSessions(sessions: readonly DeviceSessionItem[]): DeviceSessionItem[] {
  return [...sessions].sort(
    (a, b) => Number(b.current) - Number(a.current) || b.lastActiveAt.localeCompare(a.lastActiveAt),
  );
}
