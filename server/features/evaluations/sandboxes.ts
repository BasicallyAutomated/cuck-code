/**
 * Where evaluation tasks run (A4b.10): in SANDBOXES, not server-host folders (2026-11-17: sandboxed commands are
 * optional and default ON).
 *
 *  - the old hosted build: the runner's own sandbox (../sandboxes/service.ts › `ensure`, admitted through the fleet), one per
 *    task, its /work the task's folder; the check runs through the sandbox's processes (../code/sandbox-execution.ts)
 *    and the sandbox is stopped and its folder removed after the task;
 *  - local mode: the task's folder under bubblewrap (../sessions/local-sandbox.ts), no network, only that folder
 *    writable. `LOCAL_SANDBOX=off`, or a machine that cannot make the namespace, runs plain folders (the setting the
 *    person made, or the machine's limit).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createToolHost } from '../../../packages/tool-host/src/host/dispatch.ts';
import type { HostProcesses, ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import { NodeFs, NodeProcesses, NodeTestAdapter } from '../../../packages/tool-host/src/node/index.ts';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../../../packages/tool-host/src/policy/commands.ts';
import { sandboxExecution, type SandboxHandle } from '../code/sandbox-execution.ts';
import { SANDBOX_ENV } from '../code/execution.ts';
import type { SandboxService } from '../sandboxes/service.ts';
import { sandboxedProcesses } from '../sessions/local-sandbox.ts';
import { toolHostExecutor } from '../test-runs/executor.ts';
import { folderSandboxes, type EvalSandboxPort } from './runner.ts';

const SERVER_OWNER = '00000000-0000-0000-0000-000000000000';

const safeLabel = (label: string): string => label.replace(/[^a-z0-9-]/g, '-');

/** A tool host over `dir` whose commands run through `processes(inner)`; the check command is the host's test command. */
async function hostOver(
  dir: string,
  command: string,
  processes: (inner: HostProcesses) => HostProcesses,
  printedRoot?: string,
): Promise<ToolHost> {
  const fs = await NodeFs.create(dir);
  return createToolHost({
    name: 'cc-evaluations',
    version: '1.0.0',
    platform: process.platform,
    backend: {
      fs,
      processes: processes(new NodeProcesses(fs, null, { longLived: false })),
      tests: new NodeTestAdapter(fs, { command, ...(printedRoot === undefined ? {} : { printedRoot }) }),
    },
    paths: { rootAbsolute: fs.root },
    env: { host: { ...SANDBOX_ENV } },
    permissions: { mode: 'ask', commands: new CommandPolicy({ deny: [...DEFAULT_DENY_PATTERNS], allow: [] }) },
  });
}

/** Local mode: a folder per task, the check inside bubblewrap (`tool` is the probed binary). */
export function localSandboxes(root: string, tool: string): EvalSandboxPort {
  const plain = folderSandboxes(root);
  return {
    async open(label) {
      const base = await plain.open(label);
      return {
        ...base,
        where: 'local-sandbox',
        executor: toolHostExecutor((cwd, command) =>
          hostOver(cwd, command, (inner) => sandboxedProcesses(inner, tool, cwd)),
        ),
      };
    },
  };
}

export interface RunnerSandboxOptions {
  readonly sandboxes: SandboxService;
  readonly runnerId: string;
  readonly profile: string;
  /** The storage root the runner mounts from (its `projectRoot`); each task's folder is `<root>/server/<id>`. */
  readonly projectsRoot: string;
}

/** The old hosted build: one runner sandbox per task. */
export function runnerSandboxes(options: RunnerSandboxOptions): EvalSandboxPort {
  return {
    async open(label) {
      const projectId = randomUUID();
      const dir = path.join(options.projectsRoot, 'server', projectId);
      await mkdir(dir, { recursive: true, mode: 0o750 });
      const project = { scope: 'server' as const, ownerId: SERVER_OWNER, projectId };
      const ensure = async (): Promise<string> =>
        (
          await options.sandboxes.ensure({
            runnerId: options.runnerId,
            project,
            profile: options.profile,
            label: `evaluation ${safeLabel(label)}`,
            priority: 'unattended',
          })
        ).sandboxId;
      let current: Promise<string>;
      try {
        current = Promise.resolve(await ensure());
      } catch (error) {
        await rm(dir, { recursive: true, force: true });
        throw error;
      }
      const handle: SandboxHandle = {
        runnerId: options.runnerId,
        current: () => current,
        renew: () => {
          current = ensure();
          return current;
        },
      };
      const execution = sandboxExecution(options.sandboxes, handle);
      return {
        dir,
        where: 'runner',
        executor: toolHostExecutor((cwd, command) =>
          hostOver(cwd, command, () => execution.processes, execution.printedRoot),
        ),
        async close() {
          await options.sandboxes.stopProject(projectId).catch(() => 0);
          await rm(dir, { recursive: true, force: true });
        },
      };
    },
  };
}
