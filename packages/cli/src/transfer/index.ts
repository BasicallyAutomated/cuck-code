/**
 * `{command} transfer` (docs/recipes/transfer-from-claude-code.md): carries a Claude Code project over mid-flight.
 * It reads Claude Code's folder for the repository (only reads it), packs the bundle of src/api/contract/
 * claude-transfer.ts with every text through the secret scan, shows what it holds, and on a yes (or `--yes`) uploads it
 * and has the engine apply it with no AI (`importClaudeTransfer`); `--continue` then opens the session that picks up
 * where Claude Code stopped, its first message drafted and not sent. `export` or `--out` only saves the zip. An
 * `https://` server is a served page (`{command} serve`, "Open on my network"): its certificate is pinned and its
 * password asked before anything is sent (./served.ts).
 * Its own small grammar, like `import`; main.ts dispatches `argv[0] === 'transfer'` here.
 */
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import cliPackage from '../../package.json' with { type: 'json' };
import { COMMAND } from '../brand.ts';
import { loadConfig } from '../config.ts';
import { connect, toCliError } from '../connect.ts';
import { say } from '../copy.ts';
import { CliError, EXIT, type ExitCode } from '../exit.ts';
import { cliPaths } from '../paths.ts';
import { SessionStore } from '../sessions.ts';
import { resolveRoot } from '../workspace.ts';
import { parseTransferArgs, type TransferArgs } from './args.ts';
import { exportClaudeTransfer, TransferExportError, type ExportedBundle } from './export.ts';
import { importFolderProject, linkedProject } from './project.ts';
import { clientTarget, sendBundle, type TransferTarget } from './send.ts';
import { askHidden, isServedUrl, openServed, type ServedConnection } from './served.ts';
import { formatBytes, summaryLines } from './summary.ts';

export interface TransferIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly stdin: NodeJS.ReadableStream & { readonly isTTY?: boolean };
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}

/**
 * Seams for the tests: the exporter's name and clock, the yes/no question, a served page's password prompt, and where
 * a bundle is sent.
 */
export interface TransferSeams {
  readonly exporter?: string;
  readonly now?: () => Date;
  readonly ask?: (question: string) => Promise<boolean>;
  readonly password?: (question: string) => Promise<string>;
  readonly target?: (server: string, gitBundle?: Buffer | null) => Promise<OpenedTarget>;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * Where the bundle goes. `projectId` null: this folder is linked to no project there yet, and `importProject` (run
 * only after the person's yes) imports the folder as one first (./project.ts).
 */
export interface OpenedTarget {
  readonly target: TransferTarget;
  readonly projectId: string | null;
  readonly importProject?: () => Promise<string>;
  dispose(): Promise<void> | void;
}

/** Claude Code's folder: `--claude-home`, else `CLAUDE_CONFIG_DIR` (as Claude Code reads it), else `~/.claude`. */
export function claudeHomeOf(
  args: TransferArgs,
  io: TransferIo,
): { readonly absolute: string; readonly shown: string } {
  const given = args.claudeHome ?? io.env['CLAUDE_CONFIG_DIR'] ?? null;
  if (given !== null && given !== '') return { absolute: path.resolve(io.cwd, given), shown: given };
  return { absolute: path.join(io.env['HOME'] ?? os.homedir(), '.claude'), shown: '~/.claude' };
}

async function askOnTerminal(io: TransferIo, question: string): Promise<boolean> {
  const rl = createInterface({ input: io.stdin, output: io.stdout as NodeJS.WritableStream });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

function exportFailure(error: TransferExportError): CliError {
  const { detail } = error;
  if (error.code === 'no_claude_home')
    return new CliError(EXIT.usage, say('transfer.noClaudeHome', { path: String(detail['path']) }));
  if (error.code === 'no_claude_project')
    return new CliError(
      EXIT.usage,
      say('transfer.noClaudeProject', { path: String(detail['path']), looked: String(detail['looked']) }),
    );
  return new CliError(
    EXIT.failed,
    say('transfer.tooLarge', { bytes: formatBytes(Number(detail['bytes'])), max: formatBytes(Number(detail['max'])) }),
  );
}

/** A served page's pinned, signed-in connection (./served.ts); null for any other server. */
async function servedConnection(
  io: TransferIo,
  args: TransferArgs,
  server: string,
  seams: TransferSeams,
): Promise<ServedConnection | null> {
  if (!isServedUrl(server)) return null;
  // With --password-stdin, stdin holds the password: nothing else can be asked on it.
  const terminal = io.stdin.isTTY === true && !args.passwordStdin;
  const ask = seams.ask ?? (terminal ? (text: string) => askOnTerminal(io, text) : null);
  const question = say('transfer.passwordPrompt', { server: new URL(server).origin });
  const prompt = seams.password;
  const password =
    prompt !== undefined ? () => prompt(question) : terminal ? () => askHidden(io.stdin, io.stdout, question) : null;
  return openServed({
    server,
    paths: cliPaths(io.env),
    pin: args.pin,
    passwordStdin: args.passwordStdin,
    stdin: io.stdin,
    stdout: io.stdout,
    report: (line) => (args.json ? io.stderr : io.stdout).write(`${line}\n`),
    ask,
    password,
  });
}

/** The CLI's own connection as a target: the configured (or `--to`) server, this folder's project there. */
async function serverTarget(
  io: TransferIo,
  args: TransferArgs,
  root: string,
  server: string,
  seams: TransferSeams,
  gitBundle: Buffer | null,
): Promise<OpenedTarget> {
  const paths = cliPaths(io.env);
  const served = await servedConnection(io, args, server, seams);
  const closeServed = async () => served?.dispose();
  let connection: Awaited<ReturnType<typeof connect>>;
  try {
    connection = await connect({
      mock: false,
      server,
      paths,
      env: io.env,
      ...(served === null ? {} : { fetch: served.fetch }),
    });
  } catch (error) {
    await closeServed();
    throw error;
  }
  try {
    const store = new SessionStore(paths.sessions, root);
    const id = args.projectId ?? (await linkedProject(connection.client, store, connection.server));
    return {
      target: clientTarget(connection.client, connection.server),
      projectId: id,
      importProject: async () => {
        const imported = await importFolderProject({
          client: connection.client,
          root,
          analysis: args.analysis,
          gitBundle,
          report: (line) => (args.json ? io.stderr : io.stdout).write(`${line}\n`),
        });
        await store.setProjectId(connection.server, imported);
        return imported;
      },
      dispose: async () => {
        await connection.dispose();
        await closeServed();
      },
    };
  } catch (error) {
    await connection.dispose();
    await closeServed();
    throw error;
  }
}

async function importInto(opened: OpenedTarget): Promise<string> {
  if (opened.importProject === undefined) throw new CliError(EXIT.usage, say('transfer.noProject'));
  return opened.importProject();
}

export async function transferMain(
  argv: readonly string[],
  io: TransferIo,
  seams: TransferSeams = {},
): Promise<ExitCode> {
  try {
    const args = parseTransferArgs(argv);
    if (args.help) {
      io.stdout.write(`${say('transfer.usage')}\n${say('transfer.intro')}\n`);
      return EXIT.ok;
    }
    const root = await resolveRoot(args.project, io.cwd);
    const asked = path.resolve(io.cwd, args.project ?? '.');
    const home = claudeHomeOf(args, io);
    let bundle: ExportedBundle;
    try {
      bundle = await exportClaudeTransfer({
        projectPath: asked,
        claudeHome: home.absolute,
        claudeDirShown: home.shown,
        bounds: args.bounds,
        userInstructions: args.userInstructions,
        localInstructions: args.localInstructions,
        sources: args.sources,
        home: io.env['HOME'] ?? os.homedir(),
        exclude: args.exclude,
        plans: args.plans,
        ledger: args.ledger,
        plansOnly: args.plansOnly,
        parent: args.parent,
        parentInstructions: args.parentInstructions,
        keepHistory: args.keepHistory,
        uncommitted: args.uncommitted,
        exporter: seams.exporter ?? `${COMMAND} ${cliPackage.version}`,
        now: seams.now ?? (() => new Date()),
      });
    } catch (error) {
      if (error instanceof TransferExportError) throw exportFailure(error);
      throw error;
    }
    // With --json the summary goes to stderr, so stdout holds only the JSON.
    const report = args.json ? io.stderr : io.stdout;
    report.write(`${summaryLines(bundle, bundle.claudeProjectDir).join('\n')}\n`);
    if (args.exportOnly) {
      const out = path.resolve(io.cwd, args.out ?? `claude-transfer-${path.basename(root) || 'project'}.zip`);
      await writeFile(out, bundle.zip);
      report.write(`${say('transfer.saved', { path: out })}\n`);
      if (args.json) io.stdout.write(`${JSON.stringify({ out, manifest: bundle.manifest })}\n`);
      return EXIT.ok;
    }
    const server = args.to ?? (await loadConfig(cliPaths(io.env), root, io.env)).settings.server;
    if (server === null) throw new CliError(EXIT.usage, say('errors.noServer'));
    const gitBundle = bundle.git?.bundle ?? null;
    const opened = await (
      seams.target ??
      ((name: string, carried?: Buffer | null) => serverTarget(io, args, root, name, seams, carried ?? null))
    )(server, gitBundle);
    try {
      if (args.plansOnly && opened.projectId === null)
        throw new CliError(EXIT.usage, say('transfer.plansOnlyNeedsProject'));
      if (!args.yes) {
        if (seams.ask === undefined && io.stdin.isTTY !== true) throw new CliError(EXIT.usage, say('transfer.needYes'));
        const question =
          opened.projectId === null
            ? say('transfer.confirmNew', { server: opened.target.server, folder: root })
            : say('transfer.confirm', { server: opened.target.server, project: opened.projectId });
        if (!(await (seams.ask ?? ((text: string) => askOnTerminal(io, text)))(question))) {
          report.write(`${say('transfer.notSent')}\n`);
          return EXIT.ok;
        }
      }
      if (opened.projectId !== null && gitBundle !== null) report.write(`${say('transfer.gitExisting')}\n`);
      const projectId = opened.projectId ?? (await importInto(opened));
      const result = await sendBundle(opened.target, {
        projectId,
        zip: bundle.zip,
        fileName: `claude-transfer-${bundle.manifest.source.slug}.zip`,
        request: { indexKnowledge: args.indexKnowledge, analysis: args.analysis },
        continueSession: args.continueSession,
        ...(seams.sleep === undefined ? {} : { sleep: seams.sleep }),
      });
      if (args.json) io.stdout.write(`${JSON.stringify({ transfer: result.transfer, continued: result.continued })}\n`);
      report.write(
        `${say('transfer.applied', { id: result.transfer.id, project: projectId, status: result.transfer.status })}\n`,
      );
      if (result.continued !== null)
        report.write(
          `${say('transfer.continued', { session: result.continued.sessionId })}\n\n${result.continued.draftMessage}\n`,
        );
      return result.transfer.status === 'failed' ? EXIT.failed : EXIT.ok;
    } finally {
      await opened.dispose();
    }
  } catch (error) {
    const failure = toCliError(error, 'transfer');
    io.stderr.write(`${failure.message}\n`);
    return failure.code;
  }
}
