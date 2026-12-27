/** What the three AI modules take from a request: who is acting, and the handle and key the services work with. */
import { credentialKey } from '../../core/secrets/index.ts';
import { validation } from '../../core/errors.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { HandlerContext } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import type { AccountsEnv, Actor } from './service.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { envAccountsOf, registerEnvAccounts } from './env-accounts.ts';

/** The permission that manages the organisation's accounts and pools. (A dedicated key is an intake item.) */
export const MANAGE_PERMISSION = 'org.manage';

export function actorOf(principal: Principal): Actor {
  const org = principal.org;
  if (org === null) throw validation('Pick an organisation first.');
  return {
    userId: principal.userId,
    orgId: org.id,
    manager: org.permissions.has(MANAGE_PERMISSION),
    roleId: org.roleId,
    // An admin of this app sees every account in the list (2026-12-04); using and changing stay as above.
    admin: isServerAdmin(principal),
  };
}

const keys = new WeakMap<AppServices['config'], Buffer>();

/**
 * The sealing key: CREDENTIAL_KEY when set, else derived from the deployment's secret (core/secrets/app-keys.ts). In
 * local mode it also carries the keys from the environment, held in memory (./env-accounts.ts).
 */
export function sealingKey(services: AppServices): Buffer {
  const config = services.config;
  let key = keys.get(config);
  if (key === undefined) {
    key = credentialKey(secretFor(config, 'credentials'));
    keys.set(config, key);
    registerEnvAccounts(key, envAccountsOf(config, LOCAL_ORG_ID, services.now()));
  }
  return key;
}

export const envOf = (ctx: Pick<HandlerContext, 'db'>, services: AppServices): AccountsEnv => ({
  db: ctx.db,
  key: sealingKey(services),
  now: services.now,
});
