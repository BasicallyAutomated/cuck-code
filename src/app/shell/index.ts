/**
 * App shell public surface. The SHELL SLOT API (ShellSidebar, ShellHeader, useShellLayout) is frozen: the
 * chat slice and every page depend on it. Everything else here is for pages built on the shell (ShellPage
 * for pages that scroll as a whole; pages with their own scroller use ShellHeader directly).
 */
export { ShellSidebar, type ShellSidebarProps } from './ShellSidebar.tsx';
export { ShellHeader, type ShellHeaderBack, type ShellHeaderProps } from './ShellHeader.tsx';
export { ShellPage, type ShellPageProps } from './ShellPage.tsx';
export { useShellLayout, type ShellLayoutState } from './shell-context.ts';
export { useHideBottomTabs } from './focus-mode.ts';
export type { LayoutClass } from './layout.ts';

// Page building blocks.
export {
  CollectionPage,
  COLLECTION_PAGE_SIZE,
  type CollectionCopy,
  type CollectionPageProps,
} from './CollectionPage.tsx';
export { CollectionFooter, type CollectionFooterProps } from './CollectionFooter.tsx';
export { useCollectionPaging, type CollectionFooterState, type CollectionPaging } from './collection-paging.ts';
export { toApiErrorBody, toAsyncState } from './async-state.ts';
export {
  formatCalendarDate,
  formatCount,
  formatDate,
  formatDateTime,
  formatList,
  formatTimeAgo,
  pluralForm,
} from './format.ts';
export { useShortcutRegistry } from './shortcuts.ts';
export {
  isTyping,
  SEQUENCE_MS,
  useShortcutSet,
  type ShortcutSetEntry,
  type ShortcutSetOptions,
} from './shortcut-set.ts';
export { PageFallback } from './PageFallback.tsx';
