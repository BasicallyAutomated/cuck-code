/**
 * Booting THE engine of an app folder in this process (L.10): `buildApp(LOCAL_MODULES)` on the
 * folder's SQLite file, listening on loopback with a fresh launch token, exactly as the desktop app's sidecar runs
 * it (src-tauri/src/engine.rs `engine_env`). The CLI, `cuck serve` and `cuck mcp` call it through `openAppEngine`
 * (./engine.ts) when they are the first launcher; server/main.ts uses the same `bootedFrom` for the sidecar.
 */
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { databaseTarget, loadConfig, type ServerConfig } from '../config.ts';
import { brand } from '../../../brand/brand.config.ts';
import { projectFolderOf } from '../../../brand/derive.ts';
import type { ServerModule } from '../module.ts';
import { withLocalAppSecret } from '../secrets/app-secret.ts';
import { startServer, type RunningServer } from '../server.ts';
import type { BootedEngine } from './engine.ts';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The desktop app's webview origin (src-tauri/src/engine.rs `WEBVIEW_ORIGIN`): the app attaches to an engine the CLI
 * or `cuck serve` booted, and calls it across origins, as it calls its own sidecar.
 */
const WEBVIEW_ORIGIN = process.platform === 'win32' ? 'http://tauri.localhost' : 'tauri://localhost';

/** The engine's log in the app folder: `<dir>/logs/engine.log`. */
export const engineLogOf = (dir: string): string => join(dir, 'logs', 'engine.log');

/** Makes the log file 0600 before the logger appends to it (the folder 0700): the log names projects and paths. */
async function prepareLog(file: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const handle = await open(file, 'a', 0o600);
  await handle.close();
  await chmod(file, 0o600);
}

/**
 * The brand's per-project folder (L.14): one folder of the app's in every project, for its rules and written tools
 * (APP_FOLDER) and its plans, knowledge, lanes and scratch (PROJECT_FOLDER), the same name the CLI and the workers
 * use (`projectFolderOf` in brand/derive.ts). Before L.14 nothing named the brand to the engine, so it used `.app`;
 * the one-time move (server/features/project-folders/move.ts) brings those folders here. A name the person set wins.
 */
export function withBrandFolders(env: Env): Env {
  const folder = projectFolderOf(brand.app);
  const set = (key: string) => env[key] !== undefined && env[key] !== '';
  return {
    ...env,
    APP_FOLDER: set('APP_FOLDER') ? env['APP_FOLDER'] : folder,
    PROJECT_FOLDER: set('PROJECT_FOLDER') ? env['PROJECT_FOLDER'] : folder,
    // The brand's name, as the desktop sidecar passes it (engine.rs `engine_env`): the app secret's keychain service
    // derives from it (secrets/app-secret.ts `keychainService`), so the CLI and the app find the same entry.
    APP_NAME: set('APP_NAME') ? env['APP_NAME'] : brand.app.name,
  };
}

/** The environment of a local engine on `dir`: the person's own (vendor keys, LAN settings) under the fixed ones. */
export function localEngineEnv(dir: string, env: Env, token: string = randomBytes(32).toString('hex')): Env {
  return {
    ...withBrandFolders(env),
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: token,
    DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
    // The same as the sidecar's (engine.rs `engine_env`): whichever launcher boots it, the folder's engine is one.
    PROJECTS_ROOT: join(dir, 'projects'),
    // Uploads and attachments live in the folder too (the default `data/storage` is relative to the working directory,
    // which a container's or an installed app's may not let the engine write). A folder the person set wins.
    STORAGE_LOCAL_DIR:
      env['STORAGE_LOCAL_DIR'] !== undefined && env['STORAGE_LOCAL_DIR'] !== ''
        ? env['STORAGE_LOCAL_DIR']
        : join(dir, 'storage'),
    NODE_ENV: env['NODE_ENV'] ?? 'production',
    MIGRATE_ON_START: 'true',
    CORS_ORIGINS: WEBVIEW_ORIGIN,
    // In a terminal (the CLI's interface, `cuck mcp`'s stdio protocol) the engine's JSON log must not reach stdout: it
    // goes to the app folder's log file instead (0600, appended to by every launch that holds the folder).
    LOG_LEVEL: env['ENGINE_LOG_LEVEL'] ?? 'info',
    LOG_FILE: engineLogOf(dir),
    // The app secret comes from the vault (L.2), never from an inherited SERVER_SECRET.
    SERVER_SECRET: undefined,
  };
}

/**
 * The app folder a configuration's engine holds: its database's folder (the lock guards that file), or null for a
 * database in memory.
 */
export function appFolderOf(config: Pick<ServerConfig, 'DATABASE_URL'>): string | null {
  const target = databaseTarget(config);
  if (target.url === '' || target.url.startsWith(':memory:')) return null;
  return dirname(resolve(target.url));
}

/** A started server as the folder sees it. */
export function bootedFrom(
  server: RunningServer,
  config: ServerConfig,
  modules: readonly ServerModule[],
): BootedEngine {
  if (config.LOCAL_TOKEN === undefined) throw new Error('a local engine listens only with a launch token');
  return {
    port: Number(new URL(server.url).port),
    token: config.LOCAL_TOKEN,
    modules: modules.map((module) => module.id),
    stop: () => server.stop(),
  };
}

export interface LocalEngineBoot {
  readonly dir: string;
  readonly env: Env;
  readonly modules: readonly ServerModule[];
}

/** Boots the engine of `dir` in this process. */
export async function bootLocalEngine(options: LocalEngineBoot): Promise<BootedEngine> {
  const config = await withLocalAppSecret(loadConfig(localEngineEnv(options.dir, options.env)));
  if (config.LOG_FILE !== undefined && config.LOG_FILE !== '') await prepareLog(config.LOG_FILE);
  const server = await startServer(config, options.modules);
  return bootedFrom(server, config, options.modules);
}
