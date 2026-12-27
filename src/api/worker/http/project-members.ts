/**
 * A coding project's members over HTTP (contract: src/api/contract/project-members.ts): answers, the add body (a
 * person's id or their account's address) and the people a manager may share the project with.
 */
import * as z from 'zod';
import type { projectMembersApi } from '../../contract/index.ts';
import { id, nullSchema, timestamp } from '../schemas.ts';
import { codeProjectOwnerSchema } from './code.ts';
import type { HttpRoutesFor } from './types.ts';

export const codeProjectMemberSchema = z.object({ userId: id, displayName: z.string(), addedAt: timestamp }).readonly();

export const codeProjectMemberListSchema = z
  .object({
    projectId: id,
    owner: codeProjectOwnerSchema.nullable(),
    members: z.array(codeProjectMemberSchema).readonly(),
    canManage: z.boolean(),
    acceptsMembers: z.boolean(),
    viewerId: id,
  })
  .readonly();

export const addCodeProjectMemberRequestSchema = z.union([
  z.object({ email: z.string().trim().pipe(z.email().max(320)) }).strict(),
  z.object({ userId: id }).strict(),
]);

export const shareablePersonSchema = z.object({ userId: id, displayName: z.string(), email: z.string() }).readonly();

export const shareablePeopleListSchema = z
  .object({ projectId: id, people: z.array(shareablePersonSchema).readonly() })
  .readonly();

export const projectMembersHttp = {
  listCodeProjectMembers: codeProjectMemberListSchema,
  addCodeProjectMember: codeProjectMemberListSchema,
  removeCodeProjectMember: nullSchema,
  listShareablePeople: shareablePeopleListSchema,
} satisfies HttpRoutesFor<typeof projectMembersApi>;
