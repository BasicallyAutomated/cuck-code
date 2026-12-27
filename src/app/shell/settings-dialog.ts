/**
 * The settings dialog's state lives in the URL (`?settings`, SETTINGS_PARAM), over whatever page is showing: a link
 * or a reload reopens it, and Back closes it like any overlay on a phone. The value is the dialog's address
 * (src/features/settings/settings-groups.ts): empty for its start, `<group>`, or `<group>/<section>`.
 *
 * Opening from the app pushes a history entry (marked in its state), so closing pops it; a dialog that arrived with
 * the URL closes by replacing the URL without the param. On a phone each group page is a pushed entry of its own
 * (`settingsDepth` counts them), so Back walks group → list → closed, and Close pops them all at once. Where the
 * navigation sits beside the groups, moving between them replaces the entry (Back still closes the dialog).
 */
import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { loadSettingsDialog } from '../../features/settings/feature.ts';
import { SETTINGS_PARAM } from '../routes.ts';

const OPENED_IN_APP = 'settingsOpenedInApp';
const DEPTH = 'settingsDepth';

export interface SettingsDialogControl {
  readonly open: boolean;
  /** The `?settings` value: '' at the dialog's start (and while it is closed). */
  readonly address: string;
  /**
   * Opens the dialog (at `address`, default its start). Anything that is not a string opens the start, so `show`
   * can be handed straight to a menu item or a button, which call it with their event.
   */
  readonly show: (address?: string) => void;
  readonly close: () => void;
  /** Moves the open dialog to `address`: a new history entry (`push`, a phone's page) or in place (`replace`). */
  readonly go: (address: string, how: 'push' | 'replace') => void;
  /** One page back inside the dialog: the entry before when this one was pushed in it, else its start. */
  readonly back: () => void;
}

/** Fetches the dialog's code ahead of its first open (the profile menu calls it when it opens). */
export function prefetchSettingsDialog(): void {
  loadSettingsDialog().catch(() => undefined);
}

function withParam(search: string, value: string | null): string {
  const params = new URLSearchParams(search);
  if (value === null) params.delete(SETTINGS_PARAM);
  else params.set(SETTINGS_PARAM, value);
  const query = params
    .toString()
    // `?settings` reads better without the empty value, and `ai/workbench-myAccounts` with its slash.
    .replace(new RegExp(`(^|&)${SETTINGS_PARAM}=(?=&|$)`), `$1${SETTINGS_PARAM}`)
    .replace(
      new RegExp(`(^|&)(${SETTINGS_PARAM}=[^&]*)`),
      (_match, lead: string, pair: string) => `${lead}${pair.replaceAll('%2F', '/')}`,
    );
  return query === '' ? '' : `?${query}`;
}

const stateRecord = (state: unknown): Readonly<Record<string, unknown>> =>
  typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {};

const depthOf = (state: Readonly<Record<string, unknown>>): number => {
  const depth = state[DEPTH];
  return typeof depth === 'number' && Number.isInteger(depth) && depth > 0 ? depth : 0;
};

export function useSettingsDialog(): SettingsDialogControl {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const open = params.has(SETTINGS_PARAM);
  const address = params.get(SETTINGS_PARAM) ?? '';
  const state = stateRecord(location.state);
  const openedInApp = state[OPENED_IN_APP] === true;
  const depth = depthOf(state);

  const show = useCallback(
    (requested?: unknown) => {
      if (open) return;
      const to = typeof requested === 'string' ? requested : '';
      void navigate(
        { pathname: location.pathname, search: withParam(location.search, to), hash: location.hash },
        { state: { ...stateRecord(location.state), [OPENED_IN_APP]: true, [DEPTH]: 0 } },
      );
    },
    [open, navigate, location],
  );

  const go = useCallback(
    (to: string, how: 'push' | 'replace') => {
      if (!open) return;
      const current = stateRecord(location.state);
      void navigate(
        { pathname: location.pathname, search: withParam(location.search, to), hash: location.hash },
        how === 'push' ? { state: { ...current, [DEPTH]: depthOf(current) + 1 } } : { replace: true, state: current },
      );
    },
    [open, navigate, location],
  );

  const back = useCallback(() => {
    if (!open) return;
    if (depth > 0) {
      void navigate(-1);
      return;
    }
    void navigate(
      { pathname: location.pathname, search: withParam(location.search, ''), hash: location.hash },
      { replace: true, state: location.state as unknown },
    );
  }, [open, depth, navigate, location]);

  const close = useCallback(() => {
    if (!open) return;
    if (openedInApp) {
      void navigate(-(depth + 1));
      return;
    }
    const rest = Object.fromEntries(Object.entries(stateRecord(location.state)).filter(([key]) => key !== DEPTH));
    void navigate(
      { pathname: location.pathname, search: withParam(location.search, null), hash: location.hash },
      { replace: true, state: rest },
    );
  }, [open, openedInApp, depth, navigate, location]);

  return useMemo(() => ({ open, address, show, close, go, back }), [open, address, show, close, go, back]);
}
