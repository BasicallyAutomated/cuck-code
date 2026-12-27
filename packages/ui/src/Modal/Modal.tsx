/**
 * Modal — the intrusive overlay (props and when to use it: ../types.ts): a centred ModalSurface over the brand scrim
 * (`--cc-color-overlay`), the page behind inert, focus trapped and returned to the opener. `dismiss` is the mode
 * (../Overlay/dismiss.ts): `any` (Escape, backdrop, Close), `explicit` (Close or an action), `required` (an action
 * only; role `alertdialog`). A `required` modal is blocking: it takes the one slot of the blocking queue
 * (../Overlay/blocking-queue.ts) and shows only while it holds it, so two never stack; `priority` orders the wait.
 *
 * It is ModalView (./ModalView.tsx: Dialog, ConfirmDialog, FormDialog and the imperative modals are built on it)
 * plus the blocking queue.
 */
import type { ModalProps } from '../types.ts';
import { useBlockingSlot } from '../Overlay/blocking-queue.ts';
import { ModalView } from './ModalView.tsx';

export function Modal({ open, dismiss, priority = 'normal', ...rest }: ModalProps) {
  const blocking = dismiss === 'required';
  const holds = useBlockingSlot(open && blocking, priority);
  return (
    <ModalView
      {...rest}
      open={blocking ? holds : open}
      {...(dismiss === undefined ? {} : { dismiss })}
      data-ui="modal"
    />
  );
}
