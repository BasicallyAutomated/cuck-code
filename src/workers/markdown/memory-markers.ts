/**
 * Memory citation markers, worker only: a reply cites the notes it used as `[m:ID]` (the memory engine's
 * `citationMarker`, packages/memory/src/usage.ts), and the engine reads them back for its usage feedback. They are
 * for the engine, never for the person: every rendered reply drops them, an unfinished one at the end of streaming
 * text included (overnight 2026-11-19: replies read "periwinkle-42 [m:b0d32511-…]").
 *
 * Runs after sanitizing; it only removes text, and never inside code or preformatted text.
 */
import type { Element, Root, RootContent } from 'hast';

const MARKERS = /[ \t]?\[m:[0-9a-fA-F-]{1,64}\]|[ \t]?\[m:[0-9a-fA-F-]{0,64}$/g;
const SKIP: ReadonlySet<string> = new Set(['code', 'pre']);

/** Drops `[m:ID]` markers from the tree's text (see the module comment). In place. */
export function dropMemoryMarkers(root: Root): void {
  const stack: (Root | Element)[] = [root];
  while (stack.length > 0) {
    const parent = stack.pop();
    if (!parent) break;
    const children = parent.children as RootContent[];
    for (let index = children.length - 1; index >= 0; index--) {
      const child = children[index];
      if (child?.type === 'text') {
        if (!child.value.includes('[m:')) continue;
        const value = child.value.replace(MARKERS, '');
        if (value === '') children.splice(index, 1);
        else child.value = value;
      } else if (child?.type === 'element' && !SKIP.has(child.tagName)) {
        stack.push(child);
      }
    }
  }
}
