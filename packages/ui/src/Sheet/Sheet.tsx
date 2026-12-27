/**
 * Sheet — a modal panel from a screen edge: `end` (full height from the inline-end edge) or `bottom` (full width,
 * as tall as its content). It is ModalSurface (Dialog's implementation) at an edge placement, so focus,
 * Escape, the backdrop and focus return behave exactly like Dialog, and its surfaces are the ones Dialog's
 * `drawer`/`sheet` presentations show. Its stylesheet is Dialog's (Dialog.module.css), so the two cannot drift.
 */
import type { SheetProps } from '../types.ts';
import { ModalSurface } from '../Dialog/ModalSurface.tsx';

export function Sheet({
  open,
  onOpenChange,
  title,
  hideTitle,
  description,
  children,
  footer,
  edge = 'end',
  initialFocus,
  modal,
}: SheetProps) {
  return (
    <ModalSurface
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      hideTitle={hideTitle}
      description={description}
      footer={footer}
      placement={edge}
      initialFocus={initialFocus}
      modal={modal}
      data-ui="sheet"
    >
      {children}
    </ModalSurface>
  );
}
