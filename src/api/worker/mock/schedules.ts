/**
 * Schedules' mock fragment: serves src/mocks/schedules.mock.ts and keeps each change, so the Schedules tab reads it
 * back: a new schedule joins the list, a deleted one leaves it; a started loop runs (it reads `running` until it is
 * stopped), and stopping it reads `cancelled`.
 */
import type { CodeLoop, CodeSchedule, schedulesApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createSchedulesMocks } from '../../../mocks/schedules.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createSchedulesMock: MockFeature<typeof schedulesApi> = (mock) => {
  const data = mock.data.endpoints;
  const added: CodeSchedule[] = [];
  const deleted = new Set<string>();
  const loops = new Map<string, CodeLoop>();
  return {
    getCodeSchedules: ({ path }, ctx) =>
      mock.query('getCodeSchedules', path.projectId, null, ctx, data.getCodeSchedules, (mode) => {
        mock.code?.requireProject(path.projectId);
        const base = mode === 'empty' ? data.getCodeSchedules.empty : data.getCodeSchedules.populated;
        return {
          schedules: [...base.schedules, ...added].filter(
            (schedule) => schedule.projectId === path.projectId && !deleted.has(schedule.id),
          ),
          runs: base.runs.filter((run) => !deleted.has(run.scheduleId)),
        };
      }),
    createCodeSchedule: ({ path, body }, ctx) =>
      mock.mutation('createCodeSchedule', null, ctx, data.createCodeSchedule, () => {
        mock.code?.requireProject(path.projectId);
        const schedule: CodeSchedule = {
          ...data.createCodeSchedule.success,
          id: mock.newId(),
          projectId: path.projectId,
          prompt: body.prompt,
          cron: body.cron,
          utcOffsetMinutes: body.utcOffsetMinutes ?? 0,
          businessHours: body.businessHours ?? null,
          maxRuns: body.maxRuns ?? null,
          mode: body.mode ?? 'plan',
          createdAt: mock.iso(),
        };
        added.push(schedule);
        return schedule;
      }),
    deleteCodeSchedule: ({ path }, ctx) =>
      mock.mutation('deleteCodeSchedule', null, ctx, data.deleteCodeSchedule, () => {
        deleted.add(path.scheduleId);
        return null;
      }),
    getCodeSessionLoop: ({ path }, ctx) =>
      mock.query('getCodeSessionLoop', path.sessionId, null, ctx, data.getCodeSessionLoop, (mode) => {
        mock.code?.session(path.sessionId);
        const kept = loops.get(path.sessionId);
        if (kept !== undefined) return { loop: kept };
        return mode === 'empty' ? data.getCodeSessionLoop.empty : data.getCodeSessionLoop.populated;
      }),
    startCodeSessionLoop: ({ path, body }, ctx) =>
      mock.mutation('startCodeSessionLoop', null, ctx, data.startCodeSessionLoop, () => {
        mock.code?.session(path.sessionId);
        if (loops.get(path.sessionId)?.state === 'running') throw new ApiFailure(data.startCodeSessionLoop.error.error);
        const prompt = body.text.replace(/^\/loop\b/, '').trim();
        const loop = data.startCodeSessionLoop.success.loop;
        const started: CodeLoop = {
          ...loop,
          id: mock.newId(),
          sessionId: path.sessionId,
          prompt,
          startedAt: mock.iso(),
        };
        loops.set(path.sessionId, started);
        return { loop: started };
      }),
    stopCodeSessionLoop: ({ path }, ctx) =>
      mock.mutation('stopCodeSessionLoop', null, ctx, data.stopCodeSessionLoop, () => {
        const running = loops.get(path.sessionId);
        if (running === undefined) return { loop: null };
        const stopped: CodeLoop = { ...running, state: 'done', stoppedBy: 'cancelled', endedAt: mock.iso() };
        loops.set(path.sessionId, stopped);
        return { loop: stopped };
      }),
    // @gen:handlers
  };
};

/** Schedules' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const schedulesMockFragment: MockFragment<typeof schedulesApi> = {
  needs: [codeApi],
  data: createSchedulesMocks,
  handlers: createSchedulesMock,
};
