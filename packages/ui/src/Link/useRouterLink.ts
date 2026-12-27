/**
 * In-app navigation for LinkBase: the router's href (basename-aware) and click handler (client-side
 * navigation that still honours modifier-clicks and middle-clicks), and the intent handlers the app's
 * `linkIntent` makes for the destination (./link-intent.ts; spread them on the `<a>`). Used by Link, NavItem and
 * HoverCard — the only modules allowed to know about router links.
 */
import { use, type MouseEvent } from 'react';
import { useRouterClickHandler, useRouterHref } from '../adapters/router.ts';
import type { LinkIntentHandlers, OpenIntent } from '../types.ts';
import { LinkIntentContext, useIntentHandlers } from './link-intent.ts';

export type LinkIntentProps = Omit<LinkIntentHandlers, 'cancel'>;

/** `open`: the link opens a record of the page on screen, so its intent goes to `open` instead of `linkIntent`. */
export function useRouterLink(
  to: string,
  open?: OpenIntent,
): {
  readonly href: string;
  readonly onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Spread on the `<a>`: empty without a `linkIntent` (or an `open` intent). */
  readonly intent: Partial<LinkIntentProps>;
} {
  const linkIntent = use(LinkIntentContext);
  const intent = useIntentHandlers(open === undefined ? linkIntent : open.intent, open === undefined ? to : open.key);
  return { href: useRouterHref(to), onClick: useRouterClickHandler(to), intent };
}
