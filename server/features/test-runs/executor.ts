/**
 * Runs a test command on a snapshot through a tool host (A2.22), so a background run parses its results exactly
 * like the Code tab's own `test.run` (TAP, JUnit, the summary). Local mode and the tests use the Node host on this
 * machine; the old hosted build passes `makeHost` that builds the host over the project's sandbox.
 */
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import type { TestRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { TestExecutor } from './service.ts';

const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;

export function toolHostExecutor(
  makeHost: (cwd: string, command: string) => Promise<ToolHost> = (cwd, command) =>
    createNodeToolHost({ root: cwd, tests: { command }, git: false, pty: null }),
): TestExecutor {
  return {
    async run({ cwd, command, files, signal }) {
      const full = files === null || files.length === 0 ? command : `${command} ${files.map(quote).join(' ')}`;
      const host = await makeHost(cwd, full);
      try {
        // The person's (or the agent's, through the gate) consent covers the run already: `run_tests` is the call.
        const result = await host.call(
          { id: 'bg-test', tool: 'test.run', input: { command: full } },
          { signal, grant: true },
        );
        if (!result.ok) {
          return {
            status: 'error',
            summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
            suites: [],
            format: 'none',
            exitCode: null,
            output: `${result.error.code}: ${result.error.message}`,
          };
        }
        // `ToolHost.call` answers the union of every tool's output; this call was `test.run`.
        return result.output as TestRunOutput;
      } finally {
        await host.dispose();
      }
    },
  };
}
