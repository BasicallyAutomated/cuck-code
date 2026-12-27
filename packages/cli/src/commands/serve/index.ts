/**
 * `cuck serve` (L.10 holds the folder and runs the engine; L.16 finishes it): the engine with no window, serving the
 * web UI and the LAN page, and the subcommands that change the running engine over SSH.
 *
 *   cuck serve [--lan|--no-lan] [--interface <name|ip>] [--password-stdin|--no-password] [--web-root <folder>]
 *   cuck serve status|pair|machines|ceiling <machine> <level>|accept-workers on|off|password [--none]
 *
 * The engine is the app folder's ONE engine: a second `cuck serve` attaches to it and exits. The web page's control
 * changes (pairing workers, ceilings, Accept workers) work from the LAN page with or without a password; the engine
 * answers them with the no-password warning, and this command prints it (L.18's control routes, docs/architecture/
 * lan-page.md). Nothing here blocks on a missing password: it warns.
 */
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envName } from '../../brand.ts';
import { sayEngine } from '../../engine/copy.ts';
import {
  closeEngine,
  engineRootCandidates,
  openEngine,
  type AppEngine,
  type OpenEngineOptions,
} from '../../engine/open.ts';
import { CliError, EXIT, type ExitCode } from '../../exit.ts';
import type { MainIo } from '../../main.ts';
import { parseServeArgs } from './args.ts';
import { Control, type ControlSeams } from './control.ts';
import { sayServe } from './copy.ts';
import { applyLanFlags, hasLanFlags, lanLines } from './lan.ts';
import { isSubcommand, readStdin, runSubcommand, trimPassword } from './subcommands.ts';

/** What the proof passes (an MCP stand-in, a mutant's seams); `cuck serve` itself passes nothing. */
export type EngineCommandDeps = Omit<OpenEngineOptions, 'env'> &
  ControlSeams & {
    /** Hears the engine once it is open (the proof reads its role). */
    readonly onOpen?: (engine: AppEngine) => void;
  };

/** Resolves when the process is told to stop: `io.signal` (Ctrl+C) or SIGTERM. */
export function untilStopped(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      process.off('SIGTERM', done);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    process.once('SIGTERM', done);
    signal?.addEventListener('abort', done, { once: true });
  });
}

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/** Where the web build may be, nearest first: the app's resource `web/` beside a bundle, or the repository's `dist/tauri`. */
export function webRootCandidates(env: Readonly<Record<string, string | undefined>>): string[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return [
    ...engineRootCandidates(env).flatMap((server) => [
      path.resolve(server, '..', 'web'),
      path.resolve(server, '..', 'dist', 'tauri'),
    ]),
    path.resolve(here, '../../../web'),
  ];
}

/** `--web-root`, else LAN_WEB_ROOT, else the first build found; null when there is none. */
export async function resolveWebRoot(
  env: Readonly<Record<string, string | undefined>>,
  flag: string | undefined,
): Promise<string | null> {
  const given = flag ?? env[envName('WEB_ROOT')] ?? env['LAN_WEB_ROOT'];
  if (given !== undefined && given !== '') return path.resolve(given);
  for (const candidate of webRootCandidates(env)) {
    if (await exists(path.join(candidate, 'index.html'))) return candidate;
  }
  return null;
}

export async function serveMain(argv: readonly string[], io: MainIo, deps: EngineCommandDeps = {}): Promise<ExitCode> {
  const first = argv[0];
  if (isSubcommand(first)) {
    if (argv.includes('--help') || argv.includes('-h')) {
      io.stdout.write(`${sayServe('help.serve')}\n`);
      return EXIT.ok;
    }
    return runSubcommand(first, argv.slice(1), io, deps);
  }
  const args = parseServeArgs(argv);
  if (args.help) {
    io.stdout.write(`${sayServe('help.serve')}\n`);
    return EXIT.ok;
  }
  const password = args.passwordStdin ? trimPassword(await readStdin(io.stdin)) : undefined;
  if (password === '') throw new CliError(EXIT.usage, sayServe('password.empty'));
  const flags = { ...args.flags, password };

  const webRoot = await resolveWebRoot(io.env, args.webRoot);
  const env =
    webRoot === null || (io.env['LAN_WEB_ROOT'] !== undefined && args.webRoot === undefined)
      ? io.env
      : { ...io.env, LAN_WEB_ROOT: webRoot };
  const engine = await openEngine({ ...deps, env });
  // Listen for the stop the moment this process holds the engine, before it says so or asks for the LAN status: a
  // SIGTERM in that window found no handler, ended the process outright and left the lock and attach file behind (the
  // one-engine proof caught it). A launcher that only attached keeps the default: a SIGTERM simply ends it.
  const stopped = engine.role === 'holder' ? untilStopped(io.signal) : undefined;
  deps.onOpen?.(engine);
  if (engine.role === 'attached') {
    io.stdout.write(
      `${sayEngine('serve.attached', { dir: engine.dir, pid: engine.holder.pid, port: engine.attach.port })}\n`,
    );
    if (hasLanFlags(flags)) io.stderr.write(`${sayServe('serve.attachedFlags')}\n`);
    return EXIT.ok;
  }
  io.stdout.write(`${sayServe('serve.holding', { dir: engine.dir, port: engine.attach.port })}\n`);
  try {
    const control = new Control({ dir: engine.dir, attach: engine.attach, url: engine.url }, deps);
    let lan;
    if (hasLanFlags(flags)) {
      try {
        lan = await applyLanFlags(control, flags);
      } catch (error) {
        const message = error instanceof CliError ? error.message : String(error);
        throw new CliError(EXIT.failed, sayServe('errors.lan', { message }));
      }
    } else lan = (await control.lan()).body;
    for (const line of lanLines(lan)) io.stdout.write(`${line}\n`);
    if (lan.enabled && webRoot === null) io.stdout.write(`${sayServe('lan.noWebRoot')}\n`);
    await stopped;
  } finally {
    await closeEngine(engine);
  }
  io.stdout.write(`${sayServe('serve.stopped')}\n`);
  return EXIT.ok;
}
