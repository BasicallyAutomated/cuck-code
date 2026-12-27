/**
 * The app's one toast manager (Base UI). Module-level, so `useToast()` has a stable identity and non-React
 * code paths (stream errors surfaced by a store) can raise a toast through the same queue the region renders.
 */
import { Toast } from '@base-ui/react/toast';
import type { ToastSpec, Tone } from '../types.ts';

export interface ToastData {
  readonly tone: Tone;
  /** `ToastSpec.countdownUntil`. */
  readonly countdownUntil?: number;
}

export const toastManager = Toast.createToastManager<ToastData>();

/** Queues a toast; returns its id. Title/description/action label are catalog text (CopyText). */
export function showToast(spec: ToastSpec): string {
  return toastManager.add({
    title: spec.title,
    ...(spec.description === undefined ? {} : { description: spec.description }),
    // Every tone is low priority: a focusable role=dialog that the viewport's polite live region announces
    // once. Base UI's high priority (danger) hides the toast itself (aria-hidden while unfocused, yet still
    // a tab stop) behind an assertive role=alert copy: axe aria-hidden-focus, and browse-mode users cannot
    // find or re-read the toast. An extra Announcer call would announce it twice.
    priority: 'low',
    data: {
      tone: spec.tone ?? 'neutral',
      ...(spec.countdownUntil === undefined ? {} : { countdownUntil: spec.countdownUntil }),
    },
    ...(spec.action === undefined
      ? {}
      : {
          actionProps: { children: spec.action.label, onClick: spec.action.onClick },
          // A toast that offers an action stays until dismissed (WCAG 2.2.1): a keyboard or screen-reader
          // user needs time to hear it, press F6 and reach the action. Purely informational toasts keep the
          // provider's auto-dismiss.
          timeout: 0,
        }),
    // A countdown closes the toast itself at its deadline (ToastCountdown), never earlier.
    ...(spec.countdownUntil === undefined ? {} : { timeout: 0 }),
  });
}

/** Closes a toast (`showToast`'s id) at once. */
export function closeToast(id: string): void {
  toastManager.close(id);
}
