/**
 * The `timers` folder (2026-12-11): `set_timer`, `list_timers` and `cancel_timer` over the host's timers.
 * A timer goes off in the background and starts a turn in THIS chat with the words it was set with, once no reply runs
 * here (the person chats on meanwhile). The host checks the limits and owns the clock; the tools only ask.
 */
import type { AgentSession } from '../../types.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';

export const TIMERS_FOLDER = 'timers';

export interface TimerView {
  readonly id: string;
  readonly label: string;
  readonly message: string;
  readonly everyMinutes: number | null;
  readonly times: number | null;
  readonly fired: number;
  readonly nextAt: string | null;
  readonly state: 'running' | 'ended' | 'cancelled';
}

export interface TimerRequest {
  readonly message: string;
  readonly label?: string;
  readonly inMinutes: number;
  readonly everyMinutes?: number;
  readonly times?: number;
}

type Answer<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

export interface TimerAccess {
  set(session: AgentSession, request: TimerRequest, signal: AbortSignal): Promise<Answer<TimerView>>;
  list(session: AgentSession, signal: AbortSignal): Promise<Answer<readonly TimerView[]>>;
  cancel(session: AgentSession, id: string, signal: AbortSignal): Promise<Answer<{ readonly cancelled: string }>>;
}

const setInput = object({
  message: f.string(
    'What to do when it goes off, as an instruction to yourself ("check on worker X and report", "read the temperature and log it").',
    { min: 1, max: 2000 },
  ),
  in_minutes: f.integer('Whole minutes from now until it first goes off (at most a week: 10080).', {
    min: 1,
    max: 10_080,
  }),
  every_minutes: f
    .integer('Repeat: it goes off again every this many minutes. Leave out for a one-off timer.', {
      min: 1,
      max: 10_080,
    })
    .optional(),
  times: f
    .integer('A repeating timer goes off this many times in all, then ends. Leave out to repeat until cancelled.', {
      min: 1,
      max: 10_000,
    })
    .optional(),
  label: f.string('A short name for it (the list and the person see it).', { min: 1, max: 80 }).optional(),
});
const listInput = object({});
const cancelInput = object({ id: f.string('The timer’s id, from set_timer or list_timers.', { min: 1, max: 100 }) });

const answered = <T>(answer: Answer<T>): AgentToolResult<T> =>
  answer.ok ? { ok: true, value: answer.value } : { ok: false, reason: 'refused', message: answer.reason };

export function createTimerToolSet(access: TimerAccess): ToolSet {
  return defineToolSet(TIMERS_FOLDER, () => [
    defineTool({
      name: 'set_timer',
      description:
        'Sets a timer for this chat. When it goes off, a new turn of THIS chat starts in the background with your ' +
        'message, once no reply is running here (the person can chat meanwhile). Once ("in 30 minutes, check on the ' +
        'worker") or repeating ("every 5 minutes, read the temperature"), until `times` or until you cancel it. Use it ' +
        'instead of waiting or sleeping. list_timers shows them; cancel_timer stops one.',
      input: setInput.schema,
      inputJsonSchema: setInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => `timer: ${input.label ?? input.message}`.slice(0, 300),
      async execute(context, input) {
        return answered(
          await access.set(
            context.session,
            {
              message: input.message,
              inMinutes: input.in_minutes,
              ...(input.every_minutes === undefined ? {} : { everyMinutes: input.every_minutes }),
              ...(input.times === undefined ? {} : { times: input.times }),
              ...(input.label === undefined ? {} : { label: input.label }),
            },
            context.signal,
          ),
        );
      },
    }),
    defineTool({
      name: 'list_timers',
      description: 'Lists this chat’s timers: the running ones (when each goes off next), then the latest ended ones.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'timers',
      async execute(context) {
        return answered(await access.list(context.session, context.signal));
      },
    }),
    defineTool({
      name: 'cancel_timer',
      description: 'Cancels one of this chat’s running timers by id. A turn it already started is not stopped.',
      input: cancelInput.schema,
      inputJsonSchema: cancelInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => `cancel timer ${input.id}`,
      async execute(context, input) {
        return answered(await access.cancel(context.session, input.id, context.signal));
      },
    }),
  ]);
}
