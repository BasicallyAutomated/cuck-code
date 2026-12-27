/**
 * The engine not answering (`engine_unreachable`: the relay's or the LAN gateway's `engine-unavailable`, 2026-11-25: the
 * hub restarted and the app's link was half-dead for minutes, every panel said "Projects could not load" until a
 * refresh). Like the sign-out state this watches every query and mutation, but the answer is a small banner and a
 * poll of `GET /v1/status` (1, 2, 4, 8 s, then every 10 s; the server's `Retry-After` wins when longer). When it
 * answers, every failed query is fetched again, which clears the panels' error states.
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiRequestError } from '../../api/client.ts';
import { clientPlatform } from '../lifecycle/status/use-service-status.ts';
import { useServices } from '../services.ts';
import { reconnectDelayMs } from './reconnect-delay.ts';

export { reconnectDelayMs };

function unreachableError(error: unknown): boolean {
  return error instanceof ApiRequestError && error.body.code === 'engine_unreachable';
}

/** Calls `onUnreachable` for every query or mutation failing with `engine_unreachable`; answers the unsubscribe. */
export function watchEngineUnreachable(client: QueryClient, onUnreachable: () => void): () => void {
  const queries = client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'error' && unreachableError(event.action.error))
      onUnreachable();
  });
  for (const query of client.getQueryCache().getAll()) if (unreachableError(query.state.error)) onUnreachable();
  return queries;
}

/** Whether the engine is not answering right now; polls until it does, then fetches every failed query again. */
export function useEngineReconnecting(): boolean {
  const client = useQueryClient();
  const { api, platform } = useServices();
  const [down, setDown] = useState(false);
  useEffect(
    () =>
      watchEngineUnreachable(client, () => {
        setDown(true);
      }),
    [client],
  );
  useEffect(() => {
    if (!down) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (attempt: number, retryAfterMs?: number) => {
      timer = setTimeout(
        () => {
          void api
            .getServiceStatus({ platform: clientPlatform(platform), version: __APP_VERSION__ })
            .then(() => {
              if (stopped) return;
              setDown(false);
              void client.refetchQueries({ predicate: (query) => query.state.status === 'error' });
            })
            .catch((error: unknown) => {
              if (stopped) return;
              poll(attempt + 1, error instanceof ApiRequestError ? error.body.retryAfterMs : undefined);
            });
        },
        reconnectDelayMs(attempt, retryAfterMs),
      );
    };
    poll(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [down, api, platform, client]);
  return down;
}
