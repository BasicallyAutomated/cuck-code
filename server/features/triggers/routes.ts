/**
 * The Automations endpoints (src/api/contract/automations.ts): a project's triggers, its queued runs and what its
 * triggers made, through the person's row-level-security transaction (another person's are not found). Making one
 * needs the right to change the project (`openForCode(…, 'work')`); its signing secret is shown once, in the answer.
 */
import { randomUUID } from 'node:crypto';
import type { CreateCodeTriggerRequest } from '../../../src/api/contract/index.ts';
import {
  codeAutomationsSchema,
  createCodeTriggerRequestSchema,
  createdCodeTriggerSchema,
} from '../../../src/api/worker/http/automations.ts';
import { nullSchema } from '../../../src/api/worker/schemas.ts';
import { notFound, validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { checkPublicUrl, SafeFetchError } from '../../core/net/safe-fetch.ts';
import { openForCode } from '../code/workspace.ts';
import { newSigningSecret, sealSecret } from '../../core/webhooks/signing.ts';
import { queuedRunView } from '../work-queue/view.ts';
import { hookUrlOf } from './inbound.ts';
import { triggersDb } from './repo.ts';
import { triggersOf } from './state.ts';
import { deliveryView, outputView, triggerView } from './view.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';

const LIST_LIMIT = 50;
const TRIGGERS_PER_PROJECT = 50;

/** What a request cannot carry past the schema: a pattern that does not compile, a webhook to a private address. */
function checkRequest(services: AppServices, body: CreateCodeTriggerRequest): void {
  if (body.action.prompt === null && body.action.outputs.length === 0) {
    throw validation('An automation needs a prompt or at least one output.');
  }
  if (body.source.kind === 'monitor' && body.source.check.kind === 'log') {
    try {
      new RegExp(body.source.check.pattern, 'm');
    } catch {
      throw validation('The log pattern is not a valid regular expression.');
    }
  }
  if (body.source.kind === 'monitor' && body.source.check.kind === 'url') checkUrl(services, body.source.check.url);
  for (const output of body.action.outputs) if (output.kind === 'webhook') checkUrl(services, output.url);
}

function checkUrl(services: AppServices, url: string): void {
  try {
    checkPublicUrl(url, triggersOf(services).urlRules);
  } catch (error) {
    if (error instanceof SafeFetchError) throw validation(error.message);
    throw error;
  }
}

export function triggersRoutes(routes: Routes, services: AppServices): void {
  routes.add('getCodeAutomations', { response: codeAutomationsSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    await openForCode(ctx.db, services, principal, path.projectId, 'read');
    const db = triggersDb(ctx.db);
    const [triggers, runs, outputs, deliveries] = await Promise.all([
      db
        .selectFrom('automation_triggers')
        .selectAll()
        .where('project_id', '=', path.projectId)
        .orderBy('created_at')
        .orderBy('id')
        .limit(TRIGGERS_PER_PROJECT)
        .execute(),
      db
        .selectFrom('work_runs')
        .selectAll()
        .where('project_id', '=', path.projectId)
        .orderBy('enqueued_at', 'desc')
        .orderBy('id', 'desc')
        .limit(LIST_LIMIT)
        .execute(),
      db
        .selectFrom('automation_outputs')
        .selectAll()
        .where('project_id', '=', path.projectId)
        .orderBy('created_at', 'desc')
        .limit(LIST_LIMIT)
        .execute(),
      db
        .selectFrom('automation_deliveries as d')
        .innerJoin('automation_triggers as t', 't.id', 'd.trigger_id')
        .selectAll('d')
        .where('t.project_id', '=', path.projectId)
        .orderBy('d.created_at', 'desc')
        .limit(LIST_LIMIT)
        .execute(),
    ]);
    return {
      triggers: triggers.map(triggerView),
      runs: runs.map(queuedRunView),
      outputs: outputs.map(outputView),
      deliveries: deliveries.map(deliveryView),
    };
  });

  routes.add(
    'createCodeTrigger',
    { body: createCodeTriggerRequestSchema, response: createdCodeTriggerSchema },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, services, principal, path.projectId, 'work');
      checkRequest(services, body);
      const db = triggersDb(ctx.db);
      const existing = await db
        .selectFrom('automation_triggers')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('project_id', '=', project.id)
        .executeTakeFirstOrThrow();
      if (Number(existing.n) >= TRIGGERS_PER_PROJECT) {
        throw validation(`A project can have at most ${String(TRIGGERS_PER_PROJECT)} automations.`);
      }
      const secret = newSigningSecret();
      const now = services.now();
      const row = await db
        .insertInto('automation_triggers')
        .values({
          id: randomUUID(),
          user_id: principal.userId,
          org_id: principal.org?.id ?? null,
          project_id: project.id,
          name: body.name,
          enabled: true,
          source: JSON.stringify(body.source),
          action: JSON.stringify(body.action),
          secret_sealed: sealSecret(secretFor(services.config, 'webhooks'), secret.secret),
          secret_preview: secret.secret.slice(-4),
          last_slot: null,
          monitor_failures: 0,
          monitor_episode: 0,
          monitor_fired: false,
          monitor_healthy: null,
          monitor_checked_at: null,
          last_fired_at: null,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      // Where it starts (A5.11): in shadow unless the person chose live; without shadow mode here, it acts.
      await triggersOf(services).gate?.created(db, row, body.startIn ?? 'shadow', principal);
      return {
        trigger: triggerView(row),
        secret: secret.secret,
        hookUrl: body.source.kind === 'webhook' ? hookUrlOf(row.id) : null,
      };
    },
  );

  routes.add('deleteCodeTrigger', { response: nullSchema }, async ({ path, ctx }) => {
    signedIn(ctx);
    if (!isUuid(path.triggerId)) throw notFound('The automation');
    const deleted = await triggersDb(ctx.db)
      .deleteFrom('automation_triggers')
      .where('id', '=', path.triggerId)
      .executeTakeFirst();
    if (deleted.numDeletedRows === 0n) throw notFound('The automation');
    return null;
  });
}
