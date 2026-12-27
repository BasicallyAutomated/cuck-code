/**
 * KeyGroupBase — a named group (`role="group"`) that handles keys for the controls inside it, for composites whose
 * rows are other library controls (ComposerMenu's rows: switches, a segmented control, buttons) and that add the
 * arrow-key movement of a menu between them. The group itself is never a tab stop; focus stays on the controls,
 * which keep their own keys (the handler only acts on keys they leave alone).
 */
import type { HTMLAttributes, KeyboardEvent, Ref } from 'react';
import type { CopyText } from '../strings/copy-text.ts';

export interface KeyGroupBaseProps extends Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'tabIndex' | 'aria-label'> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly label: CopyText;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

export function KeyGroupBase({ ref, label, ...rest }: KeyGroupBaseProps) {
  return <div {...rest} ref={ref} role="group" aria-label={label} />;
}
