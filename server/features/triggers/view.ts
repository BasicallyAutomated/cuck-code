/** The triggers module's rows as the app sees them (src/api/contract/automations.ts). */
import type { CodeAutomationOutput, CodeTrigger, CodeWebhookDelivery } from '../../../src/api/contract/index.ts';
import type { Selectable } from 'kysely';
import { deliveryHost } from './outbound.ts';
import { actionOf, sourceOf, type DeliveryRow, type TriggerRow, type TriggersTables } from './repo.ts';

export function triggerView(row: TriggerRow): CodeTrigger {
  const source = sourceOf(row);
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    enabled: row.enabled,
    source,
    action: actionOf(row),
    secretPreview: row.secret_preview,
    healthy: source.kind === 'monitor' ? row.monitor_healthy : null,
    lastFiredAt: row.last_fired_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export function outputView(row: Selectable<TriggersTables['automation_outputs']>): CodeAutomationOutput {
  return {
    id: row.id,
    triggerId: row.trigger_id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    ref: row.ref,
    createdAt: row.created_at.toISOString(),
  };
}

export function deliveryView(row: DeliveryRow): CodeWebhookDelivery {
  return {
    id: row.id,
    triggerId: row.trigger_id,
    host: deliveryHost(row),
    state: row.state,
    attempts: row.attempts,
    lastStatus: row.last_status,
    nextAttemptAt: row.next_attempt_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}
