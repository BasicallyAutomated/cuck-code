/**
 * The folder an app keeps its project data in (plans, knowledge, lane trees, the worker's sync bundles): a dot-folder
 * at the project's root, named by the host's brand (`projectFolderOf` in brand/derive.ts; the reference server's
 * PROJECT_FOLDER). The runtime never names a product: a host passes the folder, and every path below derives from it.
 */
import { isAppFolder } from './tools/instructions/index.ts';

export interface ProjectFolders {
  /** The folder itself (`.acme`). */
  readonly root: string;
  /** `/init`'s documents, the accepted invariants and tripwires, the manifest. */
  readonly knowledgeDir: string;
  /** One Markdown file per plan. */
  readonly plansDir: string;
  /** `plansDir` with a trailing slash: what a path must start with to be a plan file. */
  readonly plansPrefix: string;
  /** Lane trees on the hub's own disk (other trees: never part of the project's changes). */
  readonly worktreesDir: string;
  readonly worktreesPrefix: string;
  /** The person's instructions for the agent, kept in the folder (`rules.md`). */
  readonly rulesFile: string;
}

/** The paths under a project data folder. Throws for anything but one dot-folder name. */
export function projectFolders(root: string): ProjectFolders {
  if (!isAppFolder(root)) throw new Error(`not a project folder: ${root}`);
  return {
    root,
    knowledgeDir: `${root}/knowledge`,
    plansDir: `${root}/plans`,
    plansPrefix: `${root}/plans/`,
    worktreesDir: `${root}/worktrees`,
    worktreesPrefix: `${root}/worktrees/`,
    rulesFile: `${root}/rules.md`,
  };
}
