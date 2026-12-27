/**
 * Starts a watchdog from its configuration with its own alert outbox. `main.ts` is this plus signals; the self-deploy
 * verify starts the same thing with one rule weakened (`Watchdog`).
 */
import { AlertOutbox } from '../src/alerts/outbox.ts';
import { readSecretFile } from '../src/config.ts';
import { dockerEngine } from '../src/engine.ts';
import { fetchGet } from '../src/health.ts';
import type { WatchdogConfig } from './config.ts';
import { Watchdog } from './watchdog.ts';

export function startWatchdog(
  config: WatchdogConfig,
  log: (line: string) => void,
  overrides: { readonly Watchdog?: typeof Watchdog } = {},
): { readonly watchdog: Watchdog; stop(): Promise<void> } {
  // The rollback command is the operator's argv with no shell; `{targetId}` and `{jobId}` are its only placeholders.
  const engine = dockerEngine();
  const holder: { outbox: AlertOutbox | null } = { outbox: null };
  const Kind = overrides.Watchdog ?? Watchdog;
  const watchdog = new Kind({
    config,
    secret: readSecretFile(config.runner.secretFile),
    http: fetchGet,
    run: (command, vars) => engine.run(command, vars),
    alerts: {
      raise: (alert) => {
        holder.outbox?.raise(alert);
      },
    },
    log,
  });
  const outbox = new AlertOutbox(watchdog.db, config.alerts, log);
  holder.outbox = outbox;
  outbox.start();
  watchdog.start();
  log(`watchdog ${config.watchdogId} watching ${config.runner.url} every ${String(config.pollMs)} ms`);
  return {
    watchdog,
    async stop() {
      watchdog.stop();
      outbox.stop();
      await watchdog.idle();
      await outbox.settled();
      watchdog.close();
    },
  };
}
