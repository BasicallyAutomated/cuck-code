/**
 * What a running turn is doing NOW, as the one line under its reply (2026-11-25, the owner). Never blank while the turn runs. From the reply's parts (reasoning still growing, a tool call without its
 * result, a command card running) and the server's `message.activity` (waiting for the model, the model writing a
 * tool call, the reviewer deciding), in this order:
 *   1. a card waits for the person;
 *   2. the reviewer is deciding;
 *   3. a tool call the server said has started (`running_tool`): "Running run_tests: all · 1:20" (the line shows it
 *      once it has run 2 s; a fast call keeps the plain line, so it never flashes);
 *   3b. a command or tool runs: "Running npm install…" (a command card still `pending`: "Starting …");
 *   4. the model writes a tool call: "Writing src/app.ts…";
 *   5. the model has not answered yet (the local model starting, when it says so; the GPU
 *      fleet loading it);
 *   6. reasoning still grows: "Thinking…";
 *   7. its words stream: "Writing the answer…";
 *   8. anything else.
 * Before all of them, a reply whose stream was lost says "Reconnecting…" until it is followed again (2026-11-30).
 * Pure; `key` changes when the status does (its elapsed time starts again), `since` is when this page heard an
 * activity (null: the view times it from when the key changed).
 */
import {
  TURN_END_REVIEW_TARGET,
  type Message,
  type MessagePart,
  type ReplyActivity,
} from '../../../api/contract/index.ts';

/** A turn's activity as this page heard it (`receivedAt`: this page's clock, what its elapsed time counts from). */
export interface LiveActivity {
  readonly value: ReplyActivity;
  readonly receivedAt: number;
}

export type TurnStatusKind =
  | 'reconnecting'
  | 'approval'
  | 'reviewing'
  | 'reviewingAnswer'
  | 'starting'
  | 'running'
  | 'runningTool'
  | 'toolRunning'
  | 'writing'
  | 'writingTool'
  | 'model'
  | 'claudeStarting'
  | 'modelStarting'
  | 'modelLoading'
  | 'modelBusy'
  | 'compacting'
  | 'thinking'
  | 'answering';

export interface TurnStatus {
  readonly kind: TurnStatusKind;
  /** The file, command or other target it names (`running`, `starting`, `writing`); '' when none. */
  readonly target: string;
  /** The tool it names (`runningTool`, `writingTool`); '' when none. */
  readonly tool: string;
  /** Changes whenever the line does: its elapsed time counts from the change. */
  readonly key: string;
  /** When this page heard what it says (an activity's arrival), else null. */
  readonly since: number | null;
}

export interface TurnStatusInput {
  /** The running reply (null: the turn has not made one yet). */
  readonly message: Pick<Message, 'parts' | 'content'> | null;
  readonly activity: LiveActivity | null;
  /** Cards waiting for the person (permission requests, edits to review). */
  readonly waiting: number;
  /**
   * The turn runs on Claude Code (the chat's Harness menu): until it says anything, the line says Claude Code is
   * starting (2026-11-28: its first reply sat 10–15 s on a bare "Waiting for the model…" and read as a mistake).
   */
  readonly onClaudeCode?: boolean;
  /**
   * The reply's stream was lost and the page is reconnecting to it (`AgentState.reconnecting`): said before anything
   * else, since nothing it shows moves until the stream is back.
   */
  readonly reconnecting?: boolean;
}

/** Arguments a tool's target is read from, in order (the server's `draftTarget` reads the same names). */
const TARGET_KEYS = ['path', 'file_path', 'file', 'command', 'cmd', 'url', 'query', 'pattern', 'name'] as const;
const TARGET_CHARS = 80;

const short = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > TARGET_CHARS ? `${line.slice(0, TARGET_CHARS - 1)}…` : line;
};

/** A tool call's target from its input (a JSON object's string field), '' when it names none. */
export function toolTarget(input: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return '';
  }
  if (typeof parsed !== 'object' || parsed === null) return '';
  const fields = parsed as Record<string, unknown>;
  for (const key of TARGET_KEYS) {
    const value = fields[key];
    if (typeof value === 'string' && value.trim() !== '') return short(value);
  }
  return '';
}

/** Whether a tool call already has its result in the reply. */
const answered = (parts: readonly MessagePart[], callId: string): boolean =>
  parts.some((part) => part.type === 'tool_result' && part.toolCallId === callId);

type ToolCall = Extract<MessagePart, { readonly type: 'tool_call' }>;
type Command = Extract<MessagePart, { readonly type: 'command' }>;

/** What runs now: the newest command card still pending or running, else the newest tool call with no result. */
function runningNow(parts: readonly MessagePart[]): { readonly command: Command } | { readonly call: ToolCall } | null {
  const answered = new Set(parts.flatMap((part) => (part.type === 'tool_result' ? [part.toolCallId] : [])));
  for (let at = parts.length - 1; at >= 0; at -= 1) {
    const part = parts[at];
    if (part?.type === 'command' && (part.status === 'running' || part.status === 'pending')) return { command: part };
  }
  for (let at = parts.length - 1; at >= 0; at -= 1) {
    const part = parts[at];
    if (part?.type === 'tool_call' && !answered.has(part.id)) return { call: part };
  }
  return null;
}

const status = (
  kind: TurnStatusKind,
  fields: { readonly target?: string; readonly tool?: string; readonly key?: string; readonly since?: number } = {},
): TurnStatus => ({
  kind,
  target: fields.target ?? '',
  tool: fields.tool ?? '',
  key: `${kind}:${fields.key ?? fields.target ?? fields.tool ?? ''}`,
  since: fields.since ?? null,
});

export function turnStatusOf({
  message,
  activity,
  waiting,
  onClaudeCode = false,
  reconnecting = false,
}: TurnStatusInput): TurnStatus {
  if (reconnecting) return status('reconnecting');
  if (waiting > 0) return status('approval');
  const live = activity?.value ?? null;
  // The stop gates at a turn's end: the answer is written, and the reviewer checks the change (2026-11-29, the owner:
  //).
  if (live?.kind === 'reviewing' && live.target === TURN_END_REVIEW_TARGET)
    return status('reviewingAnswer', { key: live.target, since: activity?.receivedAt ?? 0 });
  if (live?.kind === 'reviewing') return status('reviewing', { key: live.target, since: activity?.receivedAt ?? 0 });
  const parts = message?.parts ?? [];
  if (onClaudeCode && live === null && parts.length === 0 && (message?.content ?? '') === '')
    return status('claudeStarting');
  const running = runningNow(parts);
  // The server told a call began: its tool, a summary of its argument, timed from when this page heard it.
  if (live?.kind === 'running_tool' && !(running !== null && 'command' in running) && !answered(parts, live.callId)) {
    const target = short(live.target);
    if (target !== '')
      return status('toolRunning', { tool: live.tool, target, key: live.callId, since: activity?.receivedAt ?? 0 });
  }
  if (running !== null) {
    if ('command' in running)
      return status(running.command.status === 'pending' ? 'starting' : 'running', {
        target: short(running.command.command),
        key: running.command.id,
      });
    const target = toolTarget(running.call.input);
    return target === ''
      ? status('runningTool', { tool: running.call.name, key: running.call.id })
      : status('running', { target, key: running.call.id });
  }
  if (live?.kind === 'writing_tool') {
    const since = activity?.receivedAt ?? 0;
    // One line for the whole call: its target arriving does not restart the time.
    return live.target === null
      ? status('writingTool', { tool: live.tool, key: live.tool, since })
      : status('writing', { target: short(live.target), key: live.tool, since });
  }
  if (live?.kind === 'compacting') return status('compacting', { key: live.since, since: activity?.receivedAt ?? 0 });
  if (live?.kind === 'model') {
    // The GPU fleet loading the model says where: "Loading qwen4-35b-a3b on node7 (RTX 5090)… 0:42".
    if (live.note === 'model-starting' && live.detail !== undefined)
      return status('modelLoading', { target: live.detail, key: live.since, since: activity?.receivedAt ?? 0 });
    const kind = live.note === 'model-starting' ? 'modelStarting' : live.note === 'model-busy' ? 'modelBusy' : 'model';
    return status(kind, { key: live.since, since: activity?.receivedAt ?? 0 });
  }
  const last = [...parts].reverse().find((part) => part.type === 'thinking' || part.type === 'tool_result');
  // With how much it has reasoned so far, so a long think visibly moves (2026-11-26: a 44,000-character think read as
  // a stuck "Thinking… 3:10"). About four characters a token; the key stays fixed so the clock does not restart.
  if (last?.type === 'thinking' && last.durationMs === undefined)
    return status('thinking', {
      target: last.text.length < 400 ? '' : Math.round(last.text.length / 4).toLocaleString(),
      key: 'reasoning',
    });
  if (last?.type !== 'tool_result' && (message?.content ?? '') !== '') return status('answering');
  return status('model');
}
