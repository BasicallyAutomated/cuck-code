/**
 * Focus helpers shared by the shell (RouteFocus, the skip control, drawer focus rescue) and page templates.
 */

/** True when keyboard focus has nowhere meaningful to be: on <body>, or on a node removed from the DOM. */
export function isFocusLost(doc: Document = document): boolean {
  const active = doc.activeElement;
  return active === null || active === doc.body || !active.isConnected;
}

/**
 * Moves focus to the page's `<h1 tabIndex=-1>` inside `main` (every page renders one, in all of its states),
 * or to `main` itself (`tabIndex=-1`) for a page that has not rendered its heading.
 */
export function focusPageHeading(main: HTMLElement): void {
  const heading = main.querySelector<HTMLElement>('h1');
  (heading ?? main).focus({ preventScroll: true });
}
