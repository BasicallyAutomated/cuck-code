/**
 * The app folder's ONE engine, from the CLI (L.10): `openEngine` holds the folder and boots the engine IN this
 * process (`buildApp(LOCAL_MODULES)` on the folder's SQLite file: server/core/app-folder/boot.ts), or
 * attaches to the engine another launcher (the desktop app, `cuck serve`, another CLI) already runs there.
 *
 * Holding and attaching are the folder's lock and attach file (server/core/app-folder/engine.ts), which this file
 * imports directly: a bundle carries them, so a CLI with no server tree beside it can still ATTACH to a running
 * engine. The engine itself is the server's own code, loaded at run time only when this process boots one, from the
 * server tree beside this package (from source: `packages/cli/src/engine/` → `server/`; from a bundle built in the
 * repository: `packages/cli/dist/` → `server/`; or `<PREFIX>_ENGINE_ROOT`). The bundle never inlines it: its
 * migrations and resources are files of that tree.
 *
 * A launcher attaches only to an engine of its own version (the engine refuses one of another: `EngineVersionError`).
 * The version is the server tree's when there is one beside the CLI, otherwise the CLI's own (they ship together).
 *
 * Once open, the CLI's retired `<state>/local.db` is moved into the engine's database, once (../local/migrate.ts).
 */
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import cliPackage from '../../package.json' with { type: 'json' };
import { AppFolderError } from '../../../../server/core/app-folder/lock.ts';
import {
  EngineVersionError,
  openAppEngine,
  type AppEngine,
  type AppFolderSeams,
} from '../../../../server/core/app-folder/engine.ts';
import { envName } from '../brand.ts';
import { sayEngine } from './copy.ts';
import { CliError, EXIT } from '../exit.ts';
import { importLocalDb, localDbOf, type LocalDbImport, type LocalDbImportSeams } from '../local/migrate.ts';
import { cliPaths } from '../paths.ts';
import { appFolderPath } from './paths.ts';

type AppFolderApi = typeof import('../../../../server/core/app-folder/index.ts');
type FeaturesApi = typeof import('../../../../server/features/index.ts');
type ServerModule = FeaturesApi['LOCAL_MODULES'][number];
export type { AppEngine, AppFolderSeams };

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The environment the engine boots with: the person's own, with `<PREFIX>_ANTHROPIC_API_KEY` (which local mode has
 * always accepted, ../local/index.ts `localKeyOf`, and which wins there) handed over as `ANTHROPIC_API_KEY`, the name
 * the engine reads its environment Anthropic account from (server/features/accounts/env-accounts.ts). A new object.
 */
export function engineEnvOf(env: Env): Env {
  const prefixed = env[envName('ANTHROPIC_API_KEY')]?.trim() ?? '';
  return prefixed === '' ? { ...env } : { ...env, ANTHROPIC_API_KEY: prefixed };
}

/** Where the server tree may be, nearest first. */
export function engineRootCandidates(env: Env, here: string = path.dirname(fileURLToPath(import.meta.url))): string[] {
  const override = env[envName('ENGINE_ROOT')];
  if (override !== undefined && override !== '') return [path.resolve(override)];
  return [path.resolve(here, '../../../../server'), path.resolve(here, '../../../server')];
}

/** The server tree beside the CLI: where it is and its version (nothing of it is loaded yet). */
export interface EngineTreeRef {
  readonly root: string;
  readonly version: string;
}

export interface EngineTree extends EngineTreeRef {
  readonly folder: AppFolderApi;
  readonly features: FeaturesApi;
}

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/** The nearest server tree, or null when the CLI carries none (it can then only attach). */
export async function findEngineTree(env: Env): Promise<EngineTreeRef | null> {
  for (const root of engineRootCandidates(env)) {
    if (!(await exists(path.join(root, 'core', 'app-folder', 'index.ts')))) continue;
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version?: string };
    return { root, version: manifest.version ?? '0.0.0' };
  }
  return null;
}

/** Loads the server tree's app-folder and feature modules (once per process). */
let loaded: Promise<EngineTree> | undefined;
export function loadEngineTree(env: Env): Promise<EngineTree> {
  loaded ??= (async () => {
    const ref = await findEngineTree(env);
    if (ref === null) {
      throw new CliError(EXIT.failed, sayEngine('errors.noTree', { places: engineRootCandidates(env).join(', ') }));
    }
    const entry = pathToFileURL(path.join(ref.root, 'core', 'app-folder', 'index.ts')).href;
    const folder = (await import(entry)) as AppFolderApi;
    const features = (await import(pathToFileURL(path.join(ref.root, 'features', 'index.ts')).href)) as FeaturesApi;
    return { ...ref, folder, features };
  })();
  loaded.catch(() => {
    loaded = undefined;
  });
  return loaded;
}

/** The engine of the app folder, with what this launch moved from the CLI's retired `local.db`. */
export type CliEngine = AppEngine & { readonly localDb: LocalDbImport };

export interface OpenEngineOptions {
  readonly env: Env;
  /** Default: the app folder (./paths.ts). */
  readonly dir?: string;
  /** Modules beside LOCAL_MODULES (the proof's MCP stand-in); the app passes none. */
  readonly extraModules?: readonly ServerModule[];
  readonly seams?: AppFolderSeams & LocalDbImportSeams;
  readonly attachTimeoutMs?: number;
}

/** The engine of the app folder: held here (booted in this process) or attached to. */
export async function openEngine(options: OpenEngineOptions): Promise<CliEngine> {
  const ref = await findEngineTree(options.env);
  const dir = options.dir ?? appFolderPath(options.env);
  const version = ref?.version ?? cliPackage.version;
  let engine: AppEngine;
  try {
    engine = await openAppEngine({
      dir,
      version,
      boot: async () => {
        // Only a launcher that holds the folder loads the engine: one that attaches needs none of it.
        const tree = await loadEngineTree(options.env);
        const modules = [...tree.features.LOCAL_MODULES, ...(options.extraModules ?? [])];
        return tree.folder.bootLocalEngine({ dir, env: engineEnvOf(options.env), modules });
      },
      ...(options.seams === undefined ? {} : { seams: options.seams }),
      ...(options.attachTimeoutMs === undefined ? {} : { attachTimeoutMs: options.attachTimeoutMs }),
    });
  } catch (error) {
    if (error instanceof EngineVersionError) {
      throw new CliError(
        EXIT.failed,
        sayEngine('errors.version', { running: error.running, wanted: error.wanted, pid: error.pid, dir }),
      );
    }
    if (error instanceof AppFolderError) {
      throw new CliError(EXIT.failed, sayEngine('errors.folder', { message: error.message }));
    }
    throw error;
  }
  let localDb: LocalDbImport;
  try {
    localDb = await importLocalDb({
      source: localDbOf(cliPaths(options.env).stateDir),
      appDir: dir,
      ...(options.seams === undefined ? {} : { seams: options.seams }),
    });
  } catch (error) {
    // Nothing was moved (one transaction): the engine still opens, and the next launch tries again.
    localDb = {
      state: 'failed',
      error: error instanceof Error ? error.message : String(error),
      projects: 0,
      sessions: 0,
      turns: 0,
      ledger: 0,
    };
  }
  return Object.assign(engine, { localDb });
}

/** Gives the engine back when this process holds it (stops it, then the attach file and the lock go). */
export async function closeEngine(engine: AppEngine): Promise<void> {
  if (engine.role === 'holder') await engine.stop();
}
