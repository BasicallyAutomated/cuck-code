/**
 * What a run (interactive or headless) is made of, set up in order and torn down once: the settings, the folder
 * the tools run in, the local tool host, the connection, the session. Every step that can fail does so before
 * anything runs, with a CliError (its exit code and one line).
 */
import { mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { InstructionSource } from '@cuckcode/agent-runtime/instructions';
import type { CodeEffort } from '../../sdk/src/index.ts';
import type { PermissionMode } from '../../tool-host/src/protocol/permissions.ts';
import type { RunOptions } from './args.ts';
import { loadConfig, type LoadedConfig } from './config.ts';
import { connect, openSession, toCliError, type Connection, type OpenedSession } from './connect.ts';
import { say } from './copy.ts';
import { CliError, EXIT } from './exit.ts';
import { DirectoryHost } from './features/directories.ts';
import { addStartFolders, prepareExtras, projectStylesFolder, type SessionExtras } from './features/session.ts';
import { createLocalHost, parseToolRules } from './host.ts';
import { cliInstructionSource, instructionFilesFor } from './instructions.ts';
import { appNamingStyle } from './naming.ts';
import { cliModels, findModel, modelListLine } from './models.ts';
import { resolveFolder } from './link.ts';
import { LOCAL_SERVER } from './local/index.ts';
import { cliPaths, type CliPaths } from './paths.ts';
import { SessionStore } from './sessions.ts';
import { prepareMockWorkspace, resolveRoot } from './workspace.ts';

export interface Runtime {
  readonly options: RunOptions;
  readonly paths: CliPaths;
  readonly config: LoadedConfig;
  /** The folder the user pointed at (sessions are recorded under it). */
  readonly projectRoot: string;
  /** Where the tools run: the project folder, or `--mock`'s workspace. */
  readonly root: string;
  readonly connection: Connection;
  /** The tool host: the project folder's, and any folder added with `--add-dir` or `/add-dir`. */
  readonly local: DirectoryHost;
  /** Output style, appended text and the queue (./features/session.ts). */
  readonly extras: SessionExtras;
  readonly store: SessionStore;
  /** The session now (`/clear` and `/resume` replace it). */
  session: OpenedSession;
  /** The model asked for (null: the server's default). */
  model: string | null;
  /** The person's naming style from the app's display preferences (./naming.ts); null follows the brand. */
  readonly namingStyle: 'cuck' | 'standard' | null;
  /** The effort asked for (`/effort`, A2.17; null: the router's choice). */
  effort: CodeEffort | null;
  /** The folder's instruction files and the person's own (`#` writes through it). */
  readonly instructions: InstructionSource;
  readonly mode: PermissionMode;
  /** Lines to show before the first prompt (mock workspace, bypass warning, a resumed mock session). */
  readonly notices: readonly string[];
  /** Saves the session record and stops the host and the connection. */
  dispose(): Promise<void>;
}

export interface RuntimeDeps {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  /** Interactive: asks a yes/no question. Null: headless. */
  readonly confirm: ((question: string) => Promise<boolean>) | null;
  /** `--verbose` request lines. */
  readonly log?: (line: string) => void;
  /** Mock pacing (0: instant). */
  readonly latencyScale?: number;
}

/** The model a session starts on: the catalogue id the person's word names, or null (the router's choice). */
async function resolveStartModel(connection: Connection, wanted: string | null): Promise<string | null> {
  if (wanted === null || wanted.trim() === '') return null;
  const list = await cliModels(connection.client, connection.mock);
  const found = findModel(list, wanted);
  if (found === null)
    throw new CliError(
      EXIT.usage,
      say('errors.unknownModel', { model: wanted, list: modelListLine(list, say('slash.modelNoKey')) }),
    );
  return found.id;
}

/**
 * The project root a folder works on when nothing names one: the root of the project its nearest link answers for
 * (in this checkout), or the folder itself (linked exactly, or not at all). This machine's links only: the server is
 * asked later, when the session's project is found (./connect.ts › `ensureProject`).
 */
async function linkedRoot(
  paths: CliPaths,
  folder: string,
  env: Readonly<Record<string, string | undefined>>,
  asked: string | null,
): Promise<string> {
  try {
    const server = asked ?? (await loadConfig(paths, folder, env)).settings.server;
    if (server === null) return folder;
    const key = server === LOCAL_SERVER ? LOCAL_SERVER : new URL(server).origin;
    const found = await resolveFolder({ folder, local: await new SessionStore(paths.sessions, folder).links(key) });
    if (found === null || found.via === 'exact') return folder;
    const info = await stat(found.root).catch(() => null);
    return info?.isDirectory() === true ? found.root : folder;
  } catch {
    return folder;
  }
}

export async function startRuntime(options: RunOptions, deps: RuntimeDeps): Promise<Runtime> {
  const env = deps.env ?? process.env;
  const paths = cliPaths(env);
  const workingFolder = await resolveRoot(options.root, deps.cwd);
  // No --root: a folder under a linked one (or in a worktree of a linked checkout) works on that project's root here,
  // its place in it the session's focus (./link.ts). The focus scopes context, never access.
  const projectRoot =
    options.root === null && !options.mock
      ? await linkedRoot(paths, workingFolder, env, options.server)
      : workingFolder;
  const notices: string[] = [];
  let root = projectRoot;
  if (options.mock) {
    const workspace = await prepareMockWorkspace({
      kind: options.mockWorkspace,
      projectRoot,
      confirm: deps.confirm,
      yes: options.yes,
    });
    root = workspace.root;
    if (workspace.notice !== null) notices.push(workspace.notice);
  }
  const config = await loadConfig(paths, root, env);
  const { settings } = config;
  const mode: PermissionMode = options.permissionMode ?? settings.permissionMode;
  if (mode === 'bypass') notices.push(say('warnings.bypass', { path: root }));
  const rules = parseToolRules(options.allowedTools, options.disallowedTools);
  let auditFile: string | null = null;
  if (settings.auditLog) {
    auditFile = paths.auditLog(new Date());
    await mkdir(path.dirname(auditFile), { recursive: true, mode: 0o700 });
  }
  const hostOptions = { settings, mode, allowBypass: options.allowBypass, rules, auditFile, env };
  const local = new DirectoryHost({
    primary: await createLocalHost({ ...hostOptions, root }),
    primaryRoot: root,
    open: (folder) => createLocalHost({ ...hostOptions, root: folder }),
  });
  const here = deps.cwd ?? process.cwd();
  let extras: SessionExtras;
  try {
    await addStartFolders(local, options.addDirs, here);
    extras = await prepareExtras(
      options,
      settings,
      { user: path.join(paths.configDir, 'output-styles'), project: projectStylesFolder(root) },
      here,
    );
  } catch (error) {
    await local.dispose();
    throw error;
  }
  const store = new SessionStore(paths.sessions, projectRoot);
  const instructions = await cliInstructionSource(
    root,
    paths.configDir,
    env['HOME'] ?? env['USERPROFILE'] ?? homedir(),
  );
  const instructionFiles = await instructionFilesFor(instructions);
  if (instructionFiles.length > 0)
    notices.push(say('warnings.instructions', { list: instructionFiles.map((file) => file.path).join(', ') }));
  let connection: Connection | null = null;
  try {
    connection = await connect({
      mock: options.mock,
      server: options.server ?? settings.server,
      paths,
      env,
      ...(deps.log === undefined ? {} : { logger: deps.log }),
      ...(deps.latencyScale === undefined ? {} : { latencyScale: deps.latencyScale }),
    });
    // --model and the `model` setting name a catalogue model (./models.ts): resolved before a session exists, and a
    // name that matches none is refused rather than silently answered by the router's default.
    const model = await resolveStartModel(connection, options.model ?? settings.model);
    const session = await openSession({
      connection,
      store,
      root: projectRoot,
      mode,
      toolsets: rules.toolsets,
      choice: { continue: options.continue, resume: options.resume },
      prompt: options.prompt,
      cwd: workingFolder,
      confirm: deps.confirm,
      modeNamed: options.permissionMode !== null,
    });
    if (connection.notice !== undefined) notices.push(connection.notice);
    if (session.notice !== null) notices.push(session.notice);
    const live = connection;
    const runtime: Runtime = {
      options,
      paths,
      config,
      projectRoot,
      root,
      connection: live,
      local,
      extras,
      store,
      session,
      model,
      effort: null,
      namingStyle: await appNamingStyle(live.client, settings.namingStyle),
      instructions,
      // A resumed server-hosted session kept its own mode (../connect.ts `modeNamed`): the status bar says that one.
      mode:
        session.resumed && session.session.toolHost === 'server' && options.permissionMode === null
          ? session.session.permissionMode
          : mode,
      notices,
      async dispose() {
        await local.dispose();
        // A refreshed or refused session is written (or forgotten) before the process reports and exits.
        await live.client.settled();
        await live.dispose();
      },
    };
    return runtime;
  } catch (error) {
    await local.dispose();
    // A refused session's tokens are forgotten in the background: gone before the sign-in exit is reported.
    await connection?.client.settled();
    await connection?.dispose();
    throw toCliError(error, options.server ?? settings.server ?? 'mock');
  }
}
