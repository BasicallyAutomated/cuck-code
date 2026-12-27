/**
 * The upgrade branch (A5.12's `UpgradeBranchPort`) over the lanes service (../lanes): a LANE of the project on its own
 * branch (`deps/upgrade-<plan>`) and worktree, opened from the project's HEAD through the git service the lanes use
 * (the branch rules hold, the branch is the project's own). The lockfile (and `package.json`'s exact, `^` and `~`
 * ranges) get the new versions in the lane's tree, committed there; the task the definition of done checks is that
 * change, on that tree (./verifier.ts).
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DoneTask } from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { OpenProject } from '../code/workspace.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import type { AppServices } from '../../core/module.ts';
import { applyUpgrades, bumpManifest } from './lockfile.ts';
import { planKey, type UpgradeBranchPort, type UpgradeChange } from './watch.ts';

/** Where an opened upgrade branch's tree is (what the verifier runs the checks on). */
export interface UpgradeTree {
  readonly laneId: string;
  readonly branch: string;
  readonly base: string;
  readonly worktree: string;
}

export const LOCKFILES = ['package-lock.json', 'pnpm-lock.yaml'] as const;
export const WATCH_SESSION = 'dependency-watch';

export const branchOf = (projectId: string, changes: readonly UpgradeChange[]): string =>
  `deps/upgrade-${createHash('sha256').update(planKey(projectId, changes)).digest('hex').slice(0, 10)}`;

async function readIfThere(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function laneUpgradeBranches(
  services: AppServices,
  project: OpenProject,
  opened: Map<string, UpgradeTree>,
): UpgradeBranchPort {
  return {
    async open({ projectId, changes }) {
      const { git, lanes } = await laneWorkspacesOf(services).lanes(project);
      const branch = branchOf(projectId, changes);
      const { lane } = await lanes.open({
        projectId,
        title: `Dependency upgrade: ${changes.map((c) => `${c.name} ${c.to}`).join(', ')}`.slice(0, 200),
        branch,
        base: 'HEAD',
        claims: [...LOCKFILES, 'package.json'],
        mode: 'acceptEdits',
        workers: [],
        openedBy: null,
      });
      const tree = lane.tree.path;
      const changed: string[] = [];
      for (const name of LOCKFILES) {
        const file = path.join(tree, name);
        const text = await readIfThere(file);
        if (text === null) continue;
        const next = applyUpgrades(name, text, changes);
        if (next !== text) {
          await writeFile(file, next, 'utf8');
          changed.push(name);
        }
      }
      const manifest = await readIfThere(path.join(tree, 'package.json'));
      if (manifest !== null) {
        const next = bumpManifest(manifest, changes);
        if (next !== manifest) {
          await writeFile(path.join(tree, 'package.json'), next, 'utf8');
          changed.push('package.json');
        }
      }
      const names = changes.map((c) => c.name).join(', ');
      await git.commit({
        worktree: tree,
        message: `chore(deps): upgrade ${names}`.slice(0, 100),
        paths: changed,
        trailers: { 'Cuck-Automation': 'dependency-watch' },
      });
      opened.set(branch, { laneId: lane.id, branch, base: lane.baseCommit, worktree: tree });
      const task: DoneTask = {
        id: `${WATCH_SESSION}:${branch}`,
        sessionId: WATCH_SESSION,
        projectId,
        changedPaths: changed,
        addedTests: [],
      };
      return { branch, task };
    },
  };
}
