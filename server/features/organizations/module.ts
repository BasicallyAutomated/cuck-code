/**
 * Organisations (accounts phase 2d, 2026-12-02; src/api/contract/organizations.ts, the rules in ./service.ts).
 * No tables of its own: it writes the identity's (`orgs`, `org_members`). The membership changes run in an eager
 * transaction, so the last-owner check and the write are one step (no unique key protects).
 */
import {
  addOrganizationMemberRequestSchema,
  createOrganizationRequestSchema,
  myOrganizationListSchema,
  myOrganizationSchema,
  organizationMemberListSchema,
  updateOrganizationMemberRequestSchema,
} from '../../../src/api/worker/http/organizations.ts';
import { requestClientKey } from '../../core/http/client-ip.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import {
  addMember,
  createOrganization,
  listMembers,
  listMine,
  removeMember,
  updateMember,
  type Asker,
} from './service.ts';

export const organizationsModule = defineModule({
  id: 'organizations',
  routes(routes, services) {
    const askerOf = (ctx: HandlerContext): Asker => ({
      principal: signedIn(ctx),
      address: requestClientKey(ctx.request, services.config.TRUST_PROXY),
    });

    routes.add('listMyOrganizations', { response: myOrganizationListSchema }, ({ ctx }) =>
      listMine(ctx.db, signedIn(ctx)),
    );
    routes.add(
      'createOrganization',
      { body: createOrganizationRequestSchema, response: myOrganizationSchema },
      ({ body, ctx }) => createOrganization(ctx.db, services, askerOf(ctx), body.name),
    );
    routes.add('listOrganizationMembers', { response: organizationMemberListSchema }, ({ path, ctx }) =>
      listMembers(ctx.db, signedIn(ctx), path.accountId),
    );
    routes.add(
      'addOrganizationMember',
      { body: addOrganizationMemberRequestSchema, response: organizationMemberListSchema, transaction: 'eager' },
      ({ path, body, ctx }) => addMember(ctx.db, services, askerOf(ctx), path.accountId, body),
    );
    routes.add(
      'updateOrganizationMember',
      { body: updateOrganizationMemberRequestSchema, response: organizationMemberListSchema, transaction: 'eager' },
      ({ path, body, ctx }) => updateMember(ctx.db, services, askerOf(ctx), path.accountId, path.userId, body.roleId),
    );
    routes.add(
      'removeOrganizationMember',
      { response: organizationMemberListSchema, transaction: 'eager' },
      ({ path, ctx }) => removeMember(ctx.db, services, askerOf(ctx), path.accountId, path.userId),
    );
  },
});
