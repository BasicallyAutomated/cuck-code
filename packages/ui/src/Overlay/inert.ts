/**
 * Inert background for intrusive overlays (Modal): while one is open, everything that was on the page when it
 * opened becomes `inert` (not focusable, not clickable, gone from the accessibility tree and find-in-page), except
 * the modal's own portal and the live regions (descending into an element that holds one, so the announcer keeps
 * speaking). Overlays opened FROM the modal (a popout in its form, a confirmation) portal in later and stay usable.
 * Base UI already traps focus and hides the rest with aria-hidden; inert makes the page truly unreachable, as the
 * WAI-ARIA modal dialog pattern intends. The popup mounts in a portal a frame later, so the marking waits a frame;
 * the attribute comes off in the layout effect's cleanup, before Base UI hands focus back to the opener.
 */
import { useLayoutEffect, type RefObject } from 'react';

function collect(root: Element, keep: Element, into: Element[]): void {
  for (const child of root.children) {
    if (child === keep || child.matches('[aria-live],script,style,[inert]')) continue;
    if (child.contains(keep) || child.querySelector('[aria-live]') !== null) collect(child, keep, into);
    else into.push(child);
  }
}

/** Makes the page behind `popup` inert while `active` (and the popup is mounted). */
export function useInertBackground(active: boolean, popup: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    if (!active) return undefined;
    const marked: Element[] = [];
    const frame = requestAnimationFrame(() => {
      let node: Element | null = popup.current;
      const body = node?.ownerDocument.body;
      if (node === null || body === undefined) return;
      while (node.parentElement !== null && node.parentElement !== body) node = node.parentElement;
      collect(body, node, marked);
      for (const element of marked) element.setAttribute('inert', '');
    });
    return () => {
      cancelAnimationFrame(frame);
      for (const element of marked) element.removeAttribute('inert');
    };
  }, [active, popup]);
}
