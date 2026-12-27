/**
 * Dialog — a modal window: the `any` Modal (../Modal/Modal.tsx): focus moves in on open and is trapped, the page
 * behind is inert, Escape and the backdrop close it, and focus returns to the element that opened it. Three
 * presentations: `center` (a centered window: Modal itself), `drawer` (a full-height sheet from the inline-start
 * edge — the shell's navigation on medium and compact layouts; it overlays the content, so the timeline's width
 * never changes) and `sheet` (a bottom sheet, full width, as tall as its content up to most of the screen — compact
 * overflow lists). The two edge presentations are the surfaces Sheet shows (ModalSurface); new edge panels use
 * Sheet.
 *
 * The close button comes last in DOM order (shown at the top-end corner): initial focus lands on the first
 * item of the content, not on Close.
 */
import type { DialogProps } from '../types.ts';
import { ModalView } from '../Modal/ModalView.tsx';
import { ModalSurface } from './ModalSurface.tsx';

export function Dialog({
  open,
  onOpenChange,
  title,
  hideTitle,
  description,
  children,
  footer,
  size,
  presentation = 'center',
  initialFocus,
}: DialogProps) {
  if (presentation === 'center') {
    return (
      <ModalView
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        {...(hideTitle === undefined ? {} : { hideTitle })}
        {...(description === undefined ? {} : { description })}
        footer={footer}
        {...(size === undefined ? {} : { size })}
        {...(initialFocus === undefined ? {} : { initialFocus })}
        data-ui="dialog"
      >
        {children}
      </ModalView>
    );
  }
  return (
    <ModalSurface
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      hideTitle={hideTitle}
      description={description}
      footer={footer}
      placement={presentation === 'drawer' ? 'start' : 'bottom'}
      initialFocus={initialFocus}
      data-ui="dialog"
    >
      {children}
    </ModalSurface>
  );
}
