/** `/init`'s command runner over the tool host's `cmd.run` (the project's sandbox), each command with a timeout. */
import type { ToolHostPort } from '../ports.ts';
import type { CommandRunner } from './commands.ts';

export const INIT_COMMAND_TIMEOUT_MS = 300_000;

export function toolHostRunner(host: ToolHostPort, timeoutMs = INIT_COMMAND_TIMEOUT_MS): CommandRunner {
  return {
    async run(candidate, signal) {
      const result = await host.call(
        {
          tool: 'cmd.run',
          input: { command: candidate.command, ...(candidate.cwd === '.' ? {} : { cwd: candidate.cwd }), timeoutMs },
        },
        { signal },
      );
      if (!result.ok) return { exitCode: null, timedOut: false, durationMs: 0 };
      return {
        exitCode: result.output.exitCode,
        timedOut: result.output.termination === 'timeout',
        durationMs: result.output.durationMs,
      };
    },
  };
}
