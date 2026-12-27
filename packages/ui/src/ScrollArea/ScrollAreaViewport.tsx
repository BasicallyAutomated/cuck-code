/**
 * ScrollAreaViewport — the scroller element handed to virtualizers (react-virtuoso `components.Scroller`).
 * Virtuoso positions it through `style` and passes `tabIndex`, `data-*` and its `context`; everything but
 * `context` reaches the DOM. Same scroll behavior (overscroll containment, no native scroll anchoring — the
 * virtualizer anchors itself) and `data-ui` stamp as ScrollArea; never smooth-scrolled, because virtualizers
 * write scrollTop directly.
 *
 * Not restylable: Virtuoso forwards a `className` given to it onto this element at runtime, and that class is
 * dropped here like any other caller class (the library's classes are the only ones applied). `overscroll`
 * is the one behavior knob.
 *
 * Virtuoso's default scroller style also sets `outline: none`; that one declaration is dropped so a focused
 * scroller shows the library's (inset) focus ring like every other focusable element.
 */
import type { CSSProperties } from 'react';
import type { ScrollAreaViewportProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { ScrollBase } from '../primitives/ScrollBase.tsx';
import pressable from '../primitives/pressable.module.css';
import styles from './ScrollArea.module.css';

function withoutOutline(style: CSSProperties | undefined): CSSProperties | undefined {
  if (style?.outline === undefined) return style;
  const { outline: _outline, ...rest } = style;
  return rest;
}

export function ScrollAreaViewport({
  ref,
  style,
  overscroll = 'contain',
  regionLabel,
  ...props
}: ScrollAreaViewportProps) {
  // Virtuoso hands its `context` prop to every custom component; it is not a DOM attribute.
  const { context: _context, ...rest } = props as typeof props & { readonly context?: unknown };
  return (
    <ScrollBase
      {...rest}
      regionLabel={regionLabel}
      ref={ref}
      style={withoutOutline(style)}
      className={cx(
        styles['scroll-area'],
        styles['viewport'],
        overscroll === 'none' && styles['overscroll-none'],
        pressable['focus-ring-inset'],
      )}
    />
  );
}
