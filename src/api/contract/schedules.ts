/**
 * Scheduled and looping tasks over the API (A5.5; DESIGN.md › Loops, custom harnesses and agent-designed workflows):
 * the server is server/features/schedules.
 *
 *  - A SCHEDULE is a five-field cron expression read in a UTC offset, optionally held to business hours. The app
 *    settles it on its own tick, so it fires while nobody is watching; each slot fires once, and after downtime only
 *    the latest passed slot fires. Each run is a new session in the schedule's mode, run as its person.
 *  - A LOOP (`/loop` in the composer) repeats a prompt in the open session until a condition holds or a count is
 *    reached. The app owns the maximum (25 runs, 10 when no count is given), whatever the text asks for.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** The modes an unattended run may have (the same as an automation's). */
export const CODE_SCHEDULE_MODES = ['plan', 'ask', 'acceptEdits'] as const;
export type CodeScheduleMode = (typeof CODE_SCHEDULE_MODES)[number];

/** What a run does: a prompt in a new session, or the project's dependency watch (A5.12). */
export const CODE_SCHEDULE_KINDS = ['prompt', 'dependency_watch'] as const;
export type CodeScheduleKind = (typeof CODE_SCHEDULE_KINDS)[number];

export interface CodeScheduleHours {
  /** 0 (Sunday) to 6. */
  readonly days: readonly number[];
  /** The first hour that counts (0 to 23) and the hour it ends (1 to 24). */
  readonly fromHour: number;
  readonly toHour: number;
}

export interface CodeSchedule {
  readonly id: Id;
  readonly projectId: Id;
  readonly kind: CodeScheduleKind;
  readonly prompt: string;
  readonly cron: string;
  readonly utcOffsetMinutes: number;
  readonly businessHours: CodeScheduleHours | null;
  readonly mode: CodeScheduleMode;
  readonly enabled: boolean;
  readonly runs: number;
  readonly maxRuns: number | null;
  /** The last slot that fired; null before the first. */
  readonly lastSlotAt: IsoTimestamp | null;
  readonly createdAt: IsoTimestamp;
}

/** One fired slot. */
export interface CodeScheduleRun {
  readonly id: Id;
  readonly scheduleId: Id;
  readonly slotAt: IsoTimestamp;
  /** The session the run started (null until it starts, and for a dependency watch). */
  readonly sessionId: Id | null;
  readonly firedAt: IsoTimestamp;
}

export interface CodeSchedules {
  readonly schedules: readonly CodeSchedule[];
  /** The newest first. */
  readonly runs: readonly CodeScheduleRun[];
}

export interface CreateCodeScheduleRequest {
  readonly prompt: string;
  readonly cron: string;
  readonly utcOffsetMinutes?: number;
  readonly businessHours?: CodeScheduleHours | null;
  readonly maxRuns?: number | null;
  readonly mode?: CodeScheduleMode;
}

export const CODE_LOOP_STOPS = ['condition', 'max', 'cancelled', 'failed'] as const;
export type CodeLoopStop = (typeof CODE_LOOP_STOPS)[number];

export interface CodeLoop {
  readonly id: Id;
  readonly sessionId: Id;
  readonly prompt: string;
  /** The condition the agent checks after every run; null: run to the count. */
  readonly until: string | null;
  /** The count the app allows (the text's, clamped). */
  readonly maxIterations: number;
  readonly iterations: number;
  readonly state: 'running' | 'done';
  readonly stoppedBy: CodeLoopStop | null;
  readonly detail: string | null;
  readonly startedAt: IsoTimestamp;
  readonly endedAt: IsoTimestamp | null;
}

export interface CodeSessionLoop {
  /** The session's latest loop; null when it never had one. */
  readonly loop: CodeLoop | null;
}

export interface StartCodeLoopRequest {
  /** The composer's text: `/loop [N times] [until <condition>:] <prompt>`. */
  readonly text: string;
}

export const schedulesApi = defineApi({
  endpoints: {
    getCodeSchedules: endpoint.get('/v1/code/projects/:projectId/schedules').returns<CodeSchedules>(),
    createCodeSchedule: endpoint
      .post('/v1/code/projects/:projectId/schedules')
      .body<CreateCodeScheduleRequest>()
      .returns<CodeSchedule>(),
    deleteCodeSchedule: endpoint.delete('/v1/code/schedules/:scheduleId').returns<null>(),
    getCodeSessionLoop: endpoint.get('/v1/code/sessions/:sessionId/loop').returns<CodeSessionLoop>(),
    startCodeSessionLoop: endpoint
      .post('/v1/code/sessions/:sessionId/loop')
      .body<StartCodeLoopRequest>()
      .returns<CodeSessionLoop>(),
    stopCodeSessionLoop: endpoint.delete('/v1/code/sessions/:sessionId/loop').returns<CodeSessionLoop>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeSchedules: (projectId: Id, options?: RequestOptions) =>
      request('getCodeSchedules', { path: { projectId } }, options),
    createCodeSchedule: (projectId: Id, body: CreateCodeScheduleRequest, options?: RequestOptions) =>
      request('createCodeSchedule', { path: { projectId }, body }, options),
    deleteCodeSchedule: (scheduleId: Id, options?: RequestOptions) =>
      request('deleteCodeSchedule', { path: { scheduleId } }, options),
    getCodeSessionLoop: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionLoop', { path: { sessionId } }, options),
    /** Starts `/loop` in the session; `invalid` when the text has no prompt, `conflict` while one runs. */
    startCodeSessionLoop: (sessionId: Id, body: StartCodeLoopRequest, options?: RequestOptions) =>
      request('startCodeSessionLoop', { path: { sessionId }, body }, options),
    stopCodeSessionLoop: (sessionId: Id, options?: RequestOptions) =>
      request('stopCodeSessionLoop', { path: { sessionId } }, options),
    // @gen:client
  }),
});
