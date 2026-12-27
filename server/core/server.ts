/**
 * The server process: connect, migrate (MIGRATE_ON_START), build the app, listen, run the job worker, and shut down
 * gracefully on SIGTERM/SIGINT: readiness turns 503 first (a load balancer stops sending), the job worker stops
 * claiming and finishes what it runs, in-flight requests complete, then the database closes. Past SHUTDOWN_GRACE_MS the
 * process exits anyway.
 */
import { databaseTarget, type ServerConfig } from './config.ts';
import { buildApp, migrationSources, type BuiltApp } from './app.ts';
import { createDb, type DbHandle } from './db/port.ts';
import { enqueue } from './jobs/queue.ts';
import type { ServerModule } from './module.ts';
import { appSecretDir } from './secrets/app-secret.ts';

const HOUSEKEEPING_MS = 3_600_000;

export interface RunningServer {
  readonly built: BuiltApp;
  /** The storage port: the app folder's SQLite database. */
  readonly database: DbHandle;
  /** `http://host:port`. */
  readonly url: string;
  stop(): Promise<void>;
}

/**
 * Whether a chat with no model picked is answered by the fake test model: only then is the start line about it
 * true (it was logged at every CLI start, keys and all, overnight 2026-11-19; code sessions never use the gateway).
 */
export function answersWithFakeModel(models: Pick<BuiltApp['services']['models'], 'defaultModelId' | 'find'>): boolean {
  const model = models.find(models.defaultModelId);
  return model?.available === true && model.provider === 'fake';
}

export async function startServer(config: ServerConfig, modules: readonly ServerModule[]): Promise<RunningServer> {
  // A packaged local engine must have read its app secret (main.ts `withLocalAppSecret`): a random one would make
  // every share link, webhook and sealed value of the last launch unreadable.
  if (config.NODE_ENV === 'production' && config.secretIsEphemeral && appSecretDir(config) !== null) {
    throw new Error('local mode: the app secret was not read from the vault (core/secrets/app-secret.ts)');
  }
  const database = createDb(databaseTarget(config));
  const built = buildApp({ config, database, modules });
  const { app, worker } = built;
  if (config.secretIsEphemeral) {
    app.log.warn('SERVER_SECRET is not set: using a random one for this process (codes do not survive a restart)');
  }
  if (config.NODE_ENV === 'production' && answersWithFakeModel(built.services.models)) {
    app.log.warn('the default chat model is the fake test model: chat replies come from it (set a vendor key or pin)');
  }
  if (config.MIGRATE_ON_START) {
    const report = await database.migrate(migrationSources(modules), (message) => {
      app.log.info(message);
    });
    if (report.orphaned.length > 0) {
      app.log.warn({ orphaned: report.orphaned }, 'migrations recorded for modules that are gone (their tables stay)');
    }
  }
  for (const module of modules) await module.afterMigrate?.(built.services);
  assertLocalListen(config);
  await app.listen({ host: config.HOST, port: config.PORT });
  // Each vendor's own model list, the environment's keys and the AI accounts' (core/llm/live-catalogue.ts), in the
  // background: the picker and the billing router read it as soon as it lands; a vendor that does not answer leaves
  // the shipped catalogue and is asked again soon. Only now, with every module started and the event loop free: begun
  // before the modules' start-up (the accounts' sources set in their `afterMigrate`), it timed out while that start-up
  // held the loop, and the accounts' models stayed missing until an account was saved (2026-12-03).
  void built.services.models.refresh?.({ force: true }).catch((error: unknown) => {
    app.log.warn({ err: error }, 'the vendors’ model lists could not be read');
  });
  const address = app.server.address();
  const port = typeof address === 'object' && address !== null ? address.port : config.PORT;
  const url = `http://${config.HOST === '0.0.0.0' ? '127.0.0.1' : config.HOST}:${String(port)}`;

  let housekeeping: NodeJS.Timeout | undefined;
  if (config.JOBS_ENABLED) {
    worker.start();
    const schedule = () =>
      enqueue(database.db, 'core.housekeeping', {}, { dedupeKey: 'housekeeping' }).catch((error: unknown) => {
        app.log.warn({ err: error }, 'could not schedule housekeeping');
      });
    void schedule();
    housekeeping = setInterval(() => void schedule(), HOUSEKEEPING_MS);
    housekeeping.unref();
  }

  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= (async () => {
      built.drain();
      clearInterval(housekeeping);
      const force = setTimeout(() => {
        app.log.error('shutdown took longer than SHUTDOWN_GRACE_MS; exiting');
        process.exit(1);
      }, config.SHUTDOWN_GRACE_MS);
      force.unref();
      await worker.stop(config.SHUTDOWN_GRACE_MS / 2);
      await app.close();
      await database.close();
      clearTimeout(force);
    })();
    return stopping;
  };
  return { built, database, url, stop };
}

/**
 * Local mode listens only on loopback and only with a launch token: an engine with no accounts must not answer the
 * network, nor another program on the machine that does not hold the token (docs/architecture/local-mode.md).
 */
export function assertLocalListen(config: Pick<ServerConfig, 'HOST' | 'LOCAL_TOKEN'>): void {
  if (!['127.0.0.1', '::1', 'localhost'].includes(config.HOST)) {
    throw new Error(`local mode listens on loopback only (HOST=${config.HOST} refused)`);
  }
  if (config.LOCAL_TOKEN === undefined) throw new Error('local mode needs LOCAL_TOKEN to listen on a port');
}

/** SIGTERM/SIGINT → graceful stop, then exit. */
export function exitOnSignals(server: RunningServer): void {
  const onSignal = (signal: NodeJS.Signals) => {
    server.built.app.log.info({ signal }, 'shutting down');
    server.stop().then(
      () => process.exit(0),
      (error: unknown) => {
        server.built.app.log.error({ err: error }, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);
}
