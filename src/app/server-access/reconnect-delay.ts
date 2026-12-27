/**
 * How long to wait before asking the engine again once it did not answer (`engine_unreachable`, a dropped stream):
 * 1, 2, 4, 8 s, then every 10 s; the server's `Retry-After` wins when longer. Shared by the app's banner poll
 * (./engine-reconnect.ts) and a running reply reconnecting to its run (src/features/code/state/agent.ts). Pure.
 */

/** The poll's waits: 1, 2, 4, 8 s, then 10 s (`retryAfterMs`, the server's `Retry-After`, when longer). */
export function reconnectDelayMs(attempt: number, retryAfterMs?: number): number {
  const base = Math.min(1000 * 2 ** attempt, 10_000);
  return Math.max(base, retryAfterMs ?? 0);
}
