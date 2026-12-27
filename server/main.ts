/**
 * The reference server's entry point: `pnpm server:dev` (watch mode, reads server/.env) or `node server/main.ts`.
 * Configuration: environment variables (core/config.ts, server/.env.example).
 */
import serverPackage from './package.json' with { type: 'json' };
import {
  AppFolderError,
  appFolderOf,
  bootedFrom,
  openAppEngine,
  pidAlive,
  withBrandFolders,
  type AppEngine,
} from './core/app-folder/index.ts';
import { personPressLine } from './core/auth/person-press.ts';
import { ConfigError, loadConfig } from './core/config.ts';
import { AppSecretError, withLocalAppSecret } from './core/secrets/app-secret.ts';
import { exitOnSignals, startServer, type RunningServer } from './core/server.ts';
import { LOCAL_MODULES } from './features/index.ts';
import { keepRunningOnUnhandledRejections } from './core/process-guards.ts';

/** Exit code of a launcher that found another engine holding its app folder (EX_TEMPFAIL). */
const EXIT_HELD = 75;

/** The holder: SIGTERM/SIGINT stop the engine and give the folder back (the attach file, then the lock). */
function exitOnSignalsHeld(engine: Extract<AppEngine, { role: 'holder' }>, server: () => RunningServer | null): void {
  const onSignal = (signal: NodeJS.Signals) => {
    server()?.built.app.log.info({ signal }, 'shutting down');
    engine.stop().then(
      () => process.exit(0),
      (error: unknown) => {
        server()?.built.app.log.error({ err: error }, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);
}

/**
 * A second launcher on a held folder (L.10). The desktop app's sidecar hands the app the running engine on its
 * pipe (`engine-attach port=<n> token=<t>`, read by src-tauri/src/engine.rs: the pipe is the app's own, as the
 * environment the token reached the engine through was), then lives as long as that engine does, so the app's
 * supervisor starts the next one when it goes. Run by hand, it says which engine holds the folder and exits.
 */
function attached(engine: Extract<AppEngine, { role: 'attached' }>): void {
  if (process.env['ENGINE_PARENT_PIPE'] !== '1') {
    process.stderr.write(
      `another engine holds this app folder (pid ${String(engine.holder.pid)}, port ${String(engine.attach.port)})\n`,
    );
    process.exit(EXIT_HELD);
  }
  process.stdout.write(`engine-attach port=${String(engine.attach.port)} token=${engine.attach.token}\n`);
  const watch = setInterval(() => {
    if (!pidAlive(engine.holder.pid)) process.exit(EXIT_HELD);
  }, 500);
  const stop = () => {
    clearInterval(watch);
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

try {
  // The app secret from the vault (made at the first launch), so what one launch signed or sealed the next still
  // opens (L.2).
  // The brand's one per-project folder unless the environment names one (L.14, core/app-folder/boot.ts).
  const config = await withLocalAppSecret(loadConfig(withBrandFolders(process.env)));
  keepRunningOnUnhandledRejections();
  const modules = LOCAL_MODULES;
  // Local mode on a file: one engine per app folder (L.10, core/app-folder). The first launcher holds the folder; a
  // later one attaches. In memory (tests) there is no folder to share.
  const appFolder = appFolderOf(config);
  if (appFolder === null) {
    // The engine runs in this process (server/features/engine/local.ts, opened by the sessions module): the engine
    // as a service of its own (engine/service, engine/hub) is archived with the old hosted build (L.11).
    const server = await startServer(config, modules);
    exitOnSignals(server);
    if (process.env['ENGINE_PARENT_PIPE'] === '1') process.stdout.write(`${personPressLine()}\n`);
    process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
  } else {
    let running: RunningServer | null = null;
    const engine = await openAppEngine({
      dir: appFolder,
      version: serverPackage.version,
      boot: async () => {
        const server = await startServer(config, modules);
        running = server;
        return bootedFrom(server, config, modules);
      },
    });
    if (engine.role === 'attached') attached(engine);
    else {
      exitOnSignalsHeld(engine, () => running);
      // The desktop app starts this process as its local-mode engine and reads the port from this line
      // (src-tauri/src/engine.rs, docs/architecture/local-mode.md); first, on the app's own pipe only, the window's
      // press key (core/auth/person-press.ts: never in a file or the environment).
      if (process.env['ENGINE_PARENT_PIPE'] === '1') process.stdout.write(`${personPressLine()}\n`);
      process.stdout.write(`engine-ready port=${String(engine.attach.port)}\n`);
    }
  }
} catch (error) {
  if (error instanceof AppSecretError) {
    process.stderr.write(`app secret: ${error.message}\n`);
    process.exit(78); // EX_CONFIG
  }
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n(see server/.env.example)\n`);
    process.exit(78); // EX_CONFIG
  }
  if (error instanceof AppFolderError) {
    process.stderr.write(`app folder: ${error.message}\n`);
    process.exit(EXIT_HELD);
  }
  throw error;
}
