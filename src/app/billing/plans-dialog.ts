/**
 * The plans dialog's open state lives in the URL (`?plans`, or `?plans=<reason>`: a meter id or an entitlement
 * key, which the dialog explains), over whatever page is showing, like the settings dialog: a link or reload
 * reopens it and Back closes it. Opening from the app pushes a history entry; closing pops it.
 *
 * `?checkout=success|cancel` is where the payment provider's hosted checkout sends the user back (the
 * `success_url` / `cancel_url` the backend gives the provider): the host toasts the outcome, refetches billing and
 * drops the param.
 */
import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router';

export const PLANS_PARAM = 'plans';
export const CHECKOUT_PARAM = 'checkout';

const OPENED_IN_APP = 'plansOpenedInApp';

export interface PlansDialogControl {
  readonly open: boolean;
  /** What led here (`messages`, `attachments`, `settings`), or '' when nothing was given. */
  readonly reason: string;
  readonly show: (reason?: string) => void;
  readonly close: () => void;
}

function withParam(search: string, value: string | null): string {
  const params = new URLSearchParams(search);
  if (value === null) params.delete(PLANS_PARAM);
  else params.set(PLANS_PARAM, value);
  const query = params.toString().replace(new RegExp(`(^|&)${PLANS_PARAM}=(?=&|$)`), `$1${PLANS_PARAM}`);
  return query === '' ? '' : `?${query}`;
}

const stateRecord = (state: unknown): Readonly<Record<string, unknown>> =>
  typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {};

export function usePlansDialog(): PlansDialogControl {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const open = params.has(PLANS_PARAM);
  const reason = params.get(PLANS_PARAM) ?? '';
  const openedInApp = stateRecord(location.state)[OPENED_IN_APP] === true;

  const show = useCallback(
    (why = '') => {
      if (open) return;
      void navigate(
        { pathname: location.pathname, search: withParam(location.search, why), hash: location.hash },
        { state: { ...stateRecord(location.state), [OPENED_IN_APP]: true } },
      );
    },
    [open, navigate, location],
  );

  const close = useCallback(() => {
    if (!open) return;
    if (openedInApp) {
      void navigate(-1);
      return;
    }
    void navigate(
      { pathname: location.pathname, search: withParam(location.search, null), hash: location.hash },
      { replace: true, state: location.state as unknown },
    );
  }, [open, openedInApp, navigate, location]);

  return useMemo(() => ({ open, reason, show, close }), [open, reason, show, close]);
}
