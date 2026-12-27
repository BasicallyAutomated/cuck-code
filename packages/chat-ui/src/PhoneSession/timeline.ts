/**
 * The phone's progress timeline (A2.38, § Phones in portrait › the agent from the phone): a session's transcript as
 * one list, oldest first — what the person asked, and each reply as the rows of the chat kit's one model of a reply
 * (../reply/flow.ts: `replyFlowOf`, `flowRows`, the same rows the desk transcript draws), one entry per row, in the
 * order they came: its reasoning (a collapsed line), each stretch of its words, each tool it called, each thing it did
 * as a one-line step with its status. What waits for the person (a permission request, a proposed edit) is marked so
 * the view draws it as a large card in its place. Only how a row looks is the phone's own (2026-11-30, the owner:
 *: the
 * phone drew every step first, then all the words, and no reasoning at all). Pure: the same messages always give
 * the same entries.
 */
import { flowRowKey, replyFlowOf, replyRowKey, type FlowRow, type ReplyFlowOptions } from '../reply/flow.ts';
import type { AgentPart, Message } from '../types.ts';

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'waiting' | 'skipped';

type Row<K extends FlowRow['kind']> = Extract<FlowRow, { readonly kind: K }>;

export type TimelineEntry =
  | {
      readonly kind: 'asked';
      readonly id: string;
      /** The person's message it is (a host draws its actions by it). */
      readonly message: Message;
      readonly text: string;
      readonly at: string;
    }
  /** One stretch of a reply's words (its row `item`: its render document and its text so far). */
  | {
      readonly kind: 'said';
      readonly id: string;
      /** The reply it is words of (a host renders its markdown by it). */
      readonly message: Message;
      readonly item: Row<'text'>;
      readonly text: string;
      readonly at: string;
      readonly streaming: boolean;
      /** The reply's last stretch of words: its message actions go under it. */
      readonly last: boolean;
    }
  /** One stretch of a reply's reasoning, where it came. */
  | {
      readonly kind: 'thinking';
      readonly id: string;
      readonly message: Message;
      readonly item: Row<'thinking'>;
      readonly at: string;
    }
  /** One tool the reply called (a call no agent card already shows), with its result once in. */
  | {
      readonly kind: 'tool';
      readonly id: string;
      readonly message: Message;
      readonly item: Row<'tool'>;
      readonly at: string;
    }
  /** A reply's folded calls (and the reasoning between them) as one row: only when the host folds (`flowRows`). */
  | {
      readonly kind: 'tools';
      readonly id: string;
      readonly message: Message;
      readonly row: Row<'group'>;
      readonly at: string;
    }
  | {
      readonly kind: 'step';
      readonly id: string;
      readonly part: AgentPart;
      readonly status: StepStatus;
      readonly at: string;
    }
  | {
      readonly kind: 'approval';
      readonly id: string;
      readonly part: Extract<AgentPart, { type: 'permission_request' | 'file_edit' }>;
      readonly at: string;
    }
  /** A compaction of the conversation (read from the session's history), drawn as a divider. */
  | {
      readonly kind: 'compaction';
      readonly id: string;
      readonly part: Extract<NonNullable<Message['parts']>[number], { type: 'compaction' }>;
      readonly at: string;
    }
  /** A divider the host places between entries (a cleared conversation's "view earlier"), drawn by the host. */
  | {
      readonly kind: 'divider';
      readonly id: string;
      readonly at: string;
    };

/** A step's status in the timeline's five words. */
export function stepStatus(part: AgentPart): StepStatus {
  switch (part.type) {
    case 'plan':
      return part.todos.every((todo) => todo.status === 'completed') ? 'done' : 'running';
    case 'file_edit':
      return part.status === 'pending' ? 'waiting' : part.status === 'rejected' ? 'skipped' : 'done';
    case 'command':
      switch (part.status) {
        case 'pending':
          return 'waiting';
        case 'running':
          return 'running';
        case 'succeeded':
          return 'done';
        case 'denied':
        case 'cancelled':
          return 'skipped';
        default:
          return 'failed';
      }
    case 'permission_request':
      return part.status === 'pending'
        ? 'waiting'
        : part.status === 'denied' || part.status === 'expired'
          ? 'skipped'
          : 'done';
    case 'test_run':
      return part.status === 'running' ? 'running' : part.status === 'passed' ? 'done' : 'failed';
    case 'checkpoint':
      return 'done';
    case 'subagent_started':
      return 'done';
    case 'subagent_result':
      return part.subagent.status === 'done' ? 'done' : part.subagent.status === 'failed' ? 'failed' : 'skipped';
    case 'question':
      return part.status === 'pending' ? 'waiting' : 'done';
    case 'review_hunk':
      return part.verdict === 'pending' ? 'waiting' : 'done';
    case 'plan_step':
      return part.status === 'done'
        ? 'done'
        : part.status === 'in_progress'
          ? 'running'
          : part.status === 'blocked'
            ? 'failed'
            : part.status === 'skipped'
              ? 'skipped'
              : 'pending';
    case 'known_unknowns':
      return 'done';
    case 'question_batch':
      return part.questions.some((question) => question.status === 'open') ? 'waiting' : 'done';
    case 'hand_back':
      return part.status === 'offered'
        ? 'waiting'
        : part.status === 'running'
          ? 'running'
          : part.status === 'succeeded'
            ? 'done'
            : part.status === 'failed'
              ? 'failed'
              : 'skipped';
    case 'choice_pick':
    case 'model_route':
      return 'done';
    // Hub API 2.3: a proposal or a staged publish waits for the person's press (the host draws its card).
    case 'hub_approval':
      return part.status === 'waiting' || part.status === 'deciding'
        ? 'waiting'
        : part.status === 'approved'
          ? part.ok === false
            ? 'failed'
            : 'done'
          : 'skipped';
    case 'hub_publish':
      return part.status === 'staged'
        ? 'waiting'
        : part.status === 'publishing'
          ? 'running'
          : part.status === 'published'
            ? 'done'
            : part.status === 'failed'
              ? 'failed'
              : 'skipped';
    // A message the person sent while the reply ran: read between its steps, or not (the reply was stopped first).
    case 'steer':
      return part.status === 'delivered' ? 'done' : part.status === 'queued' ? 'pending' : 'skipped';
    // A message another of the person's chats sent: it is shown where the reply read it.
    case 'peer_message':
      return 'done';
  }
}

/** A reply's rows, as its host draws them (its options, its folding): by default every item, reasoning shown. */
export type ReplyRowsOf = (message: Message) => readonly FlowRow[];

const DEFAULT_OPTIONS: ReplyFlowOptions = {
  showThinking: true,
  textKey: (rowKey, index) => `${rowKey}#text${String(index)}`,
  ownCardTools: new Set(),
};

const defaultRows: ReplyRowsOf = (message) => replyFlowOf(message, DEFAULT_OPTIONS);

/** Whether a tool call is still running, done or failed (without its result once the reply ended: it never answered). */
export function toolStatus(item: Row<'tool'>, streaming: boolean): 'running' | 'done' | 'error' {
  if (item.result === null) return streaming ? 'running' : 'error';
  return item.result.isError ? 'error' : 'done';
}

/** One row of a reply as its timeline entry (null: a row the phone does not draw). */
function entryOf(row: FlowRow, message: Message, id: string, last: boolean): TimelineEntry | null {
  const at = message.createdAt;
  switch (row.kind) {
    case 'agent': {
      const part = row.part;
      // One that missed the reply's last step starts the next reply, whose own message it is: drawn there.
      if (part.type === 'steer' && part.status === 'carried') return null;
      if ((part.type === 'permission_request' || part.type === 'file_edit') && part.status === 'pending')
        return { kind: 'approval', id: part.id, part, at };
      return { kind: 'step', id: part.id, part, status: stepStatus(part), at };
    }
    case 'text':
      return {
        kind: 'said',
        id,
        message,
        item: row,
        text: row.text,
        at,
        streaming: message.status === 'streaming',
        last,
      };
    case 'thinking':
      return { kind: 'thinking', id, message, item: row, at };
    case 'tool':
      return { kind: 'tool', id: row.call.id, message, item: row, at };
    case 'group':
      return { kind: 'tools', id, message, row, at };
    case 'part':
      // A chat-only part (a canvas document, an app, an approval): the phone's sessions carry none.
      return null;
  }
}

/**
 * The session as the phone's entries: each person's message, then each reply's rows (`rowsOf`: the host's
 * `replyFlow`, folded or not) one entry each, in their order, then its compaction dividers.
 */
export function timelineOf(messages: readonly Message[], rowsOf: ReplyRowsOf = defaultRows): readonly TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  for (const message of messages) {
    const at = message.createdAt;
    if (message.role === 'user') {
      if (message.content.trim() !== '')
        entries.push({ kind: 'asked', id: message.id, message, text: message.content, at });
      continue;
    }
    const rows = rowsOf(message);
    const lastWords = rows.findLastIndex((row) => row.kind === 'text');
    const rowKey = replyRowKey(message);
    rows.forEach((row, index) => {
      // Keyed by what the row is of in its reply (stable while it streams: nothing remounts as rows are added).
      const entry = entryOf(row, message, `${rowKey}:${flowRowKey(row)}`, index === lastWords);
      if (entry !== null) entries.push(entry);
    });
    (message.parts ?? []).forEach((part, index) => {
      if (part.type === 'compaction')
        entries.push({ kind: 'compaction', id: `${message.id}:compaction:${String(index)}`, part, at: part.at });
    });
  }
  return entries;
}

/** How many entries wait for the person. */
export const waitingCount = (entries: readonly TimelineEntry[]): number =>
  entries.filter((entry) => entry.kind === 'approval').length;
