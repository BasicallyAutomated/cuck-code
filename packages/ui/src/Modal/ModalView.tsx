/**
 * ModalView — a centred modal with a dismiss mode and the caller's `data-ui` stamp (internal to packages/ui/src): ModalSurface
 * at the centre over the brand scrim, the page behind inert, the dismiss policy resolved from the mode. Dialog,
 * ConfirmDialog, FormDialog, IncomingCall and the imperative modals (ModalHost) are built on it; the public Modal
 * adds the blocking queue for `required` (./Modal.tsx), which only Modal and ModalHost need, so the entry (Dialog,
 * the shell's drawer) never carries it.
 */
import type { ModalProps } from '../types.ts';
import { ModalSurface } from '../Dialog/ModalSurface.tsx';
import { resolveModalDismiss } from '../Overlay/dismiss.ts';

export interface ModalViewProps extends Omit<ModalProps, 'priority'> {
  readonly 'data-ui': string;
}

export function ModalView({
  open,
  onOpenChange,
  title,
  hideTitle,
  description,
  children,
  footer,
  size = 'md',
  dismiss = 'any',
  initialFocus,
  'data-ui': ui,
}: ModalViewProps) {
  return (
    <ModalSurface
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      hideTitle={hideTitle}
      description={description}
      footer={footer}
      size={size}
      placement="center"
      initialFocus={initialFocus}
      dismiss={resolveModalDismiss(dismiss)}
      inert
      data-ui={ui}
    >
      {children}
    </ModalSurface>
  );
}
