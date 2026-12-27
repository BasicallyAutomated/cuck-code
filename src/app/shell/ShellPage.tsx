import type { ReactNode } from 'react';
import { ScrollArea } from '@cuckcode/ui';
import styles from './page.module.css';
import { ShellHeader, type ShellHeaderProps } from './ShellHeader.tsx';

export interface ShellPageProps extends ShellHeaderProps {
  readonly children: ReactNode;
}

/**
 * A page that scrolls as a whole: ShellHeader (sticky) + content in one keyboard-scrollable region named
 * after the page. The h1 RouteFocus lands on is INSIDE the scroller, so Page Down / arrows scroll the page
 * right away, and the region is a tab stop for pages whose content has nothing focusable (axe
 * `scrollable-region-focusable`). The header is sticky, so the scroller keeps focus scrolled into view below
 * it (`stickyHeader`: WCAG 2.4.11 Focus Not Obscured). Pages that manage their own scrolling (the chat
 * timeline) use ShellHeader directly instead.
 */
export function ShellPage({ children, ...header }: ShellPageProps) {
  return (
    <div className={styles['page']}>
      <ScrollArea label={header.title} focusable stickyHeader>
        <ShellHeader {...header} />
        {children}
      </ScrollArea>
    </div>
  );
}
