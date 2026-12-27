/**
 * A Cuck Code session opened in this app's own CLI (terminal mode, ./service.ts): the CLI's interactive session
 * (packages/cli, Ink), resumed on THIS session of THIS engine:
 *
 *   node [--import <loader>] <cli.js> --server local --resume <session>
 *
 * `--server local` attaches to the app folder's one engine through its attach file (server/core/app-folder: the port
 * and the launch token), so the CLI's messages are this session's own, sent through this server like the chat's, and
 * they carry this terminal's writer secret (`<PREFIX>_SESSION_WRITER`, ../registry.ts): the session's one writer
 * while it runs. The session's mode is kept (the CLI changes it only when told to with `--permission-mode`), its
 * history is shown first, and its approval cards are answered in the terminal (packages/cli/src/tui/server-cards.ts).
 *
 * Where the CLI is: the bundle this process itself runs from (`cli.js serve`: the serve image), else the repository's
 * build beside this server tree (`packages/cli/dist/cli.js`, `node packages/cli/build.ts`). Neither, or an app folder
 * whose engine is not this process (a test server, a remote relay): no CLI terminal here.
 */
import { access, chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentSession } from '@cuckcode/agent-runtime';
import { SESSION_WRITER_VARIABLE } from '../../../../src/api/contract/index.ts';
import { brand } from '../../../../brand/brand.config.ts';
import { cliNamesOf } from '../../../../brand/derive.ts';
import { readAttach } from '../../../core/app-folder/attach.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import { HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { appSecretDir } from '../../../core/secrets/app-secret.ts';
import { openForCode } from '../../code/workspace.ts';
import type { TerminalLaunch } from './launch.ts';

export interface CliEntry {
  readonly node: string;
  /** The loader flags this process runs with (`--import <register>`), passed on. */
  readonly execArgv: readonly string[];
  readonly entry: string;
  /** The app folder whose engine the CLI attaches to. */
  readonly appDir: string;
}

/** Test seam (the proof's own CLI bundle, built for it): never set by the app. */
export const cuckTerminalSeams: { cliEntry: string | null } = { cliEntry: null };

/** The repository's CLI build, beside this server tree. */
const REPO_BUILD = fileURLToPath(new URL('../../../../packages/cli/dist/cli.js', import.meta.url));

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/** The loader flags of this process the CLI needs too (`--import x`, `--import=x`, `--no-warnings`). */
export function loaderFlags(execArgv: readonly string[]): string[] {
  const kept: string[] = [];
  execArgv.forEach((flag, at) => {
    const next = execArgv[at + 1];
    if (flag === '--import' && next !== undefined) kept.push(flag, next);
    else if (flag.startsWith('--import=') || flag === '--no-warnings') kept.push(flag);
  });
  return kept;
}

/** One of the CLI's variables (`<PREFIX>_APP_DIR`, as packages/cli/src/brand.ts `envName` spells them). */
const cliVariable = (suffix: string): string =>
  `${cliNamesOf(brand.app).command.toUpperCase().replaceAll('-', '_')}_${suffix}`;

/** Where this app's CLI is, and the app folder it would attach to; null when a CLI here would not reach THIS engine. */
export async function cuckCliEntry(
  services: AppServices,
  argv: readonly string[] = process.argv,
): Promise<CliEntry | null> {
  const appDir = appSecretDir(services.config);
  if (appDir === null) return null;
  // `--server local` attaches to the engine named in the app folder's attach file: it must be this process.
  const attach = await readAttach(appDir).catch(() => null);
  if (attach?.pid !== process.pid) return null;
  const own = argv[1];
  const candidates = [
    ...(cuckTerminalSeams.cliEntry === null ? [] : [cuckTerminalSeams.cliEntry]),
    ...(own !== undefined && path.basename(own) === 'cli.js' ? [own] : []),
    REPO_BUILD,
  ];
  for (const entry of candidates)
    if (await exists(entry)) return { node: process.execPath, execArgv: loaderFlags(process.execArgv), entry, appDir };
  return null;
}

/** The CLI's command line for `sessionId` (its arguments after node). */
export const cliArgsFor = (entry: CliEntry, sessionId: string): string[] => [
  ...entry.execArgv,
  entry.entry,
  '--server',
  'local',
  '--resume',
  sessionId,
];

/** How the CLI starts for `session` in its terminal (or why it cannot). */
export async function cuckTerminalLaunch(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  writer: string,
): Promise<TerminalLaunch> {
  const entry = await cuckCliEntry(services);
  if (entry === null) throw new HttpError('unavailable', 'This app’s CLI isn’t on this machine.');
  const project = await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
    openForCode(db, services, principal, session.projectId, 'work'),
  );
  const runDir = await mkdtemp(path.join(tmpdir(), 'session-terminal-'));
  await chmod(runDir, 0o700);
  // The CLI's own state (its prompt history, its record of the session) stays in the app folder, across terminals.
  const home = path.join(entry.appDir, 'terminal-cli');
  await mkdir(home, { recursive: true, mode: 0o700 });
  // The person's own machine and engine (local mode): the CLI runs as the project terminal's shell does, with this
  // process's environment, its app folder named, and its own home.
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value;
  Object.assign(env, {
    TERM: 'xterm-256color',
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, 'config'),
    XDG_STATE_HOME: path.join(home, 'state'),
    [cliVariable('APP_DIR')]: entry.appDir,
    // The session's one writer while this terminal runs is this CLI: its messages name it (../registry.ts).
    [cliVariable(SESSION_WRITER_VARIABLE)]: writer,
  });
  return {
    name: cliNamesOf(brand.app).command,
    binary: entry.node,
    args: cliArgsFor(entry, session.id),
    cwd: project.dir,
    env,
    runDir,
    cleanup: () => rm(runDir, { recursive: true, force: true }),
  };
}
