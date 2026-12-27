/**
 * The temporary home (A3.29): a fresh folder under the run's temp folder that HOME, the Windows profile variables and
 * the XDG folders point at while a test runs, so code that writes its config, cache or tokens "to the home" writes
 * there. `env` is the same set for a child process; `restore()` puts the previous values back and removes the folder.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface TempHome {
  readonly dir: string;
  /** HOME, USERPROFILE, APPDATA, LOCALAPPDATA and the XDG folders, for a child process's environment. */
  readonly env: Readonly<Record<string, string>>;
  restore(): Promise<void>;
}

export async function tempHome(): Promise<TempHome> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'temp-home-'));
  const env: Record<string, string> = {
    HOME: dir,
    USERPROFILE: dir,
    APPDATA: path.join(dir, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(dir, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(dir, '.config'),
    XDG_DATA_HOME: path.join(dir, '.local', 'share'),
    XDG_STATE_HOME: path.join(dir, '.local', 'state'),
    XDG_CACHE_HOME: path.join(dir, '.cache'),
  };
  for (const folder of Object.values(env)) await mkdir(folder, { recursive: true });
  const saved = new Map(Object.keys(env).map((name) => [name, process.env[name]]));
  Object.assign(process.env, env);
  return {
    dir,
    env,
    async restore() {
      for (const [name, value] of saved) {
        if (value === undefined) Reflect.deleteProperty(process.env, name);
        else process.env[name] = value;
      }
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}
