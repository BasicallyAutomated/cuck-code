/**
 * `<command> init [quick|standard|deep] [--refresh] [--yes] [--folder <path>]` (A2.26): the terminal `/init` without
 * the dialog, over the same pipeline (../features/init.ts: `planInit` proposes, the knowledge store's `applyInit`
 * writes). Without `--yes` it proposes and writes NOTHING, and says how to go on. With `--yes` it accepts the proposal
 * the way the dialog's `/init apply` does with nothing dropped: every item kept except a conflict (a file the person
 * edited since `/init` wrote it), which is never applied by itself. An existing CLAUDE.md, AGENTS.md or rules file stays
 * byte-identical and `.env` files are never read: the app's rules, because it is the app's pipeline.
 *
 * No command is run here (the dialog asks before each one; nobody is there to ask), so a command shows "not run".
 * Its own small grammar, like `worker` and `claude`; main.ts dispatches `argv[0] === 'init'` here.
 */
import path from 'node:path';
import type { InitDepth } from '@cuckcode/agent-runtime';
import { PROJECT_DIR } from '../brand.ts';
import { loadConfig } from '../config.ts';
import { say } from '../copy.ts';
import { CliError, EXIT, type ExitCode } from '../exit.ts';
import {
  applyReview,
  describeApply,
  describeReview,
  grantedPort,
  proposeInit,
  type InitPorts,
} from '../features/init.ts';
import { createLocalHost, parseToolRules } from '../host.ts';
import { cliPaths } from '../paths.ts';
import { SessionStore } from '../sessions.ts';
import { resolveRoot } from '../workspace.ts';

export interface InitIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly signal?: AbortSignal;
}

export interface InitArgs {
  readonly depth: InitDepth;
  readonly refresh: boolean;
  readonly yes: boolean;
  readonly folder: string | null;
  readonly help: boolean;
}

const DEPTHS: readonly string[] = ['quick', 'standard', 'deep'];

export function parseInitArgs(argv: readonly string[]): InitArgs {
  let depth: InitDepth = 'standard';
  let refresh = false;
  let yes = false;
  let folder: string | null = null;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i] ?? '';
    if (flag === '--refresh') refresh = true;
    else if (flag === '--yes' || flag === '-y') yes = true;
    else if (flag === '--help' || flag === '-h') help = true;
    else if (flag === '--folder') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--'))
        throw new CliError(EXIT.usage, say('init.headless.missingValue', { flag }));
      folder = next;
      i += 1;
    } else if (DEPTHS.includes(flag)) depth = flag as InitDepth;
    else throw new CliError(EXIT.usage, say('init.headless.unknownFlag', { flag }));
  }
  return { depth, refresh, yes, folder, help };
}

export async function initMain(argv: readonly string[], io: InitIo): Promise<ExitCode> {
  let host: Awaited<ReturnType<typeof createLocalHost>> | null = null;
  try {
    const args = parseInitArgs(argv);
    if (args.help) {
      io.stdout.write(`${say('init.headless.usage')}\n`);
      return EXIT.ok;
    }
    const paths = cliPaths(io.env);
    const root = await resolveRoot(args.folder, io.cwd);
    const config = await loadConfig(paths, root, io.env);
    host = await createLocalHost({
      root,
      settings: config.settings,
      mode: 'ask',
      allowBypass: false,
      rules: parseToolRules([], []),
      auditFile: null,
      env: io.env,
    });
    const linked = await new SessionStore(paths.sessions, root).projectId('local');
    const ports: InitPorts = {
      files: grantedPort(host.host),
      runner: null,
      dataFolder: PROJECT_DIR,
      projectId: linked ?? 'local',
      projectName: path.basename(root) || root,
      draftsDir: path.join(paths.stateDir, 'init-drafts'),
      now: () => Date.now(),
    };
    const signal = io.signal ?? new AbortController().signal;
    const review = await proposeInit(ports, { depth: args.depth, refresh: args.refresh, run: false }, signal);
    if (!args.yes) {
      io.stdout.write(`${describeReview(review, { headless: true })}\n`);
      if (review.proposal.items.length > 0) io.stdout.write(`${say('init.headless.needsYes')}\n`);
      return EXIT.ok;
    }
    if (review.proposal.items.length === 0) {
      io.stdout.write(`${describeReview(review, { headless: true })}\n`);
      return EXIT.ok;
    }
    io.stdout.write(`${describeApply(await applyReview(ports, review, signal))}\n`);
    return EXIT.ok;
  } catch (error) {
    const failure =
      error instanceof CliError
        ? error
        : new CliError(EXIT.failed, error instanceof Error ? error.message : String(error));
    io.stderr.write(`${failure.message}\n`);
    return failure.code;
  } finally {
    await host?.dispose();
  }
}
