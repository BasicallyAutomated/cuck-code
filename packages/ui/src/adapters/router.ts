/**
 * The router the kit's links use (A1.11): the kit imports no router. A host with one installs its bindings once,
 * before the kit renders (the app installs react-router's in `src/app/kit-router.ts`; AutoHUB's LLM Chat
 * would bind Next's). With none installed, no link is "in a router" and every in-app link renders as a plain
 * anchor with its `to` as the href, which is also what the kit's components fall back to outside a router.
 *
 * The functions are hooks: they are called unconditionally inside the component that needs them, and an adapter
 * is a fixed set of functions, so the rules of hooks hold.
 */
import type { MouseEvent } from 'react';

export interface RouterAdapter {
  /** Whether the tree is rendered inside the host's router (a link outside one is a plain anchor). */
  useInRouter(): boolean;
  /** The href for an in-app destination (base-path aware). */
  useHref(to: string): string;
  /** The click handler of an in-app anchor: client-side navigation that leaves modifier- and middle-clicks alone. */
  useLinkClickHandler(to: string): (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Navigates to an in-app destination. */
  useNavigate(): (to: string) => void;
}

const NO_ROUTER: RouterAdapter = {
  useInRouter: () => false,
  useHref: (to) => to,
  useLinkClickHandler: () => () => undefined,
  useNavigate: () => () => undefined,
};

let current: RouterAdapter = NO_ROUTER;

/** Installs the host's router bindings. Returns a restore function (tests). */
export function installRouterAdapter(adapter: RouterAdapter): () => void {
  const previous = current;
  current = adapter;
  return () => {
    current = previous;
  };
}

export const useInRouter = (): boolean => current.useInRouter();
export const useRouterHref = (to: string): string => current.useHref(to);
export const useRouterClickHandler = (to: string): ((event: MouseEvent<HTMLAnchorElement>) => void) =>
  current.useLinkClickHandler(to);
export const useRouterNavigate = (): ((to: string) => void) => current.useNavigate();
