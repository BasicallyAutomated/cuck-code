/** Finding a TourAnchor's element (Tour, and the app's tour host waiting for a step's anchor to render). */

export const TOUR_ANCHOR_ATTRIBUTE = 'data-tour-anchor';

/** The element a step points at: the anchor's first rendered child (the wrapper itself has no box). */
export function findTourAnchor(id: string, root: ParentNode = document): HTMLElement | null {
  const wrapper = root.querySelector(`[${TOUR_ANCHOR_ATTRIBUTE}="${CSS.escape(id)}"]`);
  const target = wrapper?.firstElementChild;
  if (!(target instanceof HTMLElement)) return null;
  // Present but not rendered (hidden on this layout): not a place to point at.
  // (`checkVisibility` is missing in some test DOMs: there, present counts as rendered.)
  const rendered = typeof target.checkVisibility === 'function' ? target.checkVisibility() : true;
  return rendered ? target : null;
}
