/**
 * DragCellBase — one cell of a grid whose content a mouse or pen drags (FolderGrid's cards): a list item that hears
 * the pointer and can swallow the click that ends a drag. It adds no focus, role or keyboard of its own: the content
 * inside it (a card's buttons) keeps its own, and the composite gives a keyboard way to every move (its caller's Move
 * to… menu item). The composite owns the drag; this primitive only renders the element.
 *
 * Internal to packages/ui/src (it takes className for the composite's look; public props never do).
 */
import type { MouseEvent, PointerEvent, ReactNode } from 'react';

export interface DragCellBaseProps {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  /** `data-folder-grid-item`: the composite finds the held card by it. */
  readonly itemId: string;
  readonly onPointerDown: (event: PointerEvent<HTMLLIElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLLIElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLLIElement>) => void;
  readonly onPointerCancel: (event: PointerEvent<HTMLLIElement>) => void;
  readonly onLostPointerCapture: (event: PointerEvent<HTMLLIElement>) => void;
  /** Runs before the content's own click handlers (capture): the end of a drag stops the click there. */
  readonly onClickCapture: (event: MouseEvent<HTMLLIElement>) => void;
}

export function DragCellBase({ children, className, itemId, ...handlers }: DragCellBaseProps) {
  return (
    <li className={className} data-folder-grid-item={itemId} {...handlers}>
      {children}
    </li>
  );
}
