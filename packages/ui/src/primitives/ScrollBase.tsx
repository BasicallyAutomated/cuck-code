/**
 * ScrollBase — the element every scroll container in the library renders (ScrollArea, ScrollAreaViewport
 * → Virtuoso scrollers, CodeBlock, Table). It stamps `data-ui="scroll-area"` and owns the one piece of focus
 * wiring a scroller needs: a keyboard-scrollable region (axe `scrollable-region-focusable`) is a named
 * `role="region"` with `tabIndex=0` and an inset focus ring, because an outset ring would be clipped by the
 * scroller's own edge.
 */
import type { HTMLAttributes, Ref } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import { cx } from '../lib/cx.ts';
import pressable from './pressable.module.css';

export interface ScrollBaseProps extends HTMLAttributes<HTMLDivElement> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  /**
   * A keyboard-scrollable named region: `role="region"`, `tabIndex=0`, accessible name `regionLabel`.
   * Leave unset for scrollers whose content is itself focusable (lists, the timeline) or that are named by a
   * caller-provided role/label (virtualizer scrollers pass their own tabIndex).
   */
  readonly regionLabel?: CopyText | undefined;
}

export function ScrollBase({ ref, regionLabel, className, ...rest }: ScrollBaseProps) {
  if (regionLabel !== undefined) {
    return (
      <div
        {...rest}
        ref={ref}
        role="region"
        aria-label={regionLabel}
        tabIndex={0}
        data-ui="scroll-area"
        className={cx(pressable['focus-ring-inset'], className)}
      />
    );
  }
  return <div {...rest} ref={ref} data-ui="scroll-area" className={className} />;
}
