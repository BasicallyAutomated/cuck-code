/**
 * The `git` folder (A2.20, A2.30): `commit_changes`, the agent's one way to commit. It goes through the runtime's
 * `GitPort` (`CuckGitService`, the single sink): never straight to `main`, the project's pre-commit hook and the
 * secret scan first, a Conventional Commit message, and the provenance trailers (session, model, reviewer verdict,
 * lane) with the person as co-author. The host attaches `GIT_CONTEXT`: which tree a session commits in, and the
 * provenance it signs with. `merge_branch` (./merge.ts) rides on its own host port, `MERGE`.
 */
import { defineTool, defineToolSet, type AgentToolResult } from '../types.ts';
import { hostExtension, hostExtensionOf, objectInput } from '../agents/extension.ts';
import { MERGE, mergeTool } from './merge.ts';

export interface GitToolContext {
  /** The worktree the session works in (its lane's), or null when it has none to commit in. */
  worktreeFor(sessionId: string): Promise<string | null>;
  /** `Cuck-Session`, `Cuck-Model`, `Cuck-Reviewer`, `Cuck-Lane` for the session's next commit. */
  provenanceFor(sessionId: string): Promise<Readonly<Record<string, string>>>;
}

export const GIT_CONTEXT = hostExtension<GitToolContext>('git');

const input = objectInput(
  {
    message: {
      type: 'string',
      max: 4000,
      description: 'A Conventional Commit message: `type(scope): subject`, then a blank line and the why.',
    },
    paths: {
      type: 'strings',
      maxItems: 500,
      maxLength: 1000,
      description: 'Only these paths (root-relative). Omit to commit everything changed in your lane’s tree.',
    },
  },
  ['message'],
);

export const toolset = defineToolSet('git', (context) => {
  const git = context.ports.git;
  const host = hostExtensionOf(context.ports, GIT_CONTEXT);
  const merge = hostExtensionOf(context.ports, MERGE);
  const merging = merge === null ? [] : [mergeTool(merge)];
  if (git === null || host === null) return merging;
  return [
    ...merging,
    defineTool({
      name: 'commit_changes',
      description:
        'Commits your lane’s changes on its own branch (never on main: main moves only through the merge queue). The project’s pre-commit hook and a secret scan run first; a hook failure or anything that looks like a secret refuses the commit, says where, and leaves your tree and index exactly as they were. The message must be a Conventional Commit. Provenance trailers and the person you work for as co-author are added for you.',
      input: input.schema,
      inputJsonSchema: input.json,
      readOnly: false,
      effect: 'vcs',
      tier: 1,
      target: (args) => args.message.split('\n')[0] ?? '',
      async execute(run, args): Promise<AgentToolResult<{ readonly sha: string }>> {
        const worktree = await host.worktreeFor(run.session.id);
        if (worktree === null)
          return { ok: false, reason: 'gap', message: 'this session has no lane tree to commit in' };
        try {
          const committed = await git.commit({
            worktree,
            message: args.message,
            paths: args.paths ?? null,
            trailers: await host.provenanceFor(run.session.id),
          });
          return { ok: true, value: committed };
        } catch (error) {
          return {
            ok: false,
            reason: 'refused',
            message: error instanceof Error ? error.message : 'the commit failed',
          };
        }
      },
    }),
  ];
});
