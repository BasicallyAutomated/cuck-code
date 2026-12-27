/**
 * The command's entry: parse the line, then one of — the interactive session, a headless turn (`-p`), or a
 * subcommand (`config`, `doctor`). Every failure ends as one line on stderr and an exit code
 * (./exit.ts); nothing prompts when stdin or stdout is not a terminal.
 */
import { createInterface } from 'node:readline/promises';
import cliPackage from '../package.json' with { type: 'json' };
import { parseCliArgs, type ParsedArgs, type RunOptions } from './args.ts';
import { formatSetting, isSettingKey, loadConfig, SETTING_KEYS, setSetting, unsetSetting } from './config.ts';
import { say, setCopyLocale } from './copy.ts';
import { runDoctor } from './doctor.ts';
import { formatEnvReference } from './features/envref.ts';
import { CliError, EXIT, type ExitCode } from './exit.ts';
import { runHeadless } from './headless.ts';
import { toCliError } from './connect.ts';
import { helpText } from './help.ts';
import { cliPaths } from './paths.ts';
import { startRuntime } from './runtime.ts';
import { queryBackground } from './terminal/background.ts';
import { painterFor } from './terminal/colors.ts';
import { resolveRoot } from './workspace.ts';
import { workerMain } from './worker/command.ts';
import { sshProxyMain } from './ssh-proxy.ts';
import { treeInputsMain } from './worker/tree-inputs.ts';
import { claudeMain } from './claude/index.ts';
import { initMain } from './init/command.ts';
import { importMain } from './local/import-command.ts';
import { transferMain } from './transfer/index.ts';
import { treeMain } from './worktrees/command.ts';
import { mcpMain } from './engine/mcp.ts';
import { serveMain } from './engine/serve.ts';
import { openMain } from './commands/open/index.ts';
import { exitOnceServeStopped } from './engine/stopped-exit.ts';

export const VERSION = cliPackage.version;

type Stream = NodeJS.WriteStream | { write(text: string): unknown; readonly isTTY?: boolean };

export interface MainIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly stdin: NodeJS.ReadableStream & { readonly isTTY?: boolean };
  readonly stdout: Stream;
  readonly stderr: Stream;
  /** Ctrl+C for headless runs. */
  readonly signal?: AbortSignal;
}

function processIo(signal?: AbortSignal): MainIo {
  return {
    env: process.env,
    cwd: process.cwd(),
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    ...(signal === undefined ? {} : { signal }),
  };
}

async function readStdin(stdin: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stdin) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function confirmOnTerminal(io: MainIo, question: string): Promise<boolean> {
  const rl = createInterface({ input: io.stdin, output: io.stdout as NodeJS.WritableStream });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

async function run(options: RunOptions, io: MainIo): Promise<ExitCode> {
  const interactive = !options.headless;
  if (interactive && (io.stdin.isTTY !== true || io.stdout.isTTY !== true)) {
    throw new CliError(EXIT.usage, say('errors.usage', { message: say('errors.notInteractive') }));
  }
  let prompt = options.prompt;
  if (options.headless && prompt === '-') {
    prompt = (await readStdin(io.stdin)).trim();
    if (prompt === '') throw new CliError(EXIT.usage, say('errors.usage', { message: say('errors.emptyStdin') }));
  }
  const stderr = io.stderr;
  const runtime = await startRuntime(options, {
    env: io.env,
    cwd: io.cwd,
    confirm: interactive ? (question) => confirmOnTerminal(io, question) : null,
    ...(options.verbose ? { log: (line: string) => stderr.write(`${line}\n`) } : {}),
    // The mock paces its replies like the app in the terminal UI; headless answers at once.
    latencyScale: interactive ? 0.25 : 0,
  });
  try {
    if (options.headless) {
      return await runHeadless(runtime, prompt ?? '', options.outputFormat, {
        stdout: io.stdout,
        stderr: io.stderr,
        env: io.env,
        ...(io.signal === undefined ? {} : { signal: io.signal }),
      });
    }
    const { theme } = runtime.config.settings;
    // The terminal's own word on its background, ahead of COLORFGBG (./terminal/background.ts); ~100 ms at most.
    const queried = theme === 'auto' ? await queryBackground(io.stdin, io.stdout) : null;
    const painter = painterFor(io.stdout, io.env, theme, queried);
    const { runInteractive } = await import('./interactive.tsx');
    return await runInteractive(runtime, painter, prompt);
  } finally {
    await runtime.dispose();
  }
}

async function configCommand(parsed: Extract<ParsedArgs, { kind: 'config' }>, io: MainIo): Promise<ExitCode> {
  const paths = cliPaths(io.env);
  const root = await resolveRoot(parsed.options.root, io.cwd);
  const { key } = parsed;
  if (key !== null && !isSettingKey(key)) {
    throw new CliError(EXIT.usage, say('config.unknownKey', { key, keys: SETTING_KEYS.join(', ') }));
  }
  switch (parsed.action) {
    case 'list': {
      const config = await loadConfig(paths, root, io.env);
      for (const name of SETTING_KEYS) {
        io.stdout.write(`${name} = ${formatSetting(config.settings[name])}  (${config.sources[name]})\n`);
      }
      return EXIT.ok;
    }
    case 'get': {
      if (key === null) return EXIT.usage;
      const config = await loadConfig(paths, root, io.env);
      const value = config.settings[key];
      // Unset: nothing on stdout (a script reads an empty value), and the reason on stderr (it printed only an empty
      // line, overnight 2026-11-19).
      if (value === null) {
        io.stderr.write(`${say('config.notSetDefault', { key })}\n`);
        return EXIT.ok;
      }
      io.stdout.write(`${formatSetting(value)}\n`);
      return EXIT.ok;
    }
    case 'set': {
      if (key === null) return EXIT.usage;
      const saved = await setSetting(paths, root, key, parsed.value ?? '', parsed.scope);
      io.stdout.write(`${say('config.set', { key, value: formatSetting(saved.value), file: saved.file })}\n`);
      return EXIT.ok;
    }
    case 'unset': {
      if (key === null) return EXIT.usage;
      const removed = await unsetSetting(paths, root, key, parsed.scope);
      io.stdout.write(`${say('config.unset', { key, file: removed.file })}\n`);
      return EXIT.ok;
    }
  }
}

/** Runs the command line; resolves with the exit code (it never calls process.exit itself). */
export async function main(argv: readonly string[], io: MainIo = processIo()): Promise<ExitCode> {
  setCopyLocale(io.env);
  try {
    // `worker` has its own small grammar (./worker/command.ts).
    if (argv[0] === 'worker') return await workerMain(argv.slice(1), io);
    // `ssh-proxy` is the swarm's SSH ProxyCommand (./ssh-proxy.ts): the app writes it into a command's ssh_config.
    // It speaks raw bytes, so it takes the process's own streams.
    if (argv[0] === 'ssh-proxy') return await sshProxyMain(argv.slice(1), process);
    // `tree inputs` sets where THIS device keeps a project's local inputs (devices D7, ./worker/tree-inputs.ts); the
    // other `tree` subcommands (list|get|sync|push|wipe) follow below.
    if (argv[0] === 'tree' && argv[1] === 'inputs') return await treeInputsMain(argv.slice(2), io);
    // `claude` starts Claude Code as the project's assigned account (./claude/index.ts, A4h.5).
    if (argv[0] === 'claude') return await claudeMain(argv.slice(1), io);
    // `init` proposes (and with --yes writes) the folder's knowledge base, no dialog (./init/command.ts, A2.26).
    if (argv[0] === 'init') return await initMain(argv.slice(1), io);
    // `import <folder>` brings a folder into local mode's store (./local/import-command.ts, A2d.1).
    if (argv[0] === 'import') return await importMain(argv.slice(1), io);
    // `transfer` carries a Claude Code project over mid-flight (./transfer, docs/recipes/transfer-from-claude-code.md).
    if (argv[0] === 'transfer') return await transferMain(argv.slice(1), io);
    // `tree` lists, syncs, pushes and wipes working trees on the hub and paired devices (./worktrees, devices D8).
    if (argv[0] === 'tree') return await treeMain(argv.slice(1), io);
    // `serve` runs the app folder's one engine here; `mcp` bridges stdio MCP into it (./engine, L.10).
    if (argv[0] === 'serve') return await serveMain(argv.slice(1), io);
    // `open` shows the app in this computer's browser (./commands/open).
    if (argv[0] === 'open') return await openMain(argv.slice(1), io);
    if (argv[0] === 'mcp') return await mcpMain(argv.slice(1), io);
    const parsed = parseCliArgs(argv);
    switch (parsed.kind) {
      case 'help':
        io.stdout.write(helpText(painterFor(io.stdout, io.env)));
        return EXIT.ok;
      case 'version':
        io.stdout.write(`${VERSION}\n`);
        return EXIT.ok;
      case 'config':
        return await configCommand(parsed, io);
      case 'doctor':
        return await runDoctor(parsed.options, {
          stdout: io.stdout,
          painter: painterFor(io.stdout, io.env),
          env: io.env,
          cwd: io.cwd,
        });
      case 'env':
        io.stdout.write(`${formatEnvReference(io.env)}\n`);
        return EXIT.ok;
      case 'run':
        return await run(parsed.options, io);
    }
  } catch (error) {
    const failure = error instanceof CliError ? error : toCliError(error, 'mock');
    const painter = painterFor(io.stderr, io.env);
    io.stderr.write(`${painter.paint('danger', failure.message)}\n`);
    return failure.code;
  }
}

/** The process: Ctrl+C stops a headless turn (exit 130); a second one exits at once. */
export async function start(): Promise<void> {
  const interrupt = new AbortController();
  process.on('SIGINT', () => {
    if (interrupt.signal.aborted) process.exit(EXIT.interrupted);
    interrupt.abort();
  });
  const argv = process.argv.slice(2);
  const code = await main(argv, processIo(interrupt.signal));
  process.exitCode = code;
  // `serve` returned: its engine stopped. Whatever it left open must not hold the process (./engine/stopped-exit.ts).
  if (argv[0] === 'serve' || argv[0] === 'open') exitOnceServeStopped(code);
}
