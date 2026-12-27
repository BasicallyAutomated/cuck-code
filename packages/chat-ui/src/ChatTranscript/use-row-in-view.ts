/**
 * Whether one row of a transcript is on screen (the row a "Jump to your last message" button goes to: it shows only
 * while that row is out of view). The row's article is found by its key wherever it mounts (the engine mounts and
 * unmounts rows as the view moves) and watched by an IntersectionObserver with the page as its root: the scroller's
 * clipping counts, so a row scrolled out of the transcript is out of view. A row not mounted is out of view.
 */
import { useEffect, useState, type RefObject } from 'react';

export function useRowInView(box: RefObject<HTMLElement | null>, rowKey: string | null): boolean {
  // What the observers last said, for which row (a row not watched yet counts as on screen: no button flashes).
  const [seen, setSeen] = useState<{ readonly key: string; readonly inView: boolean } | null>(null);
  useEffect(() => {
    const root = box.current;
    if (
      root === null ||
      rowKey === null ||
      typeof IntersectionObserver === 'undefined' ||
      typeof MutationObserver === 'undefined'
    )
      return undefined;
    const setInView = (inView: boolean): void => {
      setSeen({ key: rowKey, inView });
    };
    let watched: Element | null = null;
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.target === watched) setInView(entry.isIntersecting);
    });
    const find = (): void => {
      const row = [...root.querySelectorAll<HTMLElement>('[data-key]')].find((one) => one.dataset['key'] === rowKey);
      if (row === watched) return;
      if (watched !== null) io.unobserve(watched);
      watched = row ?? null;
      if (row === undefined) setInView(false);
      else io.observe(row);
    };
    // Rows mount and unmount as the view moves: look once per frame of changes (the first look in the first frame).
    let frame: number | null = requestAnimationFrame(() => {
      frame = null;
      find();
    });
    const mo = new MutationObserver(() => {
      frame ??= requestAnimationFrame(() => {
        frame = null;
        find();
      });
    });
    mo.observe(root, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [box, rowKey]);
  return seen?.key !== rowKey ? true : seen.inView;
}
