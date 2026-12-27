/**
 * Secrets by reference (A3.14; DESIGN § Additions 6): the routes of a project's and an organisation's secrets.
 *
 *   ./service.ts    THE store (the only reader and writer of project_secrets), including A2d.4's import sink
 *   ./resolver.ts   names → values at the runner's exec boundary only (server/features/code/sandbox-execution.ts)
 *   ./rights.ts     who may list, use and change them (A1.4's roles)
 *   ./env.ts        the exec path's view of them, and the contributor seam for canary secrets (A3.19)
 *   ./canary/       canary secrets (A3.19): fake credentials planted in every sandbox, watched for at the egress
 *                   proxy and in every model request; switched on below once the server is ready
 *
 * A value travels INWARD only: put carries it in and answers metadata, and no endpoint returns one. Writes are not
 * replayed from an Idempotency-Key store (`idempotent: false`): a stored answer would be harmless, a stored request
 * body would not.
 */
import {
  projectSecretListSchema,
  projectSecretSchema,
  putProjectSecretRequestSchema,
} from '../../../src/api/worker/http/code.ts';
import { nullSchema } from '../../../src/api/worker/schemas.ts';
import type { PutProjectSecretRequest } from '../../../src/api/contract/index.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import * as secrets from './service.ts';
import { registerCanaries } from './canary/register.ts';

/** Values are guessable-input surfaces: writes are limited per person. */
const writeLimit = { bucket: 'project-secrets.write', limit: 300, windowSeconds: 3600 } as const;

/** The parsed body as the contract's type (an absent description stays absent). */
const putBody = (body: {
  readonly value: string;
  readonly description?: string | undefined;
}): PutProjectSecretRequest =>
  body.description === undefined ? { value: body.value } : { value: body.value, description: body.description };

const envOf = (ctx: HandlerContext): secrets.SecretsEnv => ({ db: ctx.db, services: ctx.services });

export const projectSecretsModule = defineModule({
  id: 'project-secrets',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes) {
    routes.add('listCodeProjectSecrets', { response: projectSecretListSchema }, ({ path, ctx }) =>
      secrets.listForProject(envOf(ctx), signedIn(ctx), path.projectId),
    );
    routes.add(
      'putCodeProjectSecret',
      { body: putProjectSecretRequestSchema, response: projectSecretSchema, idempotent: false, rateLimit: writeLimit },
      ({ path, body, ctx }) =>
        secrets.putForProject(envOf(ctx), signedIn(ctx), path.projectId, path.name, putBody(body)),
    );
    routes.add('deleteCodeProjectSecret', { response: nullSchema }, ({ path, ctx }) =>
      secrets.deleteForProject(envOf(ctx), signedIn(ctx), path.projectId, path.name),
    );
    routes.add('listOrgSecrets', { response: projectSecretListSchema }, ({ ctx }) =>
      secrets.listForOrg(envOf(ctx), signedIn(ctx)),
    );
    routes.add(
      'putOrgSecret',
      { body: putProjectSecretRequestSchema, response: projectSecretSchema, idempotent: false, rateLimit: writeLimit },
      ({ path, body, ctx }) => secrets.putForOrg(envOf(ctx), signedIn(ctx), path.name, putBody(body)),
    );
    routes.add('deleteOrgSecret', { response: nullSchema }, ({ path, ctx }) =>
      secrets.deleteForOrg(envOf(ctx), signedIn(ctx), path.name),
    );
  },
  http(app, services) {
    let off: (() => void) | null = null;
    app.addHook('onReady', () => {
      off = registerCanaries(services);
      return Promise.resolve();
    });
    app.addHook('preClose', () => {
      off?.();
      return Promise.resolve();
    });
  },
});
