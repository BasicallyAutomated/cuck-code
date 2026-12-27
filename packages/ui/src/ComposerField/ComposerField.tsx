/**
 * ComposerField — the composer's message field: a pill that holds the text and, inside at its inline end, the
 * controls that act on it (the ComposerAction, and e.g. a Regenerate IconButton before it). The text is a bare
 * TextArea (same auto-grow up to the composer max height, same IME/keyboard props, same visually hidden label);
 * the pill around it draws the box, the soft shadow and the focus ring, which shows for the text's focus only
 * (the controls inside ring themselves).
 *
 * `leading` puts one control before the text (the composer's Add menu): Add · text · the actions, one line.
 *
 * Shape: one line of text is a pill; once the text spans more lines (typed, pasted, a restored draft, or a
 * placeholder that wraps at a large text size) the field becomes a rounded card and the controls settle by the
 * last line. Where the controls would leave the text too narrow a column (a phone at 200% text), they wrap onto a
 * row of their own under it, and the field is a card as well. The shape follows the text's height and that wrap
 * through a ResizeObserver that sets `data-multiline` on the pill directly: no React state, so neither typing
 * nor the switch re-renders anything. Nothing about the switch changes the text's width, so it can never rewrap
 * the text and flip back.
 */
import { useLayoutEffect, useRef } from 'react';
import type { ComposerFieldProps } from '../types.ts';
import { useMergedRefs } from '../lib/refs.ts';
import { TextAreaBase } from '../TextArea/TextArea.tsx';
import styles from './ComposerField.module.css';

/** Whether the text's content (text, or its placeholder while empty) spans more than one line. */
function spansLines(element: HTMLElement): boolean {
  const style = getComputedStyle(element);
  // `normal` is about 1.2 × the font size in every engine.
  const line = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2;
  const content =
    element.scrollHeight - Number.parseFloat(style.paddingTop || '0') - Number.parseFloat(style.paddingBottom || '0');
  return content > line * 1.5;
}

/** Whether the controls wrapped onto a row of their own, under the text. */
function wrapped(text: HTMLElement, controls: HTMLElement | null): boolean {
  return controls !== null && controls.getBoundingClientRect().top >= text.getBoundingClientRect().bottom;
}

export function ComposerField({ actions, leading, editor, accent, ref, ...field }: ComposerFieldProps) {
  const shell = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLTextAreaElement | null>(null);
  const mergedRef = useMergedRefs(ref, text);
  const rich = editor !== undefined;

  useLayoutEffect(() => {
    // The rich editor's text is the column's content: the column's own height says how many lines it has.
    const element = rich ? column.current : text.current;
    const box = shell.current;
    const textColumn = column.current;
    if (element === null || box === null || textColumn === null) return undefined;
    const measure = (): void => {
      box.toggleAttribute('data-multiline', spansLines(element) || wrapped(textColumn, controls.current));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    // The text's height changes with every line it gains or loses, and the pill's width decides the wrap.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, [rich]);

  return (
    <div
      ref={shell}
      className={styles['shell']}
      data-ui="composer-field"
      {...(leading === undefined ? {} : { 'data-leading': '' })}
      {...(accent === undefined ? {} : { 'data-accent': accent })}
    >
      {leading === undefined ? null : <div className={styles['leading']}>{leading}</div>}
      <div ref={column} className={styles['text']}>
        {rich ? (
          editor
        ) : (
          <TextAreaBase {...field} ref={mergedRef} hideLabel rows={1} maxHeight="composer" appearance="bare" />
        )}
      </div>
      {actions === undefined ? null : (
        <div ref={controls} className={styles['actions']}>
          {actions}
        </div>
      )}
    </div>
  );
}
