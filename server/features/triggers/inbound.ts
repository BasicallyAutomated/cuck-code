/**
 * Incoming signed webhooks (A2b.5): `POST /v1/hooks/automations/:triggerId` with a JSON body, signed with the
 * trigger's secret (./signing.ts). Plain HTTP beside the contract, because the signature covers the EXACT bytes (a
 * contract endpoint parses them first). Refused, with nothing fired: an unknown or disabled trigger (404, the same
 * answer as one that does not exist), missing headers (400), a bad signature or a timestamp outside five minutes
 * (401), a webhook id it already took (409). Accepted (202): the firing is queued, the work runs later.
 */
import type { FastifyInstance } from 'fastify';
import type { AppServices } from '../../core/module.ts';
import { isUuid } from '../../core/ids.ts';
import { openSecret } from '../../core/webhooks/signing.ts';
import { fireTrigger } from './fire.ts';
import { sourceOf, triggersDb } from './repo.ts';
import { verifyIncoming } from './signing.ts';
import { triggersOf } from './state.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';

export const HOOK_PATH = '/v1/hooks/automations/:triggerId';
export const hookUrlOf = (triggerId: string): string => `/v1/hooks/automations/${triggerId}`;

const BODY_LIMIT = 256 * 1024;
const DETAIL_LIMIT = 2_000;

const header = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

export function registerInboundHooks(app: FastifyInstance, services: AppServices): void {
  void app.register((scope, _options, done) => {
    // The raw text: what was signed is what is checked.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'string', bodyLimit: BODY_LIMIT }, (_request, body, next) => {
      next(null, body);
    });
    scope.post<{ Params: { triggerId: string } }>(HOOK_PATH, async (request, reply) => {
      const refuse = (status: number, code: string) => reply.code(status).send({ error: { code } });
      const { triggerId } = request.params;
      if (!isUuid(triggerId)) return refuse(404, 'not_found');
      const trigger = await triggersDb(services.db)
        .selectFrom('automation_triggers')
        .selectAll()
        .where('id', '=', triggerId)
        .executeTakeFirst();
      if (trigger === undefined || !trigger.enabled || sourceOf(trigger).kind !== 'webhook') {
        return refuse(404, 'not_found');
      }
      const secret = openSecret(secretFor(services.config, 'webhooks'), trigger.secret_sealed);
      if (secret === null) return refuse(404, 'not_found');
      const body = typeof request.body === 'string' ? request.body : '';
      const id = header(request.headers['webhook-id']);
      const verify = triggersOf(services).decide?.verify ?? verifyIncoming;
      const refusal = verify(
        secret,
        {
          id,
          timestamp: header(request.headers['webhook-timestamp']),
          signature: header(request.headers['webhook-signature']),
        },
        body,
        services.now().getTime(),
      );
      if (refusal === 'missing_headers') return refuse(400, refusal);
      if (refusal !== null) return refuse(401, refusal);
      const webhookKey = triggersOf(services).decide?.webhookKey ?? ((hookId: string) => `webhook:${hookId}`);
      const key = webhookKey(id ?? '', header(request.headers['webhook-timestamp']) ?? '');
      const firing = await fireTrigger(services, trigger, key, {
        webhookId: id,
        body: body.slice(0, DETAIL_LIMIT),
      });
      if (firing === null) return refuse(409, 'replayed');
      return reply.code(202).send({ firingId: firing.id });
    });
    done();
  });
}
