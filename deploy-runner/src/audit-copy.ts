/**
 * Copies the runner's action log (status-page sign-ins and buttons, API actions, the watchdog's takeovers) into the
 * app's audit once the hub answers. The journal is the record; the copy is at least once (the hub dedups on the
 * runner's id + the action's id), and a hub that is down just leaves the rows for the next pass.
 */
import { RunnerClient } from './client.ts';
import type { Journal } from './journal.ts';

export interface AuditCopyOptions {
  readonly runnerId: string;
  readonly journal: Journal;
  /** The hub's endpoint, reached with the hub client's own secret (it signs its answers the same way). */
  readonly url: string;
  readonly clientId: string;
  readonly secret: string;
  /** The hub's certificate, when it serves its own (tls-pin.ts). */
  readonly tlsPin?: string;
  readonly log: (line: string) => void;
}

export function startAuditCopy(
  options: AuditCopyOptions,
  intervalMs = 15_000,
): { stop(): void; pass(): Promise<number> } {
  const target = new URL(options.url);
  const client = new RunnerClient({
    baseUrl: target.origin,
    clientId: options.clientId,
    secret: options.secret,
    ...(options.tlsPin === undefined ? {} : { tlsPin: options.tlsPin }),
  });
  let running = false;
  const pass = async (): Promise<number> => {
    if (running) return 0;
    running = true;
    let copied = 0;
    try {
      for (;;) {
        const rows = options.journal.uncopiedActions(100);
        if (rows.length === 0) break;
        await client.call('POST', `${target.pathname}${target.search}`, { runnerId: options.runnerId, actions: rows });
        options.journal.markCopied(rows.map((r) => r.id));
        copied += rows.length;
      }
    } catch (error) {
      options.log(
        `audit copy: the hub did not take the actions yet (${error instanceof Error ? error.message : String(error)})`,
      );
    } finally {
      running = false;
    }
    return copied;
  };
  const timer = setInterval(() => void pass(), intervalMs);
  timer.unref();
  void pass();
  return {
    stop: () => {
      clearInterval(timer);
    },
    pass,
  };
}
