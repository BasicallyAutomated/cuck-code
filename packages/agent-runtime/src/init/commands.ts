/**
 * Build, test and run commands, PROVEN (§ `/init`): candidates come from the manifests, each runs once in the
 * sandbox (network `none`, a timeout) through a `CommandRunner`, and only a command that exited 0 is recorded as a
 * proven one. A command that failed or timed out is listed as unproven with the reason, never as part of the
 * definition of done.
 */
import type { RepoSource } from '../repo-map/types.ts';

export type CommandPurpose = 'build' | 'test' | 'lint' | 'typecheck' | 'dev';

export interface CommandCandidate {
  readonly purpose: CommandPurpose;
  readonly command: string;
  /** Where it was found (`package.json` scripts.test). */
  readonly source: string;
  /** The folder it runs in, root-relative (`.` for the root). */
  readonly cwd: string;
}

export interface CommandRun {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
}

/** Runs a command in the sandbox. A host implements it over the tool host's `cmd.run`; a test passes a fake. */
export interface CommandRunner {
  run(candidate: CommandCandidate, signal: AbortSignal): Promise<CommandRun>;
}

export interface ProvenCommand extends CommandCandidate {
  readonly proven: boolean;
  readonly durationMs: number | null;
  /** Why it is not proven (exit code, timeout), or null. */
  readonly note: string | null;
}

const SCRIPT_PURPOSES: Readonly<Record<string, CommandPurpose>> = {
  build: 'build',
  test: 'test',
  'test:unit': 'test',
  lint: 'lint',
  typecheck: 'typecheck',
  check: 'typecheck',
  dev: 'dev',
  start: 'dev',
};

/** Dev servers never exit: they are recorded as found but not run. */
const NEVER_RUN: ReadonlySet<CommandPurpose> = new Set(['dev']);

export async function detectCommands(source: RepoSource, signal: AbortSignal): Promise<readonly CommandCandidate[]> {
  const files = await source.list(signal);
  const paths = new Set(files.map((file) => file.path));
  const out: CommandCandidate[] = [];
  const manager = paths.has('pnpm-lock.yaml') ? 'pnpm' : paths.has('yarn.lock') ? 'yarn' : 'npm';
  if (paths.has('package.json')) {
    const text = await source.read('package.json', signal);
    try {
      const scripts = (JSON.parse(text ?? '{}') as { scripts?: Record<string, unknown> }).scripts ?? {};
      for (const [name, purpose] of Object.entries(SCRIPT_PURPOSES)) {
        if (typeof scripts[name] === 'string') {
          out.push({ purpose, command: `${manager} run ${name}`, source: `package.json scripts.${name}`, cwd: '.' });
        }
      }
    } catch {
      // An unreadable manifest has no scripts to offer.
    }
  }
  if (paths.has('Cargo.toml')) {
    out.push({ purpose: 'build', command: 'cargo build', source: 'Cargo.toml', cwd: '.' });
    out.push({ purpose: 'test', command: 'cargo test', source: 'Cargo.toml', cwd: '.' });
  }
  if (paths.has('go.mod')) {
    out.push({ purpose: 'build', command: 'go build ./...', source: 'go.mod', cwd: '.' });
    out.push({ purpose: 'test', command: 'go test ./...', source: 'go.mod', cwd: '.' });
  }
  if (paths.has('pyproject.toml') || paths.has('pytest.ini')) {
    out.push({ purpose: 'test', command: 'python -m pytest', source: 'pyproject.toml', cwd: '.' });
  }
  return out;
}

export async function proveCommands(
  candidates: readonly CommandCandidate[],
  runner: CommandRunner,
  signal: AbortSignal,
): Promise<readonly ProvenCommand[]> {
  const out: ProvenCommand[] = [];
  for (const candidate of candidates) {
    if (NEVER_RUN.has(candidate.purpose)) {
      out.push({ ...candidate, proven: false, durationMs: null, note: 'a server that does not exit: found, not run' });
      continue;
    }
    if (signal.aborted) {
      out.push({ ...candidate, proven: false, durationMs: null, note: 'init was stopped before it ran' });
      continue;
    }
    try {
      const run = await runner.run(candidate, signal);
      const note = run.timedOut ? 'timed out' : run.exitCode === 0 ? null : `exited ${String(run.exitCode)}`;
      out.push({ ...candidate, proven: note === null, durationMs: run.durationMs, note });
    } catch {
      out.push({ ...candidate, proven: false, durationMs: null, note: 'the sandbox could not run it' });
    }
  }
  return out;
}

/** The definition of done, drawn from what works: the proven build, test, lint and typecheck commands. */
export function definitionOfDone(commands: readonly ProvenCommand[]): readonly string[] {
  return commands.filter((c) => c.proven && c.purpose !== 'dev').map((c) => c.command);
}
