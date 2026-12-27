/**
 * Scrolls a row the rest of the way into its scroller when it is cut off at either edge (a 1 px tolerance absorbs
 * sub-pixel row heights). The virtualized lists call it once a keyboard move has settled. Virtuoso's scrollIntoView
 * decides from the scrollTop it last observed, and under a held arrow key on a busy page that lags the real one: it
 * judged a row 8 px past the bottom edge to be in view, scrolled nothing, and the focused row stayed cut off
 * (WebKit and Firefox, cross-browser T3). The scroll is the DOM's own, so it lands where the row really is.
 */
export function revealClippedRow(row: HTMLElement): void {
  const scroller = row.closest<HTMLElement>('[data-ui="scroll-area"]');
  if (scroller === null) return;
  const box = row.getBoundingClientRect();
  const top = scroller.getBoundingClientRect().top + scroller.clientTop;
  const bottom = top + scroller.clientHeight;
  if (box.top < top - 1) scroller.scrollTop -= top - box.top;
  else if (box.bottom > bottom + 1) scroller.scrollTop += box.bottom - bottom;
}
