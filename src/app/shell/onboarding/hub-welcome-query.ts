/**
 * The welcome inside AutoHUB's one answer (`GET /v1/auth/hub-welcome`), kept for the app's life (./HubWelcomeGate.tsx).
 * Asked again when it may have changed: a refused choice (the address was taken meanwhile, or someone is already
 * linked), and an AutoHUB unlinked in Settings › Sign-in methods (the page's next request is a hub viewer again).
 */
import type { QueryClient } from '@tanstack/react-query';
import type { GetHubWelcomeResult } from '../../../api/contract/index.ts';

export const HUB_WELCOME_QUERY_KEY = ['auth', 'hub-welcome'] as const;

/** The welcome while it is due: who the hub says the page is for. */
export type DueHubWelcome = Extract<GetHubWelcomeResult, { readonly required: true }>;

/** The name the new account takes: the hub's, else the address's local part (as the engine names it). */
export function newAccountName(welcome: DueHubWelcome): string {
  const name = welcome.name.trim();
  if (name !== '' || welcome.email === null) return name;
  return welcome.email.split('@')[0] ?? '';
}

/** Asks the welcome again (the gate shows it, or lets the app through, by the new answer). */
export function recheckHubWelcome(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: HUB_WELCOME_QUERY_KEY });
}
