/**
 * The definition of done for an upgrade branch (A5.12): the project's STORED definition (read again at every check),
 * every command run as a background TEST JOB on the branch's tree (../test-runs over the lane: a snapshot of the tree,
 * placed on a machine, cached by tree and command), the tree as the workspace, the verdict recorded for the Done panel.
 * A project with no definition of done does NOT agree: an upgrade nothing checks is never offered.
 */
import {
  createDoneVerifier,
  type DoneCommandPort,
  type DoneVerifier,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import { jobCommand, worktreeWorkspace } from '../done-definitions/runner.ts';
import { definitionReader, recordVerdict } from '../done-definitions/service.ts';
import { projectTestJobs } from '../lanes/tool-ports.ts';
import type { UpgradeTree } from './branches.ts';

/** Each check a background test job on `tree` (no session: the watch runs as its person, on its own). */
function treeCommands(services: AppServices, project: OpenProject, tree: UpgradeTree): DoneCommandPort {
  return {
    async run({ command, files, expectExit, label }) {
      const started = services.now().getTime();
      // None named: the tree's own runner, planned by the job (../test-runs/commands.ts).
      const base = command ?? project.settings.testCommand;
      const tests = await projectTestJobs(services, project);
      const job = await tests.start({
        projectId: project.id,
        sessionId: null,
        laneId: tree.laneId,
        worktree: tree.worktree,
        branch: tree.branch,
        base: tree.base,
        ...jobCommand(base, files, expectExit),
        targeted: false,
        label: `dependency watch: ${label}`,
      });
      const settled = await tests.settled(job.id);
      const status = settled.status === 'queued' || settled.status === 'running' ? 'error' : settled.status;
      const summary = settled.summary;
      const detail =
        summary !== null && summary.total > 0
          ? `${String(summary.failed)} of ${String(summary.total)} failed on ${settled.snapshot.slice(0, 7)}`
          : `${settled.status} on ${settled.snapshot.slice(0, 7)}`;
      return { status, detail, jobId: settled.id, durationMs: services.now().getTime() - started };
    },
  };
}

export function upgradeVerifier(
  services: AppServices,
  project: OpenProject,
  treeOf: (branch: string) => UpgradeTree | undefined,
): DoneVerifier {
  const read = definitionReader(services);
  const now = (): number => services.now().getTime();
  return {
    async verify(task, signal) {
      const branch = task.id.slice(task.id.indexOf(':') + 1);
      const tree = treeOf(branch);
      if (tree === undefined) throw new Error(`the upgrade branch ${branch} has no tree here`);
      const runtime = createDoneVerifier(
        {
          definition: (projectId) => read(projectId),
          commands: treeCommands(services, project, tree),
          workspace: worktreeWorkspace(tree.worktree),
          preview: null,
          invariants: () => Promise.resolve([]),
          now,
        },
        { requireDefinition: true },
      );
      const verdict = await runtime.verify(task, signal);
      await recordVerdict(services, {
        projectId: task.projectId,
        taskId: task.id,
        sessionId: null,
        report: verdict.report,
      });
      return verdict;
    },
  };
}
