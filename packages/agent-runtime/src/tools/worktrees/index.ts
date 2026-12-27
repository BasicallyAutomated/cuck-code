/**
 * The `worktrees` folder (devices D8): `list_worktrees`, a read, `create_worktree`, a branch tree of the agent's own on
 * the hub's local disk (`<WORKTREES_ROOT>/<projectId>/<branch, / as _>`, never inside the project folder, which may be
 * a network share), and `wipe_worktree`, a write the session's gate asks about like any action that deletes things.
 *
 * A project's CANONICAL repository (its folder under the projects root, the main branch) is never a working tree:
 * nothing here lists it as one or can wipe it. Every other tree is in one registry, on the hub or a paired device
 * (src/api/contract/worktrees.ts on the host). A wipe of a tree that holds work (uncommitted files, or commits the
 * canonical repository lacks; an unknown count counts as work) needs `mode`: `save` commits and collects that work
 * into the canonical repository first, `discard` drops it. Without one, the host answers `needs_choice` and nothing
 * is deleted: the model is told to ask the person. A tree on an offline device is QUEUED and wiped when it connects.
 *
 * The host attaches the port as `WORKTREES` (server: server/features/machines/worktrees-tool-port.ts); without one the
 * folder offers no tool.
 */
import { defineTool, defineToolSet, type AgentToolResult } from '../types.ts';
import { hostExtension, hostExtensionOf, objectInput } from '../agents/extension.ts';
import type { AgentSession } from '../../types.ts';

/** One working tree as the model sees it. */
export interface WorktreeView {
  readonly id: string;
  readonly projectId: string;
  /** The device's name ("hub" for the server itself) and whether it is connected now. */
  readonly device: string;
  readonly deviceOnline: boolean;
  /** A paired machine's id, or null for the hub. */
  readonly machineId: string | null;
  readonly path: string;
  readonly branch: string;
  readonly purpose: string;
  /** active | missing | wipe_queued | wiping | failed. */
  readonly status: string;
  /** Null while unknown (counts as work). */
  readonly dirtyFiles: number | null;
  readonly ahead: number | null;
  readonly behind: number | null;
  /** A wipe needs `mode` (save or discard): it has uncommitted files or commits the canonical repo lacks. */
  readonly holdsWork: boolean;
  readonly lastSeenAt: string | null;
  /** Declared local inputs this tree's device could not provide (empty: all there, or none declared). */
  readonly missingInputs: readonly string[];
  readonly wipeError: string | null;
}

export interface ProjectTreesView {
  readonly projectId: string;
  /** The canonical repository: never a working tree, never wipeable. */
  readonly canonical: { readonly path: string; readonly branch: string; readonly head: string | null };
  readonly trees: readonly WorktreeView[];
}

export interface DeviceTreesView {
  readonly machineId: string;
  readonly name: string;
  readonly online: boolean;
  readonly trees: readonly WorktreeView[];
  /** Wipes waiting for it to connect. */
  readonly queued: number;
  /** Trees on it of projects the person cannot read (counted, never named). */
  readonly hidden: number;
}

export type WipeMode = 'save' | 'discard';

/** What `create_worktree` asks for: a branch (made from `base` when new) in a tree on the hub. */
export interface CreateTreeInput {
  readonly projectId: string;
  readonly branch: string;
  /** The canonical branch or commit a new branch starts from (null: the main branch). */
  readonly base: string | null;
}

/** What a wipe did to the tree (the host's answer, words kept). */
export interface WipeView {
  readonly treeId: string;
  /** wiped | queued | needs_choice | refused. */
  readonly outcome: string;
  /** Why it was refused (canonical, already_wiped, wiping, not_cuck_tree, changed, forbidden, failed), else null. */
  readonly refusal: string | null;
  readonly dirtyFiles: number | null;
  readonly ahead: number | null;
  /** `save`: the canonical branch the work went to. */
  readonly savedTo: string | null;
  readonly error: string | null;
}

/** A refusal the host answers instead of a value: `withheld` (no access, or no such tree: the same answer). */
export type TreesAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'withheld' | 'refused' | 'failed'; readonly message: string };

export interface WorktreesToolPort {
  /** A project's trees (the session's project when `projectId` is the session's). */
  listProject(session: AgentSession, projectId: string): Promise<TreesAnswer<ProjectTreesView>>;
  /** A device's trees: a machine id, or `hub`. */
  listDevice(session: AgentSession, machineId: string): Promise<TreesAnswer<DeviceTreesView>>;
  /** Wipes one tree of a project (never the canonical repository: the host refuses it too). */
  wipe(
    session: AgentSession,
    input: { readonly projectId: string; readonly treeId: string; readonly mode: WipeMode | null },
  ): Promise<TreesAnswer<WipeView>>;
  /**
   * Makes a tree on the hub, recorded in the registry like every other (so `list_worktrees` shows it and
   * `wipe_worktree` removes it). Absent: the host makes none, and the folder offers no `create_worktree`.
   */
  create?(session: AgentSession, input: CreateTreeInput): Promise<TreesAnswer<WorktreeView>>;
}

export const WORKTREES = hostExtension<WorktreesToolPort>('worktrees');

const listInput = objectInput(
  {
    projectId: { type: 'string', max: 64, description: 'A project’s trees (default: this session’s project).' },
    machineId: {
      type: 'string',
      max: 64,
      description: 'A device’s trees instead: a machine id from list_machines, or "hub" for the server itself.',
    },
  },
  [],
);

const wipeInput = objectInput(
  {
    treeId: { type: 'string', max: 64, description: 'The tree’s id from list_worktrees (never the canonical repo).' },
    projectId: { type: 'string', max: 64, description: 'Its project (default: this session’s project).' },
    mode: {
      type: 'string',
      max: 7,
      description:
        'Only for a tree that holds work (holdsWork): "save" commits and collects its work into the canonical repository first, "discard" drops it. Ask the person which; never pick for them.',
    },
  },
  ['treeId'],
);

const createInput = objectInput(
  {
    branch: {
      type: 'string',
      max: 200,
      description:
        'The branch to work on, e.g. "agent/fix-login": made from base when it does not exist yet. Never the main branch.',
    },
    base: {
      type: 'string',
      max: 200,
      description: 'The canonical branch or commit a new branch starts from (default: the main branch).',
    },
    projectId: { type: 'string', max: 64, description: 'Its project (default: this session’s project).' },
  },
  ['branch'],
);

export const CREATE_WORKTREE_DESCRIPTION =
  'Makes a working tree of your own for a branch: a `git worktree add` of the project’s canonical repository on the ' +
  'server’s local disk (<worktrees root>/<project>/<branch, / as _>), never inside the project folder. Use it instead ' +
  'of running `git worktree add` yourself: a tree inside the project folder is slow (it may be a network share) and ' +
  'every whole-project search walks it. Answers the tree, with its id and path: work there with commands (e.g. ' +
  '`cd <path>`; package installs there use a store on the same local disk). list_worktrees lists it; remove it with ' +
  'wipe_worktree once its work is merged.';

export const LIST_WORKTREES_DESCRIPTION =
  'Lists working trees: a project’s (default this session’s project), or one device’s with machineId ("hub" for the ' +
  'server). Each tree says its device, folder, branch, commits ahead of and behind the canonical branch, uncommitted ' +
  'files, status (active, missing, wipe_queued, wiping, failed), when its device last reported it, local inputs it ' +
  'lacks, and holdsWork (a wipe then needs the person to choose save or discard). A project answer also names its ' +
  'canonical repository, which is NOT a working tree and can never be wiped. Reads only.';

export const WIPE_WORKTREE_DESCRIPTION =
  'Wipes one working tree (deletes its folder on its device) by its id from list_worktrees. Never the canonical ' +
  'repository. A tree that holds work (uncommitted files or commits the canonical repository lacks) is not wiped ' +
  'without mode: the answer is needs_choice, and you must ask the person whether to save that work to the canonical ' +
  'repository first (mode "save", as a wip/<device>/<branch> branch) or discard it (mode "discard"). A tree on an ' +
  'offline device is queued and wiped when it connects. Every wipe is audited.';

/** Ids the canonical repository might be called by: never sent to the host as a tree. */
const CANONICAL_NAMES: ReadonlySet<string> = new Set(['canonical', 'main', 'master', 'origin', 'root', 'repo']);

export function wipeTarget(args: { readonly treeId: string; readonly projectId?: string; readonly mode?: string }) {
  const how = args.mode === 'save' ? ', saving its work first' : args.mode === 'discard' ? ', discarding its work' : '';
  return `wipe working tree ${args.treeId}${args.projectId === undefined ? '' : ` of project ${args.projectId}`}${how}`;
}

export const toolset = defineToolSet('worktrees', (context) => {
  const port = hostExtensionOf(context.ports, WORKTREES);
  if (port === null) return [];
  return [
    defineTool({
      name: 'list_worktrees',
      description: LIST_WORKTREES_DESCRIPTION,
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'vcs',
      tier: 1,
      target: (args) =>
        args.machineId === undefined
          ? `worktrees of ${args.projectId ?? 'this project'}`
          : `worktrees on ${args.machineId}`,
      // A device's report is its words in the session (../../gate/cross-machine.ts).
      machineOf: (args) => args.machineId ?? null,
      async execute(run, args): Promise<AgentToolResult<ProjectTreesView | DeviceTreesView>> {
        if (args.machineId !== undefined && args.projectId !== undefined)
          return { ok: false, reason: 'invalid', message: 'give projectId or machineId, not both' };
        const answer =
          args.machineId === undefined
            ? await port.listProject(run.session, args.projectId ?? run.session.projectId)
            : await port.listDevice(run.session, args.machineId);
        return answer;
      },
    }),
    ...(port.create === undefined
      ? []
      : [
          defineTool({
            name: 'create_worktree',
            description: CREATE_WORKTREE_DESCRIPTION,
            input: createInput.schema,
            inputJsonSchema: createInput.json,
            readOnly: false,
            effect: 'vcs',
            tier: 1,
            target: (args) =>
              `make a working tree of ${args.branch}${args.projectId === undefined ? '' : ` in project ${args.projectId}`}`,
            async execute(run, args): Promise<AgentToolResult<WorktreeView>> {
              const answer = await port.create?.(run.session, {
                projectId: args.projectId ?? run.session.projectId,
                branch: args.branch,
                base: args.base ?? null,
              });
              return answer ?? { ok: false, reason: 'gap', message: 'no working trees here' };
            },
          }),
        ]),
    defineTool({
      name: 'wipe_worktree',
      description: WIPE_WORKTREE_DESCRIPTION,
      input: wipeInput.schema,
      inputJsonSchema: wipeInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 2,
      target: wipeTarget,
      // Deletes a folder on the tree's device: after another machine's output it goes past the cross-machine check
      // (the tree stands for its device, which is only known once listed).
      machineOf: (args) => `worktree:${args.projectId ?? ''}/${args.treeId}`,
      answeredByServer: true,
      async execute(run, args): Promise<AgentToolResult<WipeView>> {
        const mode = args.mode ?? null;
        if (mode !== null && mode !== 'save' && mode !== 'discard')
          return { ok: false, reason: 'invalid', message: 'mode is "save" or "discard"' };
        const projectId = args.projectId ?? run.session.projectId;
        // The canonical repository is not a tree: refused here before anything reaches the host (which refuses it too).
        const listed = await port.listProject(run.session, projectId);
        if (!listed.ok) return listed;
        const canonical = listed.value.canonical;
        if (
          CANONICAL_NAMES.has(args.treeId.toLowerCase()) ||
          args.treeId === canonical.path ||
          args.treeId === canonical.branch
        )
          return {
            ok: false,
            reason: 'refused',
            message: 'the canonical repository is not a working tree and can never be wiped',
          };
        const tree = listed.value.trees.find((candidate) => candidate.id === args.treeId);
        if (tree === undefined)
          return {
            ok: false,
            reason: 'withheld',
            message: `no working tree ${args.treeId} you may see in this project`,
          };
        const answer = await port.wipe(run.session, { projectId, treeId: args.treeId, mode });
        if (!answer.ok) return answer;
        if (answer.value.outcome === 'needs_choice')
          return {
            ok: false,
            reason: 'refused',
            message: `not wiped: it holds work (${String(answer.value.dirtyFiles ?? '?')} uncommitted files, ${String(answer.value.ahead ?? '?')} commits not in the canonical repository). Ask the person whether to save it first (mode "save") or discard it (mode "discard").`,
          };
        if (answer.value.outcome === 'refused')
          return {
            ok: false,
            reason: 'refused',
            message: `not wiped (${answer.value.refusal ?? 'refused'})${answer.value.error === null ? '' : `: ${answer.value.error}`}`,
          };
        return answer;
      },
    }),
  ];
});
