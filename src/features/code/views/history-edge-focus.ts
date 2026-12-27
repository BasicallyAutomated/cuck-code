/** Focuses a history edge's control ("Load earlier" or Retry); false when it has none (the session's start is loaded). */
export function focusEdgeControl(edge: HTMLElement | null): boolean {
  const control = edge?.querySelector<HTMLElement>('button');
  if (control === null || control === undefined) return false;
  control.focus({ preventScroll: true });
  return true;
}
