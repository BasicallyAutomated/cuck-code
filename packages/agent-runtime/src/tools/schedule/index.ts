/**
 * The `schedule` folder (A5.5): `schedule_create`, `schedule_list` and `schedule_cancel` over the server's scheduled
 * runs, which happen while the person's machine is off. Like `capability-gaps`, the tools exist only where a host
 * supplies the port (`createScheduleToolSet`, passed in `extraToolSets`); the registered `toolset` is the folder's
 * empty default. The host checks the cron expression, the owner and the limits; the tool only asks. A schedule runs
 * AS the person who made it, with what they may do at each run, never more.
 */
import { defineTool, defineToolSet, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

export const SCHEDULE_CREATE = 'schedule_create';
export const SCHEDULE_LIST = 'schedule_list';
export const SCHEDULE_CANCEL = 'schedule_cancel';
export const SCHEDULE_FOLDER = 'schedule';

export interface ScheduleSummary {
  readonly id: string;
  readonly prompt: string;
  readonly cron: string;
  readonly businessHours: string | null;
  readonly enabled: boolean;
  readonly runs: number;
  readonly maxRuns: number | null;
}

/** What a host gives the tools; `ok: false` carries the host's own reason (a bad cron, the limit). */
export interface SchedulePort {
  create(
    input: {
      readonly prompt: string;
      readonly cron: string;
      readonly utcOffsetMinutes: number;
      readonly businessDays: readonly number[] | null;
      readonly fromHour: number | null;
      readonly toHour: number | null;
      readonly maxRuns: number | null;
    },
    options: { readonly sessionId: string; readonly projectId: string },
  ): Promise<{ readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: string }>;
  list(options: { readonly projectId: string }): Promise<readonly ScheduleSummary[]>;
  cancel(id: string, options: { readonly projectId: string }): Promise<boolean>;
}

const createInput = object({
  prompt: f.string('What to do at each run, written as a standalone instruction: it runs with no one watching.', {
    min: 4,
    max: 4000,
  }),
  cron: f.string('Five cron fields: minute hour day-of-month month day-of-week ("0 9 * * 1-5" = 9:00 on weekdays).', {
    min: 9,
    max: 100,
  }),
  utcOffsetMinutes: f
    .integer('Minutes east of UTC the cron and the business hours are read in (default 0).', {
      min: -840,
      max: 840,
    })
    .optional(),
  businessDays: f.any('Optional: only these days (0 Sunday to 6), together with fromHour and toHour.').optional(),
  fromHour: f.integer('Optional business hours: the first hour (0 to 23).', { min: 0, max: 23 }).optional(),
  toHour: f.integer('Optional business hours: the hour they end (1 to 24).', { min: 1, max: 24 }).optional(),
  maxRuns: f.integer('Stop after this many runs (omit for no limit).', { min: 1, max: 10_000 }).optional(),
});
const listInput = object({});
const cancelInput = object({ id: f.string('The schedule id from schedule_list.', { min: 1, max: 100 }) });

export function createScheduleToolSet(port: SchedulePort): ToolSet {
  return defineToolSet(SCHEDULE_FOLDER, () => [
    defineTool({
      name: SCHEDULE_CREATE,
      description:
        "Schedules a prompt to run on the server on a cron schedule, also while the person's computer is off. Each " +
        'slot runs once (after downtime only the latest passed slot runs, never the missed ones). Optional business ' +
        'hours skip slots outside the given days and hours. It runs as the person with their access at that time, ' +
        'and the run is a new session: write the prompt so it stands alone. It does not run anything now.',
      input: createInput.schema,
      inputJsonSchema: createInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 3,
      target: (input) => `${input.cron}: ${input.prompt.slice(0, 80)}`,
      async execute(context, input) {
        const days = input.businessDays;
        if (days !== undefined && (!Array.isArray(days) || days.some((d) => typeof d !== 'number'))) {
          return { ok: false, reason: 'invalid', message: 'businessDays is a list of numbers 0 to 6' };
        }
        const hours = input.fromHour !== undefined || input.toHour !== undefined || days !== undefined;
        if (hours && (input.fromHour === undefined || input.toHour === undefined || days === undefined)) {
          return {
            ok: false,
            reason: 'invalid',
            message: 'business hours need businessDays, fromHour and toHour together',
          };
        }
        const made = await port.create(
          {
            prompt: input.prompt,
            cron: input.cron,
            utcOffsetMinutes: input.utcOffsetMinutes ?? 0,
            businessDays: hours ? (days as readonly number[]) : null,
            fromHour: input.fromHour ?? null,
            toHour: input.toHour ?? null,
            maxRuns: input.maxRuns ?? null,
          },
          { sessionId: context.session.id, projectId: context.session.projectId },
        );
        return made.ok ? { ok: true, value: { id: made.id } } : { ok: false, reason: 'refused', message: made.reason };
      },
    }),
    defineTool({
      name: SCHEDULE_LIST,
      description: "Lists this project's schedules: the prompt, the cron, any business hours, runs so far.",
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'schedules',
      async execute(context) {
        return { ok: true, value: { schedules: await port.list({ projectId: context.session.projectId }) } };
      },
    }),
    defineTool({
      name: SCHEDULE_CANCEL,
      description: 'Cancels a schedule of this project by id. Runs already queued are not recalled.',
      input: cancelInput.schema,
      inputJsonSchema: cancelInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 3,
      target: (input) => input.id,
      async execute(context, input) {
        return (await port.cancel(input.id, { projectId: context.session.projectId }))
          ? { ok: true, value: { cancelled: input.id } }
          : { ok: false, reason: 'gap', message: 'no schedule of this project has that id' };
      },
    }),
  ]);
}

/** The folder's registered default: no tools until a host supplies the port. */
export const toolset: ToolSet = defineToolSet(SCHEDULE_FOLDER, () => []);
