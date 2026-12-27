/**
 * The element every layout component renders: the `as` tag (landmarks, lists, sections — never interactive
 * elements, by type) with the shared ARIA props. Classes come from the caller; no inline style ever.
 * Built with createElement because the tag is a union: one HTMLElement ref fits every member.
 */
import { createElement } from 'react';
import type { StackProps } from '../types.ts';

interface LayoutElementProps extends StackProps {
  readonly className: string | undefined;
}

export function LayoutElement({
  as = 'div',
  children,
  className,
  id,
  role,
  ref,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-busy': ariaBusy,
}: LayoutElementProps) {
  return createElement(
    as,
    {
      ref,
      id,
      role,
      'aria-label': ariaLabel,
      'aria-labelledby': ariaLabelledBy,
      'aria-busy': ariaBusy,
      className,
    },
    children,
  );
}
