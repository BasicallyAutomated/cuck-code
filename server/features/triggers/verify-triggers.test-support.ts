/**
 * verify-triggers' fixtures (A2b.5, A2b.6): a harness module wiring the triggers and the queue of a test server
 * (manual ticks), a scripted model for the sessions a trigger starts, and helpers to make a trigger through the
 * endpoint, count its firings and let the queue run everything ready.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import type { CreateCodeTriggerRequest, CreatedCodeTrigger } from '../../../src/api/contract/index.ts';
import { defineModule, type AppServices, type ServerModule } from '../../core/module.ts';
import type { TestServer } from '../../test/harness.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { queueHarness } from '../work-queue/verify-queue.test-support.ts';
import { triggersDb } from './repo.ts';
import { configureTriggers, type TriggersConfig } from './state.ts';

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** What every session a trigger starts answers: one line, no tools. */
export const ANSWER = 'All green: nothing needs doing.';

export const answeringModel: ModelPort = {
  // eslint-disable-next-line @typescript-eslint/require-await -- an async generator with nothing to await
  async *stream() {
    yield { type: 'text.delta', text: ANSWER } satisfies ModelEvent;
    yield {
      type: 'done',
      stopReason: 'end_turn',
      modelId: 'scripted',
      tier: 'standard',
      usage,
      hops: [],
    } satisfies ModelEvent;
  },
};

/** The triggers' wiring for a test server (the tick is manual), after the queue's harness. */
export function triggersHarness(
  config: (services: AppServices) => Partial<TriggersConfig> = () => ({}),
): ServerModule[] {
  return [
    queueHarness({ options: { leaseMs: 30_000 } }),
    defineModule({
      id: 'verify-triggers-harness',
      http(_app, services) {
        configureTriggers(services, { tickMs: 3_600_000, ...config(services) });
      },
    }),
  ];
}

export async function createTrigger(
  t: TestServer,
  token: string,
  projectId: string,
  body: CreateCodeTriggerRequest,
): Promise<CreatedCodeTrigger> {
  // These proofs are about acting: each automation starts live (shadow mode has its own proof, ../shadow).
  const live: CreateCodeTriggerRequest = { startIn: 'live', ...body };
  const response = await t.request('POST', `/v1/code/projects/${projectId}/automations`, { token, body: live });
  if (response.statusCode !== 200) throw new Error(`create trigger: ${String(response.statusCode)} ${response.body}`);
  return response.json<CreatedCodeTrigger>();
}

export async function firingsOf(
  t: TestServer,
  triggerId: string,
): Promise<{ event_key: string; session_id: string | null }[]> {
  return triggersDb(t.handle.db)
    .selectFrom('automation_firings')
    .select(['event_key', 'session_id'])
    .where('trigger_id', '=', triggerId)
    .orderBy('fired_at')
    .execute();
}

export async function triggerRow(t: TestServer, triggerId: string) {
  return triggersDb(t.handle.db)
    .selectFrom('automation_triggers')
    .selectAll()
    .where('id', '=', triggerId)
    .executeTakeFirstOrThrow();
}

/** Lets the queue run everything ready (follow-ups included) until nothing is left. */
export async function drainQueue(services: AppServices): Promise<void> {
  const state = workQueueOf(services);
  const runner = state.runner;
  if (runner === null) throw new Error('the worker did not start');
  for (let round = 0; round < 200; round += 1) {
    await runner.tick();
    if (runner.busy === 0 && (await state.queue.list({ states: ['queued', 'resumed'], limit: 1 })).length === 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('the queue did not drain');
}
