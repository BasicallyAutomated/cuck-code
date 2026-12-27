/**
 * The hermetic profile for background tests (A3.29): `hermeticExecutor(inner)` wraps any `TestExecutor` that runs on
 * THIS machine (the Node tool host of local mode, a worker, the merge gate) so every run goes through
 * runner/src/hermetic: a fresh run folder, a scrubbed environment, the recording openers, the run's own egress proxy
 * with the declared hosts only, a namespace where the machine can make one, and every breach reported as a failed
 * check naming its test (./report.ts). Composition, not a service change:
 *
 *   new TestJobService({ …, executor: hermeticExecutor(toolHostExecutor()) })
 *
 * A run in a project's container sandbox is already held by the sandbox (no network but its egress proxy, its own
 * filesystem); this profile is for the runs that are not.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { HermeticDeps, HermeticLocale, Isolation } from '../../../../runner/src/hermetic/index.ts';
import { startHermeticRun } from '../../../../runner/src/hermetic/index.ts';
import type { TestRunOutput } from '../../../../packages/tool-host/src/protocol/tools.ts';
import type { TestExecutor } from '../types.ts';
import { withBreaches } from './report.ts';

export interface HermeticExecutorOptions {
  /** Where run folders are made (default: the system temp folder). Each run's folder is removed after it. */
  readonly root?: string;
  /** The hosts a run in `cwd` declares (default: none). */
  readonly hosts?: (cwd: string) => Promise<readonly string[]> | readonly string[];
  readonly isolation?: 'auto' | Isolation;
  /** The home to protect (default: the account's own); a verify passes a stand-in. */
  readonly realHome?: string;
  /** More folders a run may read under the home (a shared node_modules, a tool cache). */
  readonly readable?: readonly string[];
  readonly locale?: HermeticLocale;
  /** For the verify's mutants only. */
  readonly deps?: HermeticDeps;
  /** For the verify's mutants only: how breaches reach the output. */
  readonly report?: typeof withBreaches;
}

export function hermeticExecutor(inner: TestExecutor, options: HermeticExecutorOptions = {}): TestExecutor {
  return {
    async run({ cwd, command, files, signal }) {
      const root = options.root ?? path.join(os.tmpdir(), 'hermetic-runs');
      await mkdir(root, { recursive: true });
      const runDir = await mkdtemp(path.join(root, 'run-'));
      const declare = options.hosts;
      const hosts =
        declare === undefined
          ? []
          : await Promise.resolve()
              .then(() => declare(cwd))
              .catch(async (error: unknown) => {
                await rm(runDir, { recursive: true, force: true });
                throw error;
              });
      // startHermeticRun removes the run's folder itself when it refuses (an invalid host, no namespace).
      const run = await startHermeticRun(
        {
          cwd,
          runDir,
          hosts,
          ...(options.isolation === undefined ? {} : { isolation: options.isolation }),
          ...(options.realHome === undefined ? {} : { realHome: options.realHome }),
          ...(options.readable === undefined ? {} : { readable: options.readable }),
        },
        options.deps,
      );
      let output: TestRunOutput;
      try {
        // The inner executor runs the launcher's line as the whole command: the test files ride on it, quoted.
        output = await inner.run({ cwd, command: run.line(command, files ?? []), files: null, signal });
      } catch (error) {
        await run.finish();
        throw error;
      }
      const report = await run.finish();
      return (options.report ?? withBreaches)(output, report, options.locale ?? 'en');
    },
  };
}
