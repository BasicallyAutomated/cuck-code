import { use, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CopyText } from '../../copy/index.ts';
import { ShellSlotsContext } from './shell-context.ts';

export interface ShellSidebarProps {
  /** Accessible name of the sidebar region (expanded column) and the drawer's title (medium/compact). */
  readonly label: CopyText;
  readonly children: ReactNode;
}

/**
 * Registers sidebar content for the current page. The shell decides where it appears — the sidebar column
 * on expanded layouts, a modal drawer on medium/compact — so this renders nothing in place.
 *
 * The content is portalled, so it stays in the page's React tree: it sees the page's providers, and
 * re-renders of the page never re-render the shell. Outside an AppShell it renders nothing.
 */
export function ShellSidebar({ label, children }: ShellSidebarProps) {
  const slots = use(ShellSlotsContext);
  // Layout effect: the column/toggle appear in the same frame as the page, never one paint later.
  useLayoutEffect(() => slots?.registerSidebar(label), [slots, label]);
  return slots ? createPortal(children, slots.sidebarHost) : null;
}
