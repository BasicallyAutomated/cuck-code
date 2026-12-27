/**
 * Credentials (2026-11-24; docs/architecture/credentials.md): the person's API keys, logins, SSH keys, secrets
 * and sets of environment variables, used by agents BY NAME.
 *
 *   ./service.ts   THE store (the only reader and writer of `credentials` and `credential_uses`)
 *   ./fields.ts    what each type holds, its environment variables and placeholders, substitution (pure)
 *   ./broker.ts    rules, first-use approvals, the exec ticket and its process runner, the session's scrub
 *   ./http.ts      `http_request`'s server half (placeholders filled in here, for allowed hosts only)
 *   ./hub.ts       credentials kept in the linked AutoHUB (hub API 2.6, `hubCredentials`)
 *
 * The routes answer names, rules, masks and fingerprints only: a value goes IN (create, replace) and never comes back.
 * Writes are never replayed from an Idempotency-Key store (`idempotent: false`): a stored request body would hold a
 * value.
 */
import {
  createCredentialRequestSchema,
  credentialListSchema,
  credentialSchema,
  credentialUseListSchema,
  linkHubCredentialRequestSchema,
  replaceCredentialValueRequestSchema,
  updateCredentialRequestSchema,
} from '../../../src/api/worker/http/credentials.ts';
import { nullSchema } from '../../../src/api/worker/schemas.ts';
import type {
  CreateCredentialRequest,
  CredentialRules,
  UpdateCredentialRequest,
} from '../../../src/api/contract/index.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { notFound } from '../../core/errors.ts';
import { defineModule } from '../../core/module.ts';
import { hubCredentialKey, hubLinkIds, hubOffers } from './hub.ts';
import * as store from './service.ts';

const writeLimit = { bucket: 'credentials.write', limit: 300, windowSeconds: 3600 } as const;

const envOf = (ctx: HandlerContext): store.StoreEnv => ({ db: ctx.db, services: ctx.services });

const rulesOf = (rules: {
  readonly projectIds: readonly string[] | null;
  readonly tools: CredentialRules['tools'];
  readonly hosts: readonly string[];
  readonly trusted: boolean;
  readonly fillAnywhere: boolean;
}): CredentialRules => ({
  projectIds: rules.projectIds,
  tools: rules.tools,
  hosts: rules.hosts,
  trusted: rules.trusted,
  fillAnywhere: rules.fillAnywhere,
});

export const credentialsModule = defineModule({
  id: 'credentials',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes) {
    routes.add('listCredentials', { response: credentialListSchema }, async ({ ctx }) => {
      const principal = signedIn(ctx);
      const rows = await store.rowsOf(envOf(ctx), principal.userId);
      // Accounts phase 4b: each paired hub's shared credentials; one is "linked as" only by a credential of its hub.
      const linked = new Map(
        rows.flatMap((row) => {
          const link = row.hub_link_id ?? null;
          return row.hub_credential_id === null || link === null
            ? []
            : [[hubCredentialKey(link, row.hub_credential_id), row.id] as const];
        }),
      );
      const links = await hubLinkIds(ctx.services, ctx.db);
      return {
        items: rows.map(store.toView),
        hub: await hubOffers(ctx.services, ctx.db, linked, principal.userId, links),
      };
    });
    routes.add(
      'createCredential',
      { body: createCredentialRequestSchema, response: credentialSchema, idempotent: false, rateLimit: writeLimit },
      ({ body, ctx }) => {
        const request: CreateCredentialRequest = {
          name: body.name,
          type: body.type,
          fields: body.fields,
          rules: rulesOf(body.rules),
          ...(body.description === undefined ? {} : { description: body.description }),
        };
        return store.create(envOf(ctx), signedIn(ctx).userId, request);
      },
    );
    routes.add(
      'updateCredential',
      { body: updateCredentialRequestSchema, response: credentialSchema, idempotent: false, rateLimit: writeLimit },
      ({ path, body, ctx }) => {
        const request: UpdateCredentialRequest = {
          ...(body.description === undefined ? {} : { description: body.description }),
          ...(body.rules === undefined ? {} : { rules: rulesOf(body.rules) }),
        };
        return store.update(envOf(ctx), signedIn(ctx).userId, path.credentialId, request);
      },
    );
    routes.add(
      'replaceCredentialValue',
      {
        body: replaceCredentialValueRequestSchema,
        response: credentialSchema,
        idempotent: false,
        rateLimit: writeLimit,
      },
      ({ path, body, ctx }) =>
        store.replaceValue(envOf(ctx), signedIn(ctx).userId, path.credentialId, { fields: body.fields }),
    );
    routes.add('deleteCredential', { response: nullSchema }, ({ path, ctx }) =>
      store.remove(envOf(ctx), signedIn(ctx).userId, path.credentialId),
    );
    routes.add('listCredentialUses', { response: credentialUseListSchema }, ({ path, ctx }) =>
      store.uses(envOf(ctx), signedIn(ctx).userId, path.credentialId),
    );
    routes.add(
      'linkHubCredential',
      { body: linkHubCredentialRequestSchema, response: credentialSchema, idempotent: false, rateLimit: writeLimit },
      async ({ body, ctx }) => {
        const principal = signedIn(ctx);
        // The hub it names (none: the first hub offering that id, the primary's first), and only a credential that
        // hub offers this person.
        const links = await hubLinkIds(ctx.services, ctx.db);
        const offers = await hubOffers(ctx.services, ctx.db, new Map(), principal.userId, links);
        const offer = offers.items.find(
          (item) =>
            item.hubCredentialId === body.hubCredentialId && (body.linkId === undefined || item.linkId === body.linkId),
        );
        if (offer?.linkId === undefined) throw notFound('That AutoHUB credential');
        return store.linkHub(
          envOf(ctx),
          principal.userId,
          {
            hubCredentialId: body.hubCredentialId,
            linkId: offer.linkId,
            rules: rulesOf(body.rules),
            ...(body.name === undefined ? {} : { name: body.name }),
          },
          offer,
        );
      },
    );
  },
});
