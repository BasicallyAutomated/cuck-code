/**
 * Dismiss and focus policies, shared by every overlay.
 *
 * Non-intrusive overlays (Popout) LIGHT-dismiss: which of a press outside, Escape and focus leaving closes it is
 * configurable (`PopoutDismiss`). An explicit Close button, a trigger press and the program can always close it.
 *
 * Intrusive overlays (Modal) take one of three modes (`ModalDismiss`):
 *  - `any`: Escape, a press on the backdrop and the Close button all close it;
 *  - `explicit`: only the Close button or one of its actions (no Escape, no backdrop);
 *  - `required`: only one of its actions; no Escape, no backdrop, no Close button, role `alertdialog`.
 * A mode is a named `ModalDismissPolicy`; a component may pass its own policy object (ConfirmDialog: an alert
 * dialog that Escape cancels).
 */
import type { ModalDismiss, ModalDismissPolicy, PopoutDismiss } from '../types.ts';

export type { ModalDismiss, ModalDismissPolicy, PopoutDismiss };

/** The usual light dismiss: outside press and Escape. */
export const LIGHT_DISMISS: PopoutDismiss = { outside: true, escape: true, blur: false };
/** Only Escape (a coach mark, a pinned helper): pressing elsewhere keeps it. */
export const ESCAPE_ONLY: PopoutDismiss = { outside: false, escape: true, blur: false };

export const MODAL_DISMISS: Readonly<Record<ModalDismiss, ModalDismissPolicy>> = {
  any: { escape: true, backdrop: true, closeButton: true, role: 'dialog' },
  explicit: { escape: false, backdrop: false, closeButton: true, role: 'dialog' },
  required: { escape: false, backdrop: false, closeButton: false, role: 'alertdialog' },
};

/** A confirmation's (ConfirmDialog, useConfirm): an alert dialog Escape cancels, with no backdrop or Close button. */
export const CONFIRM_DISMISS: ModalDismissPolicy = {
  escape: true,
  backdrop: false,
  closeButton: false,
  role: 'alertdialog',
};

export const resolveModalDismiss = (dismiss: ModalDismiss | ModalDismissPolicy): ModalDismissPolicy =>
  typeof dismiss === 'string' ? MODAL_DISMISS[dismiss] : dismiss;

/** Whether a close requested for `reason` (Base UI's change reason) is allowed by a popout's dismiss policy. */
export function popoutAllowsClose(reason: string, dismiss: PopoutDismiss): boolean {
  if (reason === 'outside-press') return dismiss.outside;
  if (reason === 'escape-key' || reason === 'close-watcher') return dismiss.escape;
  if (reason === 'focus-out') return dismiss.blur;
  return true;
}

/** Whether a close requested for `reason` is allowed by a modal's dismiss policy. */
export function modalAllowsClose(reason: string, policy: ModalDismissPolicy): boolean {
  if (reason === 'escape-key' || reason === 'close-watcher') return policy.escape;
  if (reason === 'outside-press') return policy.backdrop;
  if (reason === 'close-press') return policy.closeButton;
  return true;
}
