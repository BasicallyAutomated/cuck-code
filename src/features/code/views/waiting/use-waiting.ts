/**
 * The hooks behind "waiting for you": how long each card has waited, the tab title's "(!)" mark, and the alert when a
 * card appears while the person is not looking (a toast in the app; a system notification on the desktop, a hub
 * toast through the bridge in the hosted build: `Platform.notifications.show`, hub.ts `cuck-hub:toast`).
 */
import { useEffect, useState } from 'react';
import { useToast } from '@cuckcode/ui';
import { t, type CopyText } from '../../../../copy/index.ts';
import { useServices } from '../../../../app/services.ts';
import { itemTarget, markTitle, unmarkTitle, type WaitingItem } from './waiting.ts';

/** Request ids already alerted for (module scope: a remount, or the phone and desk views, never alert twice). */
const alerted = new Set<string>();

/** Test hook: forget what was alerted. */
export const resetAlertedForTests = (): void => {
  alerted.clear();
};

/** Milliseconds each waiting item has waited (first seen here), re-rendered every second while anything waits. */
export function useWaitedMs(items: readonly WaitingItem[]): ReadonlyMap<string, number> {
  const [seen, setSeen] = useState<ReadonlyMap<string, number>>(new Map());
  const [now, setNow] = useState(0);
  const ids = items.map((item) => item.id).join('|');
  useEffect(() => {
    if (ids === '') return;
    const sync = (): void => {
      const at = Date.now();
      setSeen((current) => {
        const missing = ids.split('|').filter((id) => !current.has(id));
        return missing.length === 0
          ? current
          : new Map([...current, ...missing.map((id): [string, number] => [id, at])]);
      });
      setNow(at);
    };
    const first = setTimeout(sync, 0);
    const timer = setInterval(sync, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [ids]);
  return new Map(items.map((item) => [item.id, Math.max(0, now - (seen.get(item.id) ?? now))]));
}

/**
 * Puts "(!) " before the document title while `active`, and keeps it there when the app sets another title (the
 * hub's tab follows `document.title`, so the hosted build shows it too); takes it off when nothing waits.
 */
export function useWaitingTitle(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const apply = (): void => {
      const marked = markTitle(document.title);
      if (marked !== document.title) document.title = marked;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = unmarkTitle(document.title);
    };
  }, [active]);
}

/** Whether the person is looking at the app now. */
export const looking = (): boolean => document.visibilityState === 'visible' && document.hasFocus();

/**
 * Alerts once per new waiting item when the person is not looking: an in-app toast, and the platform's notification
 * (an OS one on the desktop when allowed; in the hosted build always a hub toast, which reaches the hub page the
 * person is on).
 */
export function useWaitingAlerts(items: readonly WaitingItem[]): void {
  const toast = useToast();
  const { platform } = useServices();
  useEffect(() => {
    const fresh = items.filter((item) => !alerted.has(item.id));
    if (fresh.length === 0) return;
    for (const item of fresh) alerted.add(item.id);
    if (looking()) return;
    const first = fresh[0];
    if (first === undefined) return;
    const title = t('code.agent.waiting.toastTitle');
    const body = itemTarget(first);
    // The command is the agent's text, shown as it is.
    toast.show({ title, description: body as CopyText, tone: 'warning' });
    platform.notifications?.show({ title, body, tag: `waiting-${first.id}` });
  }, [items, toast, platform]);
}
