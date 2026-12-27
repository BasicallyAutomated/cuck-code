/**
 * `merge_branch` (backlog E1-lanes-git-04): a branch merged into the session's checked-out branch with the merge
 * queue integrator's help. The host attaches `MERGE` (server: server/features/lanes/integrator/merge-port.ts, over
 * ./assist.ts there); without it the tool is not offered.
 *
 * On a conflict the agent gets each file's hunks in diff3 form (ours / base / theirs), the hunks the integrator's judge
 * resolves by rule already written (a file with nothing left staged), and generated files named with the command that
 * regenerates them instead of hunks. Calling it again with no branch stages what the agent resolved and commits the
 * merge, never while a conflict marker is left. Nothing is forced: a dirty tree is refused before the merge starts.
 */
import { defineTool, type AgentToolResult } from '../types.ts';
import { hostExtension, objectInput } from '../agents/extension.ts';

export interface MergeConflictView {
  readonly file: string;
  readonly status: string;
  readonly kind: 'text' | 'generated' | 'other';
  readonly hunks: number;
  readonly diff3: string | null;
  readonly regenerate: string | null;
}

export interface MergeView {
  readonly outcome: 'merged' | 'fast_forward' | 'up_to_date' | 'conflicted' | 'resolved' | 'aborted';
  readonly head: string | null;
  readonly resolvedByRule: readonly { readonly file: string; readonly rules: readonly string[] }[];
  readonly conflicts: readonly MergeConflictView[];
  readonly message: string;
}

export interface MergeRequest {
  readonly action: 'merge' | 'continue' | 'abort';
  readonly branch: string | null;
  readonly resolve: boolean;
}

export interface MergeToolPort {
  merge(
    sessionId: string,
    request: MergeRequest,
  ): Promise<{ readonly ok: true; readonly value: MergeView } | { readonly ok: false; readonly reason: string }>;
}

export const MERGE = hostExtension<MergeToolPort>('git-merge');

const input = objectInput(
  {
    branch: {
      type: 'string',
      max: 250,
      description:
        'The branch (or commit) to merge into your checked-out branch. Omit to continue a merge in progress.',
    },
    resolve: {
      type: 'boolean',
      description:
        'Write the resolution of hunks the integrator resolves by rule (same change, whitespace, one side unchanged, both only added). Default true.',
    },
    abort: { type: 'boolean', description: 'Abort the merge in progress (git merge --abort).' },
  },
  [],
);

export function mergeTool(port: MergeToolPort) {
  return defineTool({
    name: 'merge_branch',
    description:
      'Merges a branch into your checked-out branch. A clean merge is committed. On a conflict nothing is committed: you get each conflicted file’s hunks (ours / base / theirs), the trivial hunks already resolved, and generated files (lockfiles, *.generated.*) named with the command that regenerates them: regenerate those, never hand-merge them. Edit the remaining hunks (never hand-edit around markers you have not read), then call again with no branch: resolved files are staged and the merge is committed, never while a conflict marker is left. The tree must be committed before a merge starts.',
    input: input.schema,
    inputJsonSchema: input.json,
    readOnly: false,
    effect: 'vcs',
    tier: 1,
    target: (args) => (args.abort === true ? 'abort merge' : (args.branch ?? 'continue merge')),
    async execute(run, args): Promise<AgentToolResult<MergeView>> {
      const branch = args.branch ?? null;
      const action = args.abort === true ? 'abort' : branch === null ? 'continue' : 'merge';
      const answer = await port.merge(run.session.id, { action, branch, resolve: args.resolve ?? true });
      return answer.ok ? answer : { ok: false, reason: 'refused', message: answer.reason };
    },
  });
}
