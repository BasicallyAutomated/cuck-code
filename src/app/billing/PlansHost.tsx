/**
 * Mounted by the shell (ShellServices, capability `billing.enabled`): the plans dialog (its own lazy chunk) the
 * first time `?plans` is in the URL, kept mounted after for its exit motion; and the return from the payment
 * provider's hosted checkout (`?checkout=success|cancel`): a toast, billing refetched, the param dropped.
 */
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { t } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { track } from '../analytics/track.ts';
import { CHECKOUT_PARAM, usePlansDialog } from './plans-dialog.ts';
import { invalidateBilling } from './queries.ts';

const PlansDialog = lazy(() => import('./PlansDialog.tsx').then((module) => ({ default: module.PlansDialog })));

function useCheckoutReturn(): void {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const outcome = new URLSearchParams(location.search).get(CHECKOUT_PARAM);
  useEffect(() => {
    if (outcome !== 'success' && outcome !== 'cancel') return;
    void invalidateBilling(queryClient);
    toast.show(
      outcome === 'success'
        ? { tone: 'success', title: t('billing.plans.done.returned') }
        : { title: t('billing.plans.done.cancelled') },
    );
    const params = new URLSearchParams(location.search);
    params.delete(CHECKOUT_PARAM);
    const search = params.toString();
    void navigate({ pathname: location.pathname, search: search === '' ? '' : `?${search}` }, { replace: true });
  }, [outcome, queryClient, toast, navigate, location.pathname, location.search]);
}

export function PlansHost() {
  const dialog = usePlansDialog();
  const [mounted, setMounted] = useState(dialog.open);
  useCheckoutReturn();
  useEffect(() => {
    if (dialog.open) track('plans_viewed', { reason: dialog.reason === '' ? 'none' : dialog.reason });
  }, [dialog.open, dialog.reason]);
  if (dialog.open && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <PlansDialog open={dialog.open} reason={dialog.reason} onClose={dialog.close} />
    </Suspense>
  );
}
