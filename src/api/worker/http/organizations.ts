/**
 * Organisations over HTTP (../../contract/organizations.ts): the zod schemas HttpBackend validates answers with, and the
 * engine its requests with (server/features/organizations). Roles are the fixed four.
 */
import * as z from 'zod';
import type { BuiltInRoleId, organizationsApi } from '../../contract/index.ts';
import { id } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const roleIdSchema = z.enum(['owner', 'admin', 'member', 'guest'] as const satisfies readonly BuiltInRoleId[]);

export const organizationHubSchema = z.object({ linkId: z.string(), hubName: z.string() }).readonly();

export const myOrganizationSchema = z
  .object({
    id,
    name: z.string(),
    personal: z.boolean(),
    roleId: roleIdSchema,
    hub: organizationHubSchema.nullable().exactOptional(),
  })
  .readonly();

export const myOrganizationListSchema = z
  .object({ organizations: z.array(myOrganizationSchema).readonly(), currentId: id.nullable() })
  .readonly();

/** The same bounds as the `orgs.name` column (1 to 80 characters). */
export const createOrganizationRequestSchema = z
  .object({ name: z.string().trim().min(1).max(80) })
  .strict()
  .readonly();

export const organizationMemberSchema = z
  .object({
    userId: id,
    displayName: z.string(),
    email: z.string(),
    roleId: roleIdSchema,
    disabled: z.boolean(),
    fromHub: z.boolean().exactOptional(),
  })
  .readonly();

export const organizationMemberListSchema = z
  .object({ members: z.array(organizationMemberSchema).readonly() })
  .readonly();

export const addOrganizationMemberRequestSchema = z.object({ userId: id, roleId: roleIdSchema }).strict().readonly();

export const updateOrganizationMemberRequestSchema = z.object({ roleId: roleIdSchema }).strict().readonly();

// @gen:schemas

export const organizationsHttp = {
  listMyOrganizations: myOrganizationListSchema,
  createOrganization: myOrganizationSchema,
  listOrganizationMembers: organizationMemberListSchema,
  addOrganizationMember: organizationMemberListSchema,
  updateOrganizationMember: organizationMemberListSchema,
  removeOrganizationMember: organizationMemberListSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof organizationsApi>;
