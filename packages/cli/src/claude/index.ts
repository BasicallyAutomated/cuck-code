/**
 * `<command> claude [sign-in | status | setup [--at <dir> | --worktrees] | hook session-start | hook session-end]
 * [--project <id> | --account <id> | --folder <path>] [--resume <session id>] [--server <url>] [--mock]
 * [-- <claude options>]` (A4h.5, A4e.5): resolves this folder's project (the flag, or the link resolver, ./place.ts:
 * a link on this folder, the nearest linked folder above it, or a worktree's main checkout; never a new one), asks the
 * server for the person's Claude account in it, and starts Claude Code as that account (./launcher.ts). `sign-in` and
 * `status` work on one account's folder (./sign-in.ts): the project's account, one of the person's own subscriptions
 * by id, or a folder a server named (`--folder`, no server asked). Its own small grammar, like `worker`
 * (../worker/command.ts); the entry dispatches `argv[0] === 'claude'` here.
 *
 * Seamless with the app (2026-11-20): on this computer (`--server local`, the default) Claude Code starts in the
 * account folder the app's own runs use, so the two share its sign-in and its sessions (the app reads the terminal's
 * transcripts in); the project's Claude Code settings are written first at the checkout's top (./setup.ts: the memory
 * hooks and the app's MCP server, naming the project); `--resume <session>` reopens one of the app's sessions in
 * Claude Code, in the folder it ran in when that still resolves to the project; `hook session-start` and `hook
 * session-end` are those hooks (they also register the run's transcript, so it becomes a session of the project).
 */
import { loadConfig } from '../config.ts';
import { connect, toCliError } from '../connect.ts';
import { CliError, EXIT, type ExitCode } from '../exit.ts';
import { cliPaths } from '../paths.ts';
import path from 'node:path';
import { gitCheckoutOf, worktreesOf } from '../link.ts';
import { resolveRoot } from '../workspace.ts';
import { linkFolder, placeOf, resumeFolder } from './place.ts';
import { sayClaude } from './copy.ts';
import { accountFolder, launchClaude, type ClaudeAccount, type LauncherDeps } from './launcher.ts';
import { claudeStatus, givenFolder, signInClaude } from './sign-in.ts';
import { isEngineRun, readAll, sessionStartInputOf, sessionStartOutput } from './hook.ts';
import { setupClaudeProject } from './setup.ts';
import { LOCAL_SERVER } from '../local/index.ts';

export interface ClaudeIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  /** Claude Code's hook input (`hook session-start` only). */
  readonly stdin?: NodeJS.ReadableStream;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}

export interface ClaudeArgs {
  readonly action: 'launch' | 'sign-in' | 'status' | 'setup' | 'hook';
  /** `hook`: which one (`session-start` or `session-end`). */
  readonly hook: string | null;
  /** `setup`: the folder to write into (default: the git checkout's top, else the current folder). */
  readonly at: string | null;
  /** `setup`: write into every `git worktree list` folder. */
  readonly worktrees: boolean;
  /** `setup --untrack`: stop tracking a tracked settings file this app writes (D16). */
  readonly untrack: boolean;
  /** `setup --no-mcp`: leave `.mcp.json` alone. */
  readonly mcp: boolean;
  /** `launch`: one of the app's sessions to reopen in Claude Code. */
  readonly resume: string | null;
  readonly project: string | null;
  readonly account: string | null;
  readonly folder: string | null;
  readonly server: string | null;
  readonly mock: boolean;
  readonly help: boolean;
  readonly passthrough: readonly string[];
}

export function parseClaudeArgs(argv: readonly string[]): ClaudeArgs {
  let project: string | null = null;
  let account: string | null = null;
  let folder: string | null = null;
  let server: string | null = null;
  let mock = false;
  let help = false;
  let resume: string | null = null;
  let atFolder: string | null = null;
  let worktrees = false;
  let untrack = false;
  let mcp = true;
  const at = argv.indexOf('--');
  const all = at === -1 ? argv : argv.slice(0, at);
  const first = all[0];
  const action = first === 'sign-in' || first === 'status' || first === 'setup' || first === 'hook' ? first : 'launch';
  const hook = action === 'hook' ? (all[1] ?? null) : null;
  if (action === 'hook' && hook !== 'session-start' && hook !== 'session-end')
    throw new CliError(EXIT.usage, sayClaude('errors.unknownHook', { hook: hook ?? '' }));
  const own = action === 'launch' ? all : all.slice(action === 'hook' ? 2 : 1);
  for (let i = 0; i < own.length; i += 1) {
    const flag = own[i] ?? '';
    const value = (): string => {
      const next = own[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new CliError(EXIT.usage, sayClaude('errors.missingValue', { flag }));
      }
      i += 1;
      return next;
    };
    if (flag === '--project') project = value();
    else if (flag === '--resume' && action === 'launch') resume = value();
    else if (flag === '--account' && (action === 'sign-in' || action === 'status')) account = value();
    else if (flag === '--folder' && (action === 'sign-in' || action === 'status')) folder = value();
    else if (flag === '--at' && action === 'setup') atFolder = value();
    else if (flag === '--worktrees' && action === 'setup') worktrees = true;
    else if (flag === '--untrack' && action === 'setup') untrack = true;
    else if (flag === '--no-mcp' && action === 'setup') mcp = false;
    else if (flag === '--server') server = value();
    else if (flag === '--mock') mock = true;
    else if (flag === '--help' || flag === '-h') help = true;
    else throw new CliError(EXIT.usage, sayClaude('errors.unknownFlag', { flag }));
  }
  if ([project, account, folder].filter((given) => given !== null).length > 1)
    throw new CliError(EXIT.usage, sayClaude('errors.oneTarget'));
  if (resume !== null && project !== null) throw new CliError(EXIT.usage, sayClaude('errors.resumeWithProject'));
  if (atFolder !== null && worktrees) throw new CliError(EXIT.usage, sayClaude('errors.atWithWorktrees'));
  if (action !== 'launch' && at !== -1) throw new CliError(EXIT.usage, sayClaude('errors.unknownFlag', { flag: '--' }));
  return {
    action,
    hook,
    at: atFolder,
    worktrees,
    untrack,
    mcp,
    resume,
    project,
    account,
    folder,
    server,
    mock,
    help,
    passthrough: at === -1 ? [] : argv.slice(at + 1),
  };
}

/** One of the person's own Claude subscriptions by id, from the server's own list (it lists only theirs). */
async function ownSubscription(
  list: () => Promise<{ readonly accounts: readonly ClaudeAccountRow[] }>,
  accountId: string,
): Promise<ClaudeAccount> {
  const row = (await list()).accounts.find((account) => account.id === accountId);
  if (row?.scope !== 'person')
    throw new CliError(EXIT.usage, sayClaude('errors.unknownAccount', { account: accountId }));
  // A ChatGPT plan is Codex's, never a Claude account.
  if (row.kind === 'chatgpt-subscription' || (row.kind === 'api-key' && row.vendor !== 'anthropic'))
    throw new CliError(EXIT.usage, sayClaude('errors.unknownAccount', { account: accountId }));
  return { id: row.id, label: row.label, kind: row.kind };
}

interface ClaudeAccountRow {
  readonly id: string;
  readonly label: string;
  readonly kind: 'api-key' | 'claude-subscription' | 'chatgpt-subscription';
  readonly vendor: string;
  readonly scope: 'organization' | 'person';
}

/** Runs `claude`; `seams` are tests' (a stand-in binary, a mutant). */
export async function claudeMain(
  argv: readonly string[],
  io: ClaudeIo,
  seams: Partial<Pick<LauncherDeps, 'binary' | 'spawn' | 'folderFor' | 'assignment' | 'environment'>> = {},
): Promise<ExitCode> {
  try {
    const args = parseClaudeArgs(argv);
    if (args.help) {
      io.stdout.write(`${sayClaude('help.usage')}\n${sayClaude('help.intro')}\n`);
      return EXIT.ok;
    }
    const signInDeps = {
      env: io.env,
      stdout: io.stdout,
      ...(seams.binary === undefined ? {} : { binary: seams.binary }),
      ...(seams.spawn === undefined ? {} : { spawn: seams.spawn }),
    };
    // A folder a server named: no server is asked, and nothing is known of the account but its folder.
    if (args.action !== 'launch' && args.folder !== null) {
      const folder = await givenFolder(args.folder);
      const label = sayClaude('folderLabel', { folder });
      return args.action === 'sign-in'
        ? await signInClaude(folder, label, signInDeps)
        : await claudeStatus({ folder, label, apiKey: false }, signInDeps);
    }
    if (args.action === 'hook') return await sessionStartHook(args, io);
    const paths = cliPaths(io.env);
    const root = await resolveRoot(null, io.cwd);
    const config = await loadConfig(paths, root, io.env);
    const server = args.mock ? 'mock' : (args.server ?? config.settings.server);
    const connection = await connect({ mock: args.mock, server, paths, env: io.env });
    try {
      // This folder's project and focus: an exact link, the nearest linked folder above, a worktree's main checkout.
      const place = await placeOf(connection, paths, root);
      if (args.action === 'setup') {
        const projectId = args.project ?? place?.projectId ?? null;
        if (projectId === null) throw new CliError(EXIT.usage, sayClaude('errors.noProject'));
        await connection.client.api.getClaudeAccount(projectId); // the project is the person's (else not_found)
        const git = await gitCheckoutOf(root);
        const listed = args.worktrees ? await worktreesOf(root) : [];
        const targets =
          listed.length > 0
            ? listed
            : [args.at === null ? (git?.toplevel ?? place?.root ?? root) : await resolveRoot(args.at, io.cwd)];
        // A project named here for a folder that does not resolve to it: the first folder is linked to it (consent).
        const first = targets[0] ?? root;
        const there = first === root ? place : await placeOf(connection, paths, first);
        if (there?.projectId !== projectId) await linkFolder(connection, paths, first, projectId);
        let refused = false;
        for (const target of targets) {
          const result = await setupClaudeProject(target, projectId, { untrack: args.untrack, mcp: args.mcp });
          say(io, result, target);
          refused ||= (result.refused ?? []).length > 0;
        }
        return refused ? EXIT.usage : EXIT.ok;
      }
      if (args.action !== 'launch') {
        let account: ClaudeAccount | null;
        if (args.account !== null) {
          account = await ownSubscription(() => connection.client.api.listAiAccounts(), args.account);
        } else {
          const projectId = args.project ?? place?.projectId ?? null;
          if (projectId === null) throw new CliError(EXIT.usage, sayClaude('errors.noProject'));
          account = (await connection.client.api.getClaudeAccount(projectId)).account;
          if (account === null) throw new CliError(EXIT.auth, sayClaude('errors.unassigned'));
        }
        // On this computer the account's folder is the app's own (one sign-in for the app's runs and the terminal).
        const shared =
          seams.folderFor === undefined && connection.server === LOCAL_SERVER && account.kind !== 'api-key'
            ? (await connection.client.api.getClaudeSignIn(account.id)).configFolder
            : null;
        const folder = shared ?? (seams.folderFor ?? accountFolder)(paths.configDir, account.id);
        if (args.action === 'status')
          return await claudeStatus({ folder, label: account.label, apiKey: account.kind === 'api-key' }, signInDeps);
        if (account.kind === 'api-key')
          throw new CliError(EXIT.usage, sayClaude('errors.keyNoSignIn', { account: account.label }));
        return await signInClaude(folder, account.label, signInDeps);
      }
      // On this computer, Claude Code uses the account folder the app's own runs use (one sign-in, one set of sessions).
      const local = connection.server === LOCAL_SERVER;
      let request: Parameters<typeof launchClaude>[0];
      if (args.resume !== null) {
        if (!local) throw new CliError(EXIT.usage, sayClaude('errors.resumeElsewhere'));
        const found = await connection.client.api.getCodeSessionClaudeCode(args.resume);
        request = {
          projectId: found.projectId,
          // Where it ran (a checkout, a subfolder, a worktree) when that still resolves to the project.
          cwd: await resumeFolder(connection, paths, found),
          args: ['--resume', found.engineSessionId, ...args.passthrough],
          folder: found.configFolder,
          resume: { sessionId: found.sessionId, accountId: found.account.id },
        };
      } else {
        const projectId = args.project ?? place?.projectId ?? null;
        if (projectId === null) throw new CliError(EXIT.usage, sayClaude('errors.noProject'));
        const launchPlace = local ? await connection.client.api.getClaudeLaunch(projectId) : null;
        request = {
          projectId,
          cwd: root,
          args: args.passthrough,
          ...(launchPlace?.configFolder === null || launchPlace === null ? {} : { folder: launchPlace.configFolder }),
        };
      }
      // The project's own Claude Code settings first, at the checkout's top (so this session, any plain `claude` in a
      // subfolder of it and its MCP server share the memory and name the project).
      const git = await gitCheckoutOf(request.cwd);
      const setup = await setupClaudeProject(git?.toplevel ?? request.cwd, request.projectId);
      if (setup.wrote.length > 0 || setup.skipped.length > 0) say(io, setup, git?.toplevel ?? request.cwd);
      // A tracked settings file is never written (D16); Claude Code still starts, without this app's hooks there.
      for (const file of setup.refused ?? [])
        io.stderr.write(
          `${sayClaude('setup.launchRefused', { file: path.join(git?.toplevel ?? request.cwd, file) })}\n`,
        );
      return await launchClaude(request, {
        env: io.env,
        configDir: paths.configDir,
        stdout: io.stdout,
        assignment: async (id) => {
          const answer = await connection.client.api.getClaudeAccount(id);
          return answer.account === null ? null : { ...answer.account, viaDefault: answer.source === 'default' };
        },
        openKey: async (id) => (await connection.client.api.openClaudeKey(id)).key,
        ...seams,
      });
    } finally {
      await connection.dispose();
    }
  } catch (error) {
    const failure = error instanceof CliError ? error : toCliError(error, 'claude');
    io.stderr.write(`${failure.message}\n`);
    return failure.code;
  }
}

/** What setup did in `folder`, in one or two lines. */
function say(io: ClaudeIo, result: Awaited<ReturnType<typeof setupClaudeProject>>, folder: string): void {
  const files = (list: readonly string[]) => list.map((file) => path.join(folder, file));
  for (const file of files(result.untracked ?? [])) io.stdout.write(`${sayClaude('setup.untracked', { file })}\n`);
  if (result.wrote.length > 0)
    io.stdout.write(`${sayClaude('setup.wrote', { files: files(result.wrote).join(', ') })}\n`);
  else if (result.skipped.length === 0 && (result.refused ?? []).length === 0)
    io.stdout.write(`${sayClaude('setup.unchanged', { folder })}\n`);
  for (const file of files(result.skipped)) io.stderr.write(`${sayClaude('setup.notJson', { file })}\n`);
  for (const file of result.refused ?? [])
    io.stderr.write(
      `${sayClaude(file === '.mcp.json' ? 'setup.refusedMcp' : 'setup.refusedLocal', { file: path.join(folder, file) })}\n`,
    );
}

/**
 * The project's `SessionStart` and `SessionEnd` hooks (./hook.ts): the run's transcript named to this app (with the
 * folder's focus), and at the start the memory block on stdout, as Claude Code's hook output. They never fail Claude
 * Code: every problem is a line on stderr and exit 0.
 */
async function sessionStartHook(args: ClaudeArgs, io: ClaudeIo): Promise<ExitCode> {
  if (isEngineRun(io.env)) return EXIT.ok;
  try {
    const input = sessionStartInputOf(await readAll(io.stdin));
    const paths = cliPaths(io.env);
    const root = await resolveRoot(null, input.cwd ?? io.cwd);
    const config = await loadConfig(paths, root, io.env);
    const server = args.mock ? 'mock' : (args.server ?? config.settings.server);
    const connection = await connect({ mock: args.mock, server, paths, env: io.env });
    try {
      const place = await placeOf(connection, paths, root);
      const projectId = args.project ?? place?.projectId ?? null;
      if (projectId === null) return EXIT.ok;
      if (input.sessionId !== null && input.transcriptPath !== null && !connection.mock) {
        const focusPath = place?.projectId === projectId ? place.focusPath : null;
        await connection.client.api
          .registerClaudeTranscript(projectId, {
            engineSessionId: input.sessionId,
            transcriptPath: input.transcriptPath,
            cwd: root,
            ...(focusPath === null ? {} : { focusPath }),
          })
          .catch((error: unknown) => {
            io.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
          });
      }
      if (args.hook !== 'session-start') return EXIT.ok;
      // The memory block scoped to the area this folder is in (its place in the project, when it is this project's).
      const here = place?.projectId === projectId ? place.focusPath : null;
      const answer = await connection.client.api.getClaudeCodeContext(
        projectId,
        here === null ? {} : { focusPath: here },
      );
      const output = sessionStartOutput(answer.context);
      if (output !== null) io.stdout.write(`${output}\n`);
    } finally {
      await connection.dispose();
    }
  } catch (error) {
    io.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  }
  return EXIT.ok;
}
