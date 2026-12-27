/**
 * A command's output as the model reads it, with runner output on (lane HYGIENE, A5.49; ../tests/output.ts): the
 * long output of a RUNNER (`isRunnerCommand`: a test, build, typecheck or lint command) or of any command that failed
 * (a non-zero exit, a kill) answers a one-line `summary`, its `ERROR <reason>` lines (a failed run only: a passing one
 * has none to show), the head and tail of stdout and of stderr, and `log`, a file with both streams whole.
 *
 * Everything else is the answer as it was: short output, a read the agent asked for that succeeded (`sed -n 1,200p`,
 * `git diff`, `grep -rn`, `cat`), the switch off, or a log that could not be kept where the session reads files.
 */
import type { CmdRunOutput } from '@cuckcode/tool-host/protocol';
import type { AgentSession } from '../../types.ts';
import type { RuntimePorts } from '../../ports.ts';
import { errorLines, headAndTail, isLong, linesOf, runnerOutputOn, saveRunnerLog } from '../tests/output.ts';

export type CommandAnswer = Pick<
  CmdRunOutput,
  'exitCode' | 'signal' | 'termination' | 'stdout' | 'stderr' | 'truncated' | 'durationMs'
>;

export interface ShapedCommandAnswer extends CommandAnswer {
  readonly summary: string;
  readonly errors: readonly string[];
  readonly log: string | null;
}

/** A runner at the START of a command (its arguments are not looked at: `grep -rn make src` is no build). */
const RUNNER =
  /^((npx|bunx|pnpm(\s+(exec|dlx))?|yarn(\s+dlx)?|uv\s+run|poetry\s+run)\s+)?(vitest|jest|mocha|ava|playwright\s+test|pytest|tox|nox|tsc|eslint|ruff|mypy|pyright|ctest|make|ninja|gradle|\.\/gradlew|mvn|turbo|node\s+--test)\b|^(pnpm|npm|yarn|bun)\s+((-[\w-]+|--filter\s+\S+|-C\s+\S+)\s+)*(run\s+)?(test|tests|build|check|lint|typecheck|verify|e2e)\b|^(cargo|go)\s+(test|build|check|clippy|vet)\b|^dotnet\s+(test|build)\b|^python3?\s+-m\s+(pytest|unittest|mypy)\b/;

/** What may come before the program: environment assignments and wrappers that run a command (`timeout 60`). */
const PREFIX =
  /^(\s*[A-Za-z_][A-Za-z0-9_]*=\S*\s+|\s*(env|time|nice|timeout\s+\S+|sudo)\s+|\s*(heavy|rheavy|systemd-run)\b.*?\s--\s+)*/;

/**
 * Whether `command` runs a test, build, typecheck or lint (its output is a report, not something the agent asked to
 * read): any of its commands (split at `;`, `&&`, `||` and `|`) starts with one, after env assignments and wrappers.
 */
export function isRunnerCommand(command: string): boolean {
  return command.split(/;|&&|\|\||\|/).some((part) =>
    RUNNER.test(
      part
        .trim()
        .replace(PREFIX, '')
        .replace(/^cd\s+\S+\s*$/, ''),
    ),
  );
}

/** Both streams in one file, labelled. */
const logText = (answer: CommandAnswer): string =>
  `== stdout ==\n${answer.stdout}${answer.stdout.endsWith('\n') ? '' : '\n'}== stderr ==\n${answer.stderr}`;

/** Pure: the shaped answer, given where the whole output was saved. */
export function shapedCommandOutput(command: string, answer: CommandAnswer, logPath: string): ShapedCommandAnswer {
  const out = linesOf(answer.stdout).length;
  const err = linesOf(answer.stderr).length;
  const ended =
    answer.exitCode === null
      ? `stopped (${answer.termination}${answer.signal === null ? '' : `, ${answer.signal}`})`
      : `exit ${String(answer.exitCode)}`;
  const failed = answer.exitCode !== 0;
  const errors = failed ? errorLines(`${answer.stderr}\n${answer.stdout}`) : [];
  const shortCommand = command.length > 80 ? `${command.slice(0, 77)}...` : command;
  return {
    ...answer,
    stdout: headAndTail(answer.stdout, logPath),
    stderr: headAndTail(answer.stderr, logPath),
    summary: `${shortCommand}: ${ended} after ${String(answer.durationMs)} ms; ${String(out)} lines of stdout, ${String(err)} of stderr, ${String(errors.length)} ERROR line${errors.length === 1 ? '' : 's'}${answer.truncated ? '; the host cut the output short' : ''}`,
    errors,
    log: logPath,
  };
}

/** The answer to give: shaped when the switch is on, the output is long, and it is a runner's or a failure's. */
export async function shapeCommandOutput(
  ports: RuntimePorts,
  session: AgentSession,
  command: string,
  answer: CommandAnswer,
): Promise<CommandAnswer | ShapedCommandAnswer> {
  if (!isLong(answer.stdout) && !isLong(answer.stderr) && !isLong(`${answer.stdout}\n${answer.stderr}`)) return answer;
  if (answer.exitCode === 0 && !isRunnerCommand(command)) return answer;
  const port = await runnerOutputOn(ports, session);
  if (port === null) return answer;
  const log = await saveRunnerLog(ports, port, session, 'command', logText(answer));
  // No log the session can read: the whole output, never a cut one with no way to the rest.
  return log === null ? answer : shapedCommandOutput(command, answer, log);
}
