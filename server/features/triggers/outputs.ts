/**
 * What a firing makes (A2b.5's outputs), each through its own module's sink, each in the transaction that records it
 * as done (the queue's `advance`), so a resumed run never makes one twice:
 *
 *  - a REPORT and a TASK: rows the Code tab's Automations panel lists (the server has no task store of its own yet);
 *  - a NOTIFICATION: the notifications module's `notify` hook, which also reaches the person's push devices;
 *  - a BRANCH READY FOR REVIEW: the git service (./review-branch.ts), recorded with its name;
 *  - an outgoing signed WEBHOOK: a delivery row and its job (./outbound.ts), retried with backoff.
 */
import { randomUUID } from 'node:crypto';
import type { AutomationOutput } from '../../../src/api/contract/index.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import type { RunContext } from '../work-queue/runner.ts';
import type { QueueTrx } from '../work-queue/store.ts';
import { DELIVER_JOB } from './outbound.ts';
import { triggersDb, type FiringRow, type TriggerRow } from './repo.ts';
import { triggersOf } from './state.ts';

const BODY_LIMIT = 20_000;
const NOTIFICATION_LIMIT = 500;

export interface OutputInput {
  readonly trigger: TriggerRow;
  readonly firing: FiringRow;
  readonly position: number;
  /** The session's answer, or what fired it when there was no session. */
  readonly text: string;
}

/** The branch a firing's review output gets: stable per firing, so a resumed run finds it. */
export const reviewBranchName = (trigger: TriggerRow, firing: FiringRow): string =>
  `automation/${trigger.id.slice(0, 8)}-${firing.id.slice(0, 8)}`;

/** The effect `output` has, to be committed with its checkpoint; anything outside a transaction is done first. */
export async function outputEffect(
  services: AppServices,
  context: RunContext,
  output: AutomationOutput,
  input: OutputInput,
): Promise<(trx: QueueTrx) => Promise<void>> {
  const { trigger, firing, position, text } = input;
  const at = services.now();
  const record =
    (kind: 'report' | 'notification' | 'task' | 'review_branch', title: string, ref: string | null) =>
    async (trx: QueueTrx): Promise<void> => {
      await triggersDb(trx)
        .insertInto('automation_outputs')
        .values({
          id: randomUUID(),
          firing_id: firing.id,
          trigger_id: trigger.id,
          user_id: trigger.user_id,
          project_id: trigger.project_id,
          position,
          kind,
          title,
          body: text.slice(0, BODY_LIMIT),
          ref,
          created_at: at,
        })
        .execute();
    };
  switch (output.kind) {
    case 'report':
      return record('report', trigger.name, null);
    case 'task':
      return record('task', output.title, null);
    case 'notification':
      return async (trx) => {
        await services.hooks.notify(trx, {
          userId: trigger.user_id,
          orgId: trigger.org_id,
          kind: 'system',
          title: trigger.name,
          body: text.slice(0, NOTIFICATION_LIMIT),
          subject: { kind: 'automation', id: firing.id, parentId: trigger.project_id },
        });
        await record('notification', trigger.name, null)(trx);
      };
    case 'review_branch': {
      const made = await triggersOf(services).reviewBranches.create({
        principal: context.principal,
        projectId: trigger.project_id,
        branch: reviewBranchName(trigger, firing),
        ledger: { kind: 'automationRun', projectId: trigger.project_id, runId: firing.id },
      });
      return record('review_branch', trigger.name, made.branch);
    }
    case 'webhook':
      return async (trx) => {
        const id = randomUUID();
        const body = JSON.stringify({
          type: 'automation.fired',
          triggerId: trigger.id,
          firingId: firing.id,
          event: firing.event_key,
          projectId: trigger.project_id,
          text: text.slice(0, BODY_LIMIT),
          firedAt: firing.fired_at.toISOString(),
        });
        await triggersDb(trx)
          .insertInto('automation_deliveries')
          .values({
            id,
            firing_id: firing.id,
            trigger_id: trigger.id,
            user_id: trigger.user_id,
            position,
            url: output.url,
            body,
            state: 'pending',
            attempts: 0,
            last_status: null,
            last_error: null,
            next_attempt_at: at,
            created_at: at,
            updated_at: at,
          })
          .execute();
        await enqueue(triggersDb(trx), DELIVER_JOB, { deliveryId: id }, { dedupeKey: `${DELIVER_JOB}:${id}:1` });
      };
  }
}
