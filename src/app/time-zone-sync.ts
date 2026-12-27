/**
 * The person's time zone reaches the server (2026-12-12): while their Settings › time zone was never set (''), the browser's own zone is
 * saved once, so the agents, Claude Code and the app's notes use it (server/core/time-zone.ts). One the person picked
 * is never overwritten; they change it in Settings › General.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { SETTINGS_QUERY_KEY, useSettingsQuery } from './server-settings.ts';
import { useServices } from './services.ts';

/** This browser's IANA time zone, or null where it has none to say. */
export function browserTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone !== '' ? zone : null;
  } catch {
    return null;
  }
}

export function useTimeZoneSync(): void {
  const { api } = useServices();
  const client = useQueryClient();
  const settings = useSettingsQuery();
  const sent = useRef(false);
  const unset = settings.data?.region.timeZone === '';
  useEffect(() => {
    if (!unset || sent.current) return;
    const zone = browserTimeZone();
    if (zone === null) return;
    sent.current = true;
    void api
      .updateSettings({ region: { timeZone: zone } })
      .then((updated) => {
        client.setQueryData(SETTINGS_QUERY_KEY, updated);
      })
      .catch(() => {
        sent.current = false;
      });
  }, [api, client, unset]);
}
