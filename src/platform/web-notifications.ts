/**
 * System notifications in a browser: the Web Notification API. It needs a secure context (https or localhost) and
 * the user's permission, which only `requestPermission` asks for (from a settings toggle, never on load). Without
 * the API (old engines, insecure origins, jsdom) every call reports `unsupported` and nothing is shown.
 */
import type { NotificationPermissionState, PlatformNotifications, SystemNotification } from './types.ts';

/** The slice of the Notification constructor this adapter uses (tests pass a fake). */
export interface NotificationApi {
  readonly permission: NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  new (title: string, options?: NotificationOptions): { onclick: ((event: Event) => void) | null; close(): void };
}

function liveApi(): NotificationApi | undefined {
  if (typeof window === 'undefined' || !window.isSecureContext) return undefined;
  return (window as { readonly Notification?: NotificationApi }).Notification;
}

export function createWebNotifications(api: NotificationApi | undefined = liveApi()): PlatformNotifications {
  const permission = (): NotificationPermissionState => api?.permission ?? 'unsupported';
  return {
    permission,
    async requestPermission() {
      if (api === undefined) return 'unsupported';
      try {
        return await api.requestPermission();
      } catch {
        // Engines that only take the legacy callback form, or a refused request: report the state as it is.
        return permission();
      }
    },
    show({ title, body, tag }: SystemNotification, onActivate) {
      if (api?.permission !== 'granted') return false;
      try {
        const shown = new api(title, {
          ...(body === undefined ? {} : { body }),
          ...(tag === undefined ? {} : { tag }),
        });
        shown.onclick = () => {
          window.focus();
          shown.close();
          onActivate?.();
        };
        return true;
      } catch {
        // Android Chrome refuses `new Notification` outside a service worker: not shown.
        return false;
      }
    },
  };
}
