/** VisuallyHidden — text for assistive technology only (the class is shared with FieldBase, Kbd, Announcer). */
import type { VisuallyHiddenProps } from '../types.ts';
import { FieldLabel } from '../primitives/FieldBase.tsx';
import hidden from '../primitives/visually-hidden.module.css';

export function VisuallyHidden({ children, as = 'span', id }: VisuallyHiddenProps) {
  const className = hidden['visually-hidden'];
  // <label> is a form element: only the FieldBase primitive renders it.
  if (as === 'label') {
    return (
      <FieldLabel id={id} className={className}>
        {children}
      </FieldLabel>
    );
  }
  const Tag = as;
  return (
    <Tag id={id} className={className}>
      {children}
    </Tag>
  );
}
