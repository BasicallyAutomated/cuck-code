/**
 * DraggableBase — the focusable, pick-up-able item of a board or a sortable list (KanbanBoard's cards): a `div` with
 * `role="button"` (not a native button, so its content may be any layout) that takes part in a roving tab order
 * and carries its drag-and-drop instructions as its description (WAI-ARIA APG drag-and-drop guidance). The
 * composite owns the keyboard model and the pointer drag; this primitive only renders the element.
 *
 * Internal to packages/ui/src (it takes className for the composite's look; public props never do).
 */
import type { FocusEvent, KeyboardEvent, MouseEvent, PointerEvent, ReactNode, Ref } from 'react';

export interface DraggableBaseProps {
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLDivElement>;
  /** 0 for the composite's one tab stop, -1 for the rest. */
  readonly tabIndex: 0 | -1;
  /** What the item is ("card"). */
  readonly roleDescription: string;
  /** The id of the visually hidden instructions. */
  readonly describedBy: string;
  readonly className?: string | undefined;
  /** `data-kanban-item`: the composite finds items under the pointer by it. */
  readonly itemId: string;
  /** `data-ui` stamp of the composite's item (`kanban-card`). */
  readonly 'data-ui': string;
  readonly onFocus?: (event: FocusEvent<HTMLDivElement>) => void;
  readonly onBlur?: (event: FocusEvent<HTMLDivElement>) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly onClick?: (event: MouseEvent<HTMLDivElement>) => void;
  readonly onPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  readonly onPointerMove?: (event: PointerEvent<HTMLDivElement>) => void;
  readonly onPointerUp?: (event: PointerEvent<HTMLDivElement>) => void;
  readonly onPointerCancel?: (event: PointerEvent<HTMLDivElement>) => void;
}

export function DraggableBase({
  children,
  ref,
  tabIndex,
  roleDescription,
  describedBy,
  className,
  itemId,
  'data-ui': dataUi,
  ...handlers
}: DraggableBaseProps) {
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={tabIndex}
      aria-roledescription={roleDescription}
      aria-describedby={describedBy}
      className={className}
      data-kanban-item={itemId}
      data-ui={dataUi}
      {...handlers}
    >
      {children}
    </div>
  );
}
