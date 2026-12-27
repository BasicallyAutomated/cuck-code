/**
 * Whether the server this app works on still lets it in (capability `code.localMode`). A desktop window linked to a
 * server reaches it through the relay (server/core/remote/relay.ts), and a browser on the LAN page through its
 * gateway (server/core/lan/gateway.ts). When either refuses, every request fails the same way, and every panel used
 * to show "The service is temporarily unavailable." (2026-11-23). The worker reads those answers as `signed_out` or
 * `certificate_changed` (src/api/worker/access-errors.ts); this watches every query and mutation for them, so the
 * shell can show one sign-in state instead (./ServerAccessGate.tsx). Once seen, the problem stands until the page
 * reloads: signing in again reloads it. On the hub page (the hub build) signing in again is the hub renewing its own
 * sign-in, which clears the problem without a reload (`useServerAccessState`).
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { toApiErrorBody } from '../shell/async-state.ts';

/** What the server refused: this window's (or page's) sign-in, or the certificate it presented. */
export type ServerAccessProblem = 'signed-out' | 'certificate-changed';

/** The problem a failed request shows, or null for any other failure. */
export function accessProblemOf(error: unknown): ServerAccessProblem | null {
  if (error === null || error === undefined) return null;
  switch (toApiErrorBody(error).code) {
    case 'signed_out':
      return 'signed-out';
    case 'certificate_changed':
      return 'certificate-changed';
    default:
      return null;
  }
}

/** Calls `onProblem` for every query or mutation that fails with an access problem; answers the unsubscribe. */
export function watchServerAccess(client: QueryClient, onProblem: (problem: ServerAccessProblem) => void): () => void {
  const seen = (error: unknown) => {
    const problem = accessProblemOf(error);
    if (problem !== null) onProblem(problem);
  };
  const queries = client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'error') seen(event.action.error);
  });
  const mutations = client.getMutationCache().subscribe((event) => {
    if (event.type === 'updated' && event.mutation.state.status === 'error') seen(event.mutation.state.error);
  });
  // A failure from before this mounted (the first page's queries) counts too.
  for (const query of client.getQueryCache().getAll()) seen(query.state.error);
  return () => {
    queries();
    mutations();
  };
}

/** The access problem seen so far (null: none). A changed certificate outranks a sign-out (nothing is sent then). */
export function useServerAccessProblem(): ServerAccessProblem | null {
  return useServerAccessState().problem;
}

/**
 * The access problem seen so far, and `clear`: the hub page (src/platform/hub.ts) renews its sign-in without a reload,
 * so once the hub says it did, the problem is set aside and every failed query is fetched again.
 */
export function useServerAccessState(): { readonly problem: ServerAccessProblem | null; readonly clear: () => void } {
  const client = useQueryClient();
  const [problem, setProblem] = useState<ServerAccessProblem | null>(null);
  useEffect(
    () =>
      watchServerAccess(client, (next) => {
        setProblem((current) => (current === 'certificate-changed' ? current : next));
      }),
    [client],
  );
  const clear = useCallback(() => {
    setProblem(null);
    void client.refetchQueries({ predicate: (query) => query.state.status === 'error' });
  }, [client]);
  return { problem, clear };
}
