/**
 * Where focus was inside a row, as a path of child positions from the article: a row Virtuoso drops and mounts
 * again (tall rows at 200% text) gets focus back on the same control ("Hide again" after "Show anyway"), not
 * only on the article, when the re-mounted row has the same shape.
 */

/** The child positions from `root` down to `target`; null when `target` is not inside `root` (or is `root`). */
export function focusPathOf(root: Element, target: Element | null): readonly number[] | null {
  if (target === null || target === root || !root.contains(target)) return null;
  const path: number[] = [];
  let node: Element = target;
  while (node !== root) {
    const parent = node.parentElement;
    if (parent === null) return null;
    path.unshift(Array.from(parent.children).indexOf(node));
    node = parent;
  }
  return path;
}

/**
 * The element at `path` under `root`, when it can take focus there (a button, a link, a field, or anything with a
 * tabindex, and not inside an inert subtree); null otherwise.
 */
export function focusTargetAt(root: Element, path: readonly number[] | null): HTMLElement | null {
  if (path === null) return null;
  let node: Element | undefined = root;
  for (const at of path) {
    node = node.children[at];
    if (node === undefined) return null;
  }
  if (!(node instanceof HTMLElement) || node.closest('[inert]') !== null) return null;
  const focusable =
    node.tabIndex >= 0 || node.matches('button, a[href], input, select, textarea, [contenteditable="true"]');
  return focusable && !node.matches(':disabled') ? node : null;
}
