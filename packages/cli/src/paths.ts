/**
 * Where the CLI keeps things on the user's machine (never in the project unless the user says so):
 *
 * | What                                   | Linux, macOS                                  | Windows                     |
 * | -------------------------------------- | --------------------------------------------- | --------------------------- |
 * | settings (`config.json`)               | `$XDG_CONFIG_HOME/<command>` or `~/.config/…` | `%APPDATA%\<command>`       |
 * | sessions list, audit log               | `$XDG_STATE_HOME/<command>` or `~/.local/state/…` | `%LOCALAPPDATA%\<command>` |
 *
 * `<PREFIX>_CONFIG_DIR` and `<PREFIX>_STATE_DIR` (e.g. `ACME_CODE_CONFIG_DIR`) override them (tests, CI, portable
 * installs). The project's shared settings live in `<root>/.<command>/config.json`.
 */
import os from 'node:os';
import path from 'node:path';
import { COMMAND, envName, PROJECT_DIR } from './brand.ts';

type Env = Readonly<Record<string, string | undefined>>;

export interface CliPaths {
  readonly configDir: string;
  readonly stateDir: string;
  /** User settings (global, and per project under `projects`). */
  readonly userConfig: string;
  /** The sessions started in each folder (`--continue`, `/resume`). */
  readonly sessions: string;
  /** One JSON line per agent action, per day. */
  auditLog(date: Date): string;
  /** The project's shared settings (in the repository). */
  projectConfig(root: string): string;
}

const nonEmpty = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value;

export function cliPaths(env: Env = process.env, platform = process.platform, home = os.homedir()): CliPaths {
  const windows = platform === 'win32';
  const configDir =
    nonEmpty(env[envName('CONFIG_DIR')]) ??
    (windows
      ? path.join(nonEmpty(env['APPDATA']) ?? path.join(home, 'AppData', 'Roaming'), COMMAND)
      : path.join(nonEmpty(env['XDG_CONFIG_HOME']) ?? path.join(home, '.config'), COMMAND));
  const stateDir =
    nonEmpty(env[envName('STATE_DIR')]) ??
    (windows
      ? path.join(nonEmpty(env['LOCALAPPDATA']) ?? path.join(home, 'AppData', 'Local'), COMMAND)
      : path.join(nonEmpty(env['XDG_STATE_HOME']) ?? path.join(home, '.local', 'state'), COMMAND));
  return {
    configDir,
    stateDir,
    userConfig: path.join(configDir, 'config.json'),
    sessions: path.join(stateDir, 'sessions.json'),
    auditLog: (date) => path.join(stateDir, 'audit', `${date.toISOString().slice(0, 10)}.jsonl`),
    projectConfig: (root) => path.join(root, PROJECT_DIR, 'config.json'),
  };
}
