/**
 * useCaretAnchor — a virtual element at the caret of a text area, for MentionSuggest's `anchor` (so the list opens
 * under the "@" being typed, not at the field's corner). It measures on demand, whenever the positioner asks: a
 * hidden mirror of the field with the same box and text metrics holds the text before the caret and a marker, and
 * the marker's box is the caret's (less the field's own scroll). Falls back to the field's box when there is no
 * caret to measure.
 */
import { useCallback, type RefObject } from 'react';

/** The properties that decide where text wraps and how tall a line is. */
const MIRRORED = [
  'box-sizing',
  'width',
  'padding-block-start',
  'padding-block-end',
  'padding-inline-start',
  'padding-inline-end',
  'border-block-start-width',
  'border-block-end-width',
  'border-inline-start-width',
  'border-inline-end-width',
  'border-style',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-variant',
  'font-stretch',
  'letter-spacing',
  'word-spacing',
  'line-height',
  'text-transform',
  'text-indent',
  'tab-size',
  'direction',
  'writing-mode',
] as const;

export interface CaretAnchor {
  getBoundingClientRect(): DOMRect;
}

/** The caret's box in viewport coordinates (zero width, one line tall). */
export function caretRect(field: HTMLTextAreaElement): DOMRect {
  const box = field.getBoundingClientRect();
  const caret = field.selectionEnd;
  const style = getComputedStyle(field);
  const mirror = document.createElement('div');
  for (const property of MIRRORED) mirror.style.setProperty(property, style.getPropertyValue(property));
  Object.assign(mirror.style, {
    position: 'fixed',
    insetBlockStart: `${String(box.top)}px`,
    insetInlineStart: `${String(box.left)}px`,
    visibility: 'hidden',
    overflow: 'hidden',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    pointerEvents: 'none',
  });
  mirror.setAttribute('aria-hidden', 'true');
  mirror.textContent = field.value.slice(0, caret);
  const marker = document.createElement('span');
  // A zero-width space: a box exactly where the next character would start.
  marker.textContent = '\u200b';
  mirror.append(marker);
  document.body.append(mirror);
  const mark = marker.getBoundingClientRect();
  mirror.remove();
  return new DOMRect(mark.left - field.scrollLeft, mark.top - field.scrollTop, 0, mark.height);
}

/** A stable getter for MentionSuggest's `anchor`: the caret of the text area in `fieldRef`. */
export function useCaretAnchor(fieldRef: RefObject<HTMLTextAreaElement | null>): () => CaretAnchor | null {
  return useCallback(() => {
    const field = fieldRef.current;
    if (field === null) return null;
    return { getBoundingClientRect: () => caretRect(field) };
  }, [fieldRef]);
}
