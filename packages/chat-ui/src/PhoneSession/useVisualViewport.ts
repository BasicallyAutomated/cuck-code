/**
 * The phone's keyboard never covers the composer (§ Phones in portrait): the view is never taller than what the
 * visual viewport shows below its own top edge. `visualViewport` shrinks when the on-screen keyboard opens, so the
 * view's bottom (the composer, the tab bar) rides above it. Without `visualViewport` (old engines) the view keeps
 * its container's height.
 */
import { useEffect, useState, type RefObject } from 'react';

/** How many pixels the visual viewport shows below `element`'s top edge, or null without a visual viewport. */
export function useVisibleBlock(element: RefObject<HTMLElement | null>): number | null {
  const [block, setBlock] = useState<number | null>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (viewport === null) return undefined;
    const update = (): void => {
      const top = element.current?.getBoundingClientRect().top ?? 0;
      setBlock(Math.max(0, Math.round(viewport.height + viewport.offsetTop - Math.max(top, 0))));
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [element]);
  return block;
}

/** Whether the keyboard is (probably) open: the visual viewport is much shorter than the layout viewport. */
export function keyboardOpen(): boolean {
  const viewport = window.visualViewport;
  return viewport !== null && window.innerHeight - viewport.height > 120;
}
