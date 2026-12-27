/**
 * The app folder (L.10): where the app keeps its one SQLite file, its vault and its projects, and so where its ONE
 * engine runs. The CLI uses the very folder the desktop app does (Tauri's `app_data_dir`: the data folder plus the
 * app's identifier), so the CLI, the desktop app and `cuck serve` on one machine share one engine:
 *
 * | Linux                                                 | Windows                     | macOS                                  |
 * | ----------------------------------------------------- | --------------------------- | -------------------------------------- |
 * | `$XDG_DATA_HOME/<identifier>` or `~/.local/share/…`   | `%APPDATA%\<identifier>`    | `~/Library/Application Support/<id>`   |
 *
 * `<PREFIX>_APP_DIR` (e.g. `CUCK_CODE_APP_DIR`) overrides it: tests, a second profile, a portable install.
 */
import os from 'node:os';
import path from 'node:path';
import { brand, envName } from '../brand.ts';

type Env = Readonly<Record<string, string | undefined>>;

const nonEmpty = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value;

export function appFolderPath(env: Env = process.env, platform = process.platform, home = os.homedir()): string {
  const override = nonEmpty(env[envName('APP_DIR')]);
  if (override !== undefined) return path.resolve(override);
  const id = brand.app.identifier;
  if (platform === 'win32') {
    return path.join(nonEmpty(env['APPDATA']) ?? path.join(home, 'AppData', 'Roaming'), id);
  }
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', id);
  return path.join(nonEmpty(env['XDG_DATA_HOME']) ?? path.join(home, '.local', 'share'), id);
}
