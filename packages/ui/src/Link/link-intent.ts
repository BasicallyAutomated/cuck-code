/**
 * The link intent channel: UiProvider's `linkIntent` (the app's prefetcher, src/app/prefetch) reaches every
 * in-app link through this context, so the library stays free of what an intent means. Without one (isolated
 * tests, the boot error path, a switched-off PREFETCH.intent) links carry no handlers at all.
 */
import { createContext, useEffect, useMemo } from 'react';
import type { LinkIntent, LinkIntentHandlers } from '../types.ts';

export const LinkIntentContext = createContext<LinkIntent | null>(null);

export type LinkIntentEvents = Partial<Omit<LinkIntentHandlers, 'cancel'>>;

const NONE: { readonly events: LinkIntentEvents; readonly cancel: () => void } = {
  events: {},
  cancel: () => undefined,
};

/**
 * The handlers `intent` makes for `to` (a link's path; a row's key for VirtualList's `rowIntent`; a record's key for
 * an `openIntent`), once per value, cancelled when it changes or unmounts. None without an intent.
 */
export function useIntentHandlers(intent: LinkIntent | null | undefined, to: string): LinkIntentEvents {
  const { events, cancel } = useMemo(() => {
    if (intent == null) return NONE;
    const { cancel: stop, ...handlers } = intent.handlersFor(to);
    return { events: handlers, cancel: stop };
  }, [intent, to]);
  useEffect(() => cancel, [cancel]);
  return events;
}
