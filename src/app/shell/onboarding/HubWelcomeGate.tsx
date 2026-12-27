/**
 * The welcome inside AutoHUB (accounts phase 4a, 2026-12-04; capability `code.localMode`): while the engine says
 * the AutoHUB person on this page has no account here yet (`GET /v1/auth/hub-welcome`), the welcome
 * (./HubWelcomeScreen.tsx, loaded only then, with its copy) stands instead of the app. Every other request of such a
 * hub viewer is refused (401 `hub-welcome-required`), so it also stands instead of the app's sign-in state: it sits
 * outside src/app/server-access/ServerAccessGate.tsx (./SignInGates.tsx).
 *
 * On the hosted page (the hub build, `Platform.hub`) the app waits for that one answer: its loading and error states
 * are the welcome's, so a person new here never sees every panel refused first. Anywhere else the engine answers
 * "nothing to welcome", so the app shows at once and only an answer that says otherwise replaces it. An answer that
 * fails lets the app through when it is an engine without the endpoint (404) or a sign-in that ended (the access gate
 * says so); on the hosted page anything else is the welcome's error, with Retry.
 *
 * A choice that succeeds answers the person's session: it fills the session query, marks the welcome done and fetches
 * again whatever was refused meanwhile, so the app opens as them without a reload.
 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, type ReactNode } from 'react';
import type { Session } from '../../../api/contract/index.ts';
import { hubWelcomeCopyPart } from '../../../copy/en/parts.ts';
import { loadCopy } from '../../../copy/index.ts';
import type { AsyncState } from '@cuckcode/ui';
import { accessProblemOf } from '../../server-access/server-access.ts';
import { useServices } from '../../services.ts';
import { LOCAL_PERSON_QUERY_KEY } from '../account/local-person.ts';
import { toApiErrorBody } from '../async-state.ts';
import { HUB_WELCOME_QUERY_KEY, type DueHubWelcome } from './hub-welcome-query.ts';

const HubWelcome = lazy(() =>
  loadCopy(hubWelcomeCopyPart)
    .then(() => import('./HubWelcomeScreen.tsx'))
    .then((module) => ({ default: module.HubWelcome })),
);

/** Fetches again every query that failed (refused while the page was nobody's). */
const refetchFailed = (queryClient: QueryClient): void => {
  void queryClient.refetchQueries({ predicate: (query) => query.state.status === 'error' });
};

/** A failure that is not the welcome's to show: an engine without the endpoint, or a sign-in that ended. */
const passesThrough = (error: unknown): boolean =>
  accessProblemOf(error) !== null || toApiErrorBody(error).code === 'not_found';

export function HubWelcomeGate({ children }: { readonly children: ReactNode }) {
  const { api, platform } = useServices();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: HUB_WELCOME_QUERY_KEY,
    queryFn: ({ signal }) => api.getHubWelcome({ signal }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  // Asked again after a refused choice: someone may already be this person here (then the app opens as them).
  const recheck = useCallback(() => {
    void refetch().then((result) => {
      if (result.data?.required === false) refetchFailed(queryClient);
    });
  }, [refetch, queryClient]);
  const done = useCallback(
    (session: Session) => {
      queryClient.setQueryData(LOCAL_PERSON_QUERY_KEY, session.user);
      queryClient.setQueryData(HUB_WELCOME_QUERY_KEY, { required: false });
      refetchFailed(queryClient);
    },
    [queryClient],
  );

  const { data } = query;
  let state: AsyncState<DueHubWelcome>;
  if (data?.required === true) state = { status: 'success', data };
  else if (data !== undefined || platform.hub === undefined) return children;
  else if (query.status === 'error') {
    if (passesThrough(query.error)) return children;
    state = { status: 'error', error: toApiErrorBody(query.error), retry };
  } else state = { status: 'loading' };
  return (
    <Suspense fallback={null}>
      <HubWelcome state={state} onDone={done} onRecheck={recheck} />
    </Suspense>
  );
}
