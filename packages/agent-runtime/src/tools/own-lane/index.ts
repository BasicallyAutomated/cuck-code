/**
 * `work_in_own_lane` (2026-12-11): the chat's agent moves its chat into a lane of its own,
 * the same as the person's on the chat: a worktree and `session/…` branch from the folder's
 * branch, that keeps up with it and merges itself back. A reply's tools are fixed when it starts, so the move takes
 * effect at the next reply, which the host starts by itself once this one has ended (the agent ends this reply). A worker
 * never moves its chat: its own lane comes from start_subagent's `lane`.
 */
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import type { AgentSession } from '../../types.ts';

export const OWN_LANE_FOLDER = 'own-lane';
export const WORK_IN_OWN_LANE = 'work_in_own_lane';

export interface OwnLaneAnswer {
  /** The lane's branch and the branch it merges back into. */
  readonly branch: string;
  readonly base: string;
  /** False: the chat already had this lane. */
  readonly opened: boolean;
  /** What the agent should do now, in one line. */
  readonly next: string;
}

type LaneAnswer =
  { readonly ok: true; readonly value: OwnLaneAnswer } | { readonly ok: false; readonly reason: string };

export interface OwnLaneAccess {
  open(session: AgentSession, reason: string, signal: AbortSignal): Promise<LaneAnswer>;
  /** Joins another open lane of the project (its id from list_lanes), leaving any lane the chat is in now. */
  readonly join?: (session: AgentSession, laneId: string, reason: string, signal: AbortSignal) => Promise<LaneAnswer>;
  /** Leaves the lane the chat works in, back to the project folder. */
  readonly leave?: (session: AgentSession, reason: string, signal: AbortSignal) => Promise<LaneAnswer>;
}

const input = object({
  reason: f.string(
    'Why this chat needs its own lane (the person asked, or the work must stay off the shared folder).',
    {
      min: 3,
      max: 400,
    },
  ),
});

const joinInput = object({
  lane_id: f.string('The lane to join: its id from list_lanes.', { min: 1, max: 100 }),
  reason: f.string('Why this chat joins that lane (the person asked, or it works on that lane’s work).', {
    min: 3,
    max: 400,
  }),
});
const leaveInput = object({
  reason: f.string('Why this chat leaves its lane.', { min: 3, max: 400 }),
});

export function createOwnLaneToolSet(access: OwnLaneAccess): ToolSet {
  const { join, leave } = access;
  return defineToolSet(OWN_LANE_FOLDER, () => [
    ...(join === undefined
      ? []
      : [
          defineTool({
            name: 'join_lane',
            description:
              'Moves this chat into another open lane of this project (its id from list_lanes): this chat then works ' +
              'in that lane’s worktree and branch, beside the chat that works there, and leaves any lane it is in now. ' +
              'It takes effect at your NEXT reply, which starts by itself: make no more changes in this reply, end it ' +
              'with a short note.',
            input: joinInput.schema,
            inputJsonSchema: joinInput.json,
            readOnly: true,
            effect: 'execute',
            tier: 1,
            target: (value) => `join lane ${value.lane_id}`,
            async execute(context, value): Promise<AgentToolResult<OwnLaneAnswer>> {
              const answer = await join(context.session, value.lane_id.trim(), value.reason.trim(), context.signal);
              return answer.ok
                ? { ok: true, value: answer.value }
                : { ok: false, reason: 'refused', message: answer.reason };
            },
          }),
        ]),
    ...(leave === undefined
      ? []
      : [
          defineTool({
            name: 'leave_lane',
            description:
              'Takes this chat out of the lane it works in, back to the project folder. Work committed on the lane ' +
              'stays on its branch: mark_lane_ready first to merge it back, or the person merges or discards it from ' +
              'the lane’s card. Takes effect at your NEXT reply, which starts by itself.',
            input: leaveInput.schema,
            inputJsonSchema: leaveInput.json,
            readOnly: true,
            effect: 'execute',
            tier: 1,
            target: () => 'leave lane',
            async execute(context, value): Promise<AgentToolResult<OwnLaneAnswer>> {
              const answer = await leave(context.session, value.reason.trim(), context.signal);
              return answer.ok
                ? { ok: true, value: answer.value }
                : { ok: false, reason: 'refused', message: answer.reason };
            },
          }),
        ]),
    defineTool({
      name: WORK_IN_OWN_LANE,
      description:
        'Moves this chat into its own lane: a git worktree and branch of its own, from the branch the project folder is ' +
        'on, that merges itself back once its work is committed and its tree is clean. Use it when the person asks you ' +
        'to work in a lane, a branch or a worktree, or when your work must stay apart from the shared project folder. ' +
        'It takes effect at your NEXT reply, which starts by itself: make no more changes in this reply, end it with a ' +
        'short note. Never make a worktree yourself. A worker gets its own lane from start_subagent’s `lane` instead.',
      input: input.schema,
      inputJsonSchema: input.json,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (value) => `own lane: ${value.reason}`.slice(0, 300),
      async execute(context, value): Promise<AgentToolResult<OwnLaneAnswer>> {
        const answer = await access.open(context.session, value.reason.trim(), context.signal);
        return answer.ok ? { ok: true, value: answer.value } : { ok: false, reason: 'refused', message: answer.reason };
      },
    }),
  ]);
}
