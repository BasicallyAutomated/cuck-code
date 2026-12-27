/**
 * The person this app acts as. Today that is still one person, the app's admin made at first-run onboarding
 * (accounts plan phase 1, 2026-12-01; more people come in phase 2). The engine answers who that is at
 * `GET /v1/auth/session` (server/features/auth/local.ts › localSession): its id, display name and email. Asked once,
 * kept for the app's life; onboarding fills it from its answer (src/app/shell/onboarding/OnboardingGate.tsx). Code
 * that needs "me" (the account menu, the messenger, calls, tours) reads it here.
 */
import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import type { ApiClient } from '../../../api/index.ts';
import type { SessionUser } from '../../../api/contract/index.ts';
import { useServices } from '../../services.ts';
import { LOCAL_PERSON_QUERY_KEY } from './admins-only.ts';

export type LocalPerson = SessionUser;

/** Its key lives with what reads it outside React (./admins-only.ts › askerIsAdmin). */
export { LOCAL_PERSON_QUERY_KEY };

/** The query that answers the local person (null when the engine answers no session at all). */
export const localPersonQuery = (api: ApiClient) =>
  ({
    queryKey: LOCAL_PERSON_QUERY_KEY,
    queryFn: async ({ signal }: { readonly signal: AbortSignal }): Promise<LocalPerson | null> =>
      (await api.getSession({ signal }))?.user ?? null,
    staleTime: Number.POSITIVE_INFINITY,
  }) as const;

export function useLocalPerson(): UseQueryResult<LocalPerson | null> {
  const { api } = useServices();
  return useQuery(localPersonQuery(api));
}

/** The local person's id, for code outside React (the messenger and the calls controller); null when unknown. */
export function localPersonId(api: ApiClient, queryClient: QueryClient): Promise<string | null> {
  return queryClient.query(localPersonQuery(api)).then(
    (person) => person?.id ?? null,
    () => null,
  );
}

/** Up to two initials from a display name (first and last word), for a picture's fallback. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const first = words[0];
  const last = words.length > 1 ? words.at(-1) : undefined;
  return [first, last].map((word) => (word === undefined ? '' : (Array.from(word)[0] ?? ''))).join('');
}
