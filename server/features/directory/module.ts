/**
 * The people of this app (accounts phase 2c, 2026-12-02; src/api/contract/directory.ts, the rules in
 * ./service.ts). No tables of its own: it writes the identity's (`users`, `orgs`, `org_members`, `server_admins`).
 *
 * The LAN page hears of a change once it has COMMITTED (../lan/module.ts › `endLanSignInsOf`, `forgetLanAccounts`):
 * so a change that also ends sign-ins runs in a transaction of its own (`ctx.tenant`), then ends them. A person
 * disabled, or their password reset, loses every sign-in; a person changing their own keeps the one they did it from
 * (the LAN page names it to the engine with its forwarder's mark: core/http/client-ip.ts › `forwardedSignInOf`) and
 * loses the others; from the desktop window, where there is no sign-in, they lose them all.
 *
 * Passwords are hashed before any write, so no transaction holds the writer while argon2id runs. A person's own change
 * is rate-limited per person (the current password is a guess an attacker on a signed-in page could repeat).
 */
import {
  changeOwnPasswordRequestSchema,
  createPersonRequestSchema,
  directoryPersonListSchema,
  directoryPersonSchema,
  passwordChangeResultSchema,
  resetPersonPasswordRequestSchema,
  signInMethodsSchema,
  updatePersonRequestSchema,
} from '../../../src/api/worker/http/directory.ts';
import { hashPassword, verifyPassword } from '../../core/auth/password.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { forwardedSignInOf, requestClientKey } from '../../core/http/client-ip.ts';
import { signedIn, type HandlerContext, type RouteRateLimit } from '../../core/http/routes.ts';
import { conflict, forbidden } from '../../core/errors.ts';
import { defineModule } from '../../core/module.ts';
import { localIdentitySeams } from '../auth/local.ts';
import { endLanSignInsOf, forgetLanAccounts } from '../lan/module.ts';
import {
  changeOwnPassword,
  createPerson,
  listPeople,
  passwordHashOf,
  requireAdmin,
  resetPassword,
  signInMethodsOf,
  unlinkOwnAutohub,
  updatePerson,
  type Asker,
} from './service.ts';

/** A person's own password change: per person (the one the request is), enough for typos. */
const OWN_PASSWORD_LIMIT: RouteRateLimit = {
  bucket: 'directory.ownPassword',
  limit: 10,
  windowSeconds: 600,
  key: (request) => `person:${localIdentitySeams.personOf(request.headers)}`,
};

const DONE = { done: true } as const;

export const directoryModule = defineModule({
  id: 'directory',
  routes(routes, services) {
    const askerOf = (ctx: HandlerContext): Asker => ({
      principal: signedIn(ctx),
      address: requestClientKey(ctx.request, services.config.TRUST_PROXY),
    });

    routes.add('listPeople', { response: directoryPersonListSchema }, ({ ctx }) => listPeople(ctx.db, signedIn(ctx)));

    routes.add(
      'createPerson',
      { body: createPersonRequestSchema, response: directoryPersonSchema },
      async ({ body, ctx }) => {
        const asker = askerOf(ctx);
        requireAdmin(asker.principal);
        const passwordHash = await hashPassword(body.password);
        return createPerson(ctx.db, services, asker, body, passwordHash);
      },
    );

    routes.add(
      'updatePerson',
      { body: updatePersonRequestSchema, response: directoryPersonSchema },
      async ({ path, body, ctx }) => {
        const asker = askerOf(ctx);
        requireAdmin(asker.principal);
        const update = await ctx.tenant((trx) => updatePerson(trx, services, asker, path.userId, body));
        if (update.disabled) await endLanSignInsOf(services, path.userId);
        forgetLanAccounts(services);
        return update.person;
      },
    );

    routes.add(
      'resetPersonPassword',
      { body: resetPersonPasswordRequestSchema, response: passwordChangeResultSchema },
      async ({ path, body, ctx }) => {
        const asker = askerOf(ctx);
        requireAdmin(asker.principal);
        await ctx.tenant((trx) => resetPassword(trx, services, asker, path.userId, body.password));
        await endLanSignInsOf(services, path.userId);
        forgetLanAccounts(services);
        return DONE;
      },
    );

    routes.add(
      'changeOwnPassword',
      { body: changeOwnPasswordRequestSchema, response: passwordChangeResultSchema, rateLimit: OWN_PASSWORD_LIMIT },
      async ({ body, ctx }) => {
        const asker = askerOf(ctx);
        const stored = await ctx.read((snapshot) => passwordHashOf(snapshot, asker.principal.userId));
        if (stored !== null) {
          // A password exists: the current one first, always.
          if (body.current === undefined) throw forbidden('Enter your current password first.');
          if (!(await verifyPassword(body.current, stored))) throw forbidden('The current password is not right.');
        } else if (asker.principal.userId === LOCAL_USER_ID) {
          throw conflict('There is no password to change yet: finish the first-run set-up.');
        }
        // Else a person with none yet (made at the AutoHUB welcome, accounts phase 4a) sets their first one.
        await ctx.tenant((trx) => changeOwnPassword(trx, services, asker, body.password));
        await endLanSignInsOf(services, asker.principal.userId, forwardedSignInOf(ctx.request.headers));
        forgetLanAccounts(services);
        return DONE;
      },
    );

    // Accounts phase 4a: the person's own ways in, and removing an AutoHUB link while another way in remains.
    routes.add('getMySignInMethods', { response: signInMethodsSchema }, ({ ctx }) =>
      signInMethodsOf(ctx.db, signedIn(ctx).userId),
    );
    routes.add('unlinkMyAutohub', { response: signInMethodsSchema, transaction: 'eager' }, ({ path, ctx }) =>
      unlinkOwnAutohub(ctx.db, services, askerOf(ctx), path.linkId),
    );
  },
});
