/** Whether a projectless chat's page is small: a phone, or a short page (./chat-options.tsx moves the chat's row behind a sheet there). */
import { useEffect, useState, type RefObject } from 'react';
import { useShellLayout } from '../../../../app/shell/index.ts';

/** A page this many root font sizes tall or less is short (WCAG 1.4.10 reflow sizes, zoomed text). */
const SHORT_PAGE_REM = 30;

/**
 * True on a phone, or while the page is short: under SHORT_PAGE_REM root font sizes tall, so it follows both the window
 * size and the text size (200% text doubles the threshold in pixels).
 */
export function useSmallChatPage(page: RefObject<HTMLElement | null>): boolean {
  const { layout } = useShellLayout();
  const [short, setShort] = useState(false);
  useEffect(() => {
    const element = page.current;
    if (element === null || typeof ResizeObserver === 'undefined') return undefined;
    const update = (): void => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const height = element.getBoundingClientRect().height;
      // 0: not laid out yet (or hidden) — unknown, never "short".
      if (height > 0) setShort(height < SHORT_PAGE_REM * rem);
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => {
      observer.disconnect();
    };
  }, [page]);
  return layout === 'compact' || short;
}
