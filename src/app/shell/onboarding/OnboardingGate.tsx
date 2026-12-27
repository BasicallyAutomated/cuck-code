/**
 * First-run onboarding (accounts plan, phase 1; capability `code.localMode`): while the engine says its admin account
 * does not exist yet (`GET /v1/auth/onboarding`), the onboarding screens (./OnboardingScreen.tsx, loaded only then)
 * stand instead of the app, as "Update required" does. Any door may onboard (2026-12-01: the desktop window,
 * the LAN page and the AutoHUB hosted page); the first to finish becomes the admin, and a later attempt is told so.
 *
 * While the answer is on its way, and when it fails (an older engine without the endpoint, a dropped link), the app
 * shows as before: the gate never holds a set-up machine back, and the shell's own states say what went wrong.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, type ReactNode } from 'react';
import { useServices } from '../../services.ts';

const ONBOARDING_QUERY_KEY = ['auth', 'onboarding'] as const;

const Onboarding = lazy(() => import('./OnboardingScreen.tsx').then((module) => ({ default: module.Onboarding })));

export function OnboardingGate({ children }: { readonly children: ReactNode }) {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ONBOARDING_QUERY_KEY,
    queryFn: ({ signal }) => api.getOnboarding({ signal }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (query.data?.required !== true) return children;
  return (
    <Suspense fallback={null}>
      <Onboarding
        onOpen={() => {
          queryClient.setQueryData(ONBOARDING_QUERY_KEY, { required: false });
        }}
      />
    </Suspense>
  );
}
