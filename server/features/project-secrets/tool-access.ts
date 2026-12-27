/**
 * `list_project_secrets`'s host side (packages/agent-runtime/src/tools/secrets): the names, scopes and descriptions
 * of the secrets a person's commands in a project receive (an organisation secret a project secret replaces is left
 * out: the command gets the project's). Rights as for using them (./rights.ts). The server's session wiring passes
 * `createSecretsToolSet(secretNamesAccess(services, principal))` in `extraToolSets`.
 */
import type { SecretNamesAccess } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { SecretRights } from './rights.ts';
import { listForProject } from './service.ts';

export function secretNamesAccess(
  services: AppServices,
  principal: Principal,
  options: { readonly rights?: SecretRights } = {},
): SecretNamesAccess {
  return {
    async list(projectId) {
      try {
        const listed = await withTenant(
          services.db,
          { userId: principal.userId, orgId: principal.org?.id ?? null },
          (db) =>
            listForProject(
              { db, services, ...(options.rights === undefined ? {} : { rights: options.rights }) },
              principal,
              projectId,
            ),
        );
        return {
          ok: true,
          names: listed.items
            .filter((item) => !item.overridden)
            .map((item) => ({ name: item.name, scope: item.scope, description: item.description })),
        };
      } catch (error) {
        if (error instanceof HttpError) return { ok: false, message: "You cannot use this project's secrets." };
        throw error;
      }
    },
  };
}
