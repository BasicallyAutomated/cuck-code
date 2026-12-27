/**
 * The work-queue module (A2b.1): agent work as a durable queue. Its table is ./migrations; the store and its fenced
 * writes are ./store.ts; the worker ./runner.ts; why a run waits ./park.ts; the resume sweep ./sweep.ts, run once
 * when the server is ready (a SIGKILLed server's runs come back) and every `sweepMs` after. A session's turn runs
 * through the sessions module's own reply (./turns.ts); other modules register their kind of work with
 * `setRunExecutor` (the triggers module: automation steps). Docs: docs/architecture/automations.md.
 */
import { defineModule } from '../../core/module.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import { QueueRunner } from './runner.ts';
import { workQueueRoutes } from './routes.ts';
import { setRunExecutor, workQueueOf } from './state.ts';
import { sweepQueue } from './sweep.ts';
import { turnExecutor } from './turns.ts';

export const workQueueModule = defineModule({
  id: 'work-queue',
  migrations: new URL('./migrations/', import.meta.url),
  routes: workQueueRoutes,
  http(app, services) {
    setRunExecutor(services, 'turn', turnExecutor(services));
    // A queued turn of a session that is answering waits for it (2026-11-29: the supervisor's nudge and its restart's
    // "continue" were claimed while the session still answered, and failed "This session is already answering.").
    workQueueOf(services).answering = () => liveTurnsOf(services).answering();
    let sweep: NodeJS.Timeout | undefined;
    app.addHook('onReady', async () => {
      const state = workQueueOf(services);
      try {
        const swept = await sweepQueue(state, services.now());
        if (swept.recovered > 0) services.log.info(swept, 'work-queue: runs a stopped server left were queued again');
      } catch (error) {
        services.log.warn({ err: error }, 'work-queue: the startup sweep failed');
      }
      state.runner = new QueueRunner(
        services,
        state.queue,
        state.executors,
        () => state.parkCheck,
        state.options,
        () => state.answering(),
      );
      state.runner.start();
      // In the process, not the job table: a server that runs no jobs still resumes what a dead one left.
      let sweeping: Promise<unknown> | null = null;
      sweep = setInterval(() => {
        sweeping ??= sweepQueue(state, services.now())
          .catch((error: unknown) => {
            services.log.warn({ err: error }, 'work-queue: the resume sweep failed');
          })
          .finally(() => {
            sweeping = null;
          });
      }, state.options.sweepMs);
      sweep.unref();
    });
    app.addHook('preClose', async () => {
      clearInterval(sweep);
      await workQueueOf(services).runner?.stop();
    });
  },
});
