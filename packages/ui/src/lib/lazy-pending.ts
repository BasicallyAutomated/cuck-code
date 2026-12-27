/**
 * Spread on what stands in for a lazily loaded part (an engine's chunk, a scene's art, a parsed document) while it is
 * on its way, by every such part of the library: `[data-lazy-pending]` finds what a page has still to load, so a
 * screenshot, a contrast check or a count of elements can wait for the page it means (tests/e2e/gallery/open.ts).
 * A module of its own: the entry's components (the mascot, the filter bar) spread it without pulling in the loader.
 */
export const LAZY_PENDING = { 'data-lazy-pending': '' } as const;
