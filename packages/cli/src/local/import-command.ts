/**
 * `<command> import <folder> [--name <name>] [--server local] [--json]` (A2d.1, local mode): brings a folder on this
 * machine in as a project in the CLI's own store, with no server: the same intake as the server's import (the walk with
 * `.gitignore` and the default list, links never followed, the secret scan that moves each value into the local vault
 * and leaves a marker in the file, the one "Imported" commit, the inventory with no AI) over `local.db` and the state
 * folder (server/features/imports/local.ts). Its own small grammar, like `worker` and `claude`; main.ts dispatches
 * `argv[0] === 'import'` here.
 *
 * Only local mode imports from the command line: a hub's imports run on the hub (the Import screen, or the agent's
 * `import_project` tool), where the files go through its uploads.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { LOCAL_IMPORT_BUDGET, runLocalImport, type LocalImportRow } from '../../../../server/features/imports/local.ts';
import { ImportRefusal } from '../../../../server/features/imports/refusal.ts';
import { FileVault, localVault, type CredentialVault } from '../../../../server/core/secrets/index.ts';
import { COMMAND, envName, PROJECT_DIR } from '../brand.ts';
import { loadConfig } from '../config.ts';
import { CliError, EXIT, type ExitCode } from '../exit.ts';
import { cliPaths } from '../paths.ts';
import { resolveRoot } from '../workspace.ts';
import { LOCAL_SERVER, localDbOf } from './index.ts';
import { localImportStore } from './import-store.ts';
import { LocalStore } from './store.ts';

export interface ImportIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly signal?: AbortSignal;
}

const COPY = {
  usage: '{command} import <folder> [--name <name>] [--server local] [--json]',
  notLocal:
    'Importing from the command line runs in local mode: add --server local (or set the server setting to local). A hub imports through its Import screen.',
  noFolder: 'Name the folder to import: {command} import <folder> --server local',
  unknownFlag: 'unknown option "{flag}" for import',
  missingValue: '{flag} needs a value',
  done: 'Imported "{name}" as a local project ({files} files, {ignored} left out by the ignore lists).',
  history: { kept: 'History: the folder’s own git history was kept.', imported: 'History: one "Imported" commit.' },
  historyPending: 'History: not committed ({note}).',
  secrets: '{count} secret value(s) were moved into the local vault; the files hold [secret:NAME] markers instead.',
  noSecrets: 'No secret values were found.',
  refused: 'The import was refused: {message}',
  project: 'Project: {id}',
  limits: 'The analysis and the report need a server; this import ends at the inventory.',
} as const;

const say = (template: string, params: Readonly<Record<string, string | number>> = {}): string =>
  template.replaceAll(/\{(\w+)\}/g, (match, name: string) => {
    const value = name === 'command' ? COMMAND : params[name];
    return value === undefined ? match : String(value);
  });

interface Args {
  readonly folder: string | null;
  readonly name: string | null;
  readonly server: string | null;
  readonly json: boolean;
  readonly root: string | null;
  readonly help: boolean;
}

export function parseImportArgs(argv: readonly string[]): Args {
  let folder: string | null = null;
  let name: string | null = null;
  let server: string | null = null;
  let root: string | null = null;
  let json = false;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i] ?? '';
    const value = (): string => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new CliError(EXIT.usage, say(COPY.missingValue, { flag }));
      i += 1;
      return next;
    };
    if (flag === '--name') name = value();
    else if (flag === '--server') server = value();
    else if (flag === '--root') root = value();
    else if (flag === '--json') json = true;
    else if (flag === '--help' || flag === '-h') help = true;
    else if (flag.startsWith('-')) throw new CliError(EXIT.usage, say(COPY.unknownFlag, { flag }));
    else if (folder === null) folder = flag;
    else throw new CliError(EXIT.usage, say(COPY.unknownFlag, { flag }));
  }
  return { folder, name, server, json, root, help };
}

const nameOf = (row: LocalImportRow): string => row.name;

/** Runs `import`; resolves with the exit code. */
export async function importMain(argv: readonly string[], io: ImportIo): Promise<ExitCode> {
  const args = parseImportArgs(argv);
  if (args.help) {
    io.stdout.write(`${say(COPY.usage)}\n`);
    return EXIT.ok;
  }
  const paths = cliPaths(io.env);
  const root = await resolveRoot(args.root, io.cwd);
  const server = args.server ?? (await loadConfig(paths, root, io.env)).settings.server;
  if (server !== LOCAL_SERVER) throw new CliError(EXIT.usage, say(COPY.notLocal));
  if (args.folder === null) throw new CliError(EXIT.usage, say(COPY.noFolder));
  const folder = path.resolve(io.cwd, args.folder);
  const store = LocalStore.open(localDbOf(paths.stateDir), randomUUID);
  try {
    const passphrase = io.env[envName('VAULT_PASSPHRASE')] ?? io.env['CC_VAULT_PASSPHRASE'];
    const options = {
      dir: path.join(paths.stateDir, 'vault'),
      ...(passphrase === undefined || passphrase === '' ? {} : { passphrase }),
    };
    // The OS keychain only where THIS environment says it has a session bus (a test's or a CI job's environment
    // never reaches the person's keychain); otherwise the encrypted file in the state folder.
    const vault: CredentialVault =
      io.env['DBUS_SESSION_BUS_ADDRESS'] === undefined
        ? new FileVault(options)
        : (await localVault({ ...options, service: COMMAND })).vault;
    const outcome = await runLocalImport(
      {
        store: localImportStore(store),
        vault,
        projectsDir: path.join(paths.stateDir, 'projects'),
        dataFolder: PROJECT_DIR,
        budget: LOCAL_IMPORT_BUDGET,
        newId: randomUUID,
        person: null,
        ...(io.signal === undefined ? {} : { signal: io.signal }),
      },
      { name: args.name ?? path.basename(folder), folder },
    );
    const row = outcome.row;
    if (args.json) {
      // Names and places only: a value is in the vault and nowhere else.
      io.stdout.write(`${JSON.stringify({ projectId: outcome.projectId, dir: outcome.dir, import: row })}\n`);
      return EXIT.ok;
    }
    io.stdout.write(`${say(COPY.done, { name: nameOf(row), files: row.filesDone, ignored: row.ignored })}\n`);
    io.stdout.write(`${say(COPY.project, { id: outcome.projectId })}\n`);
    io.stdout.write(
      `${row.history === 'pending' ? say(COPY.historyPending, { note: row.historyNote ?? '' }) : say(COPY.history[row.history === 'kept' ? 'kept' : 'imported'])}\n`,
    );
    const found = row.secrets?.length ?? 0;
    io.stdout.write(`${found === 0 ? COPY.noSecrets : say(COPY.secrets, { count: found })}\n`);
    io.stdout.write(`${COPY.limits}\n`);
    return EXIT.ok;
  } catch (error) {
    if (error instanceof ImportRefusal) throw new CliError(EXIT.failed, say(COPY.refused, { message: error.message }));
    throw error;
  } finally {
    store.close();
  }
}
