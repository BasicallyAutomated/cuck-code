/**
 * The people of this app over HTTP (../../contract/directory.ts): the zod schemas HttpBackend validates answers with,
 * and the engine its requests with (server/features/directory). A password's bounds are onboarding's (8 to 200
 * characters, ./auth.ts); it is taken, never answered.
 */
import * as z from 'zod';
import type { directoryApi } from '../../contract/index.ts';
import { exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const displayName = z.string().trim().min(1).max(80);
const password = z.string().min(8).max(200);

export const personHubSchema = z.object({ linkId: z.string(), hubName: z.string() }).readonly();

export const personSignInSchema = z
  .object({ password: z.boolean(), autohubLinks: z.number().int().nonnegative() })
  .readonly();

export const directoryPersonSchema = z
  .object({
    id,
    displayName: z.string(),
    email: z.string(),
    admin: z.boolean(),
    disabled: z.boolean(),
    owner: z.boolean(),
    createdAt: timestamp,
    ...exactPartial({ signIn: personSignInSchema, hubs: z.array(personHubSchema).readonly() }),
  })
  .readonly();

export const directoryPersonListSchema = z.object({ people: z.array(directoryPersonSchema).readonly() }).readonly();

export const createPersonRequestSchema = z
  .object({
    displayName,
    email: z.email().max(254),
    password,
    ...exactPartial({ admin: z.boolean() }),
  })
  .strict()
  .readonly();

export const updatePersonRequestSchema = z
  .object(exactPartial({ disabled: z.boolean(), admin: z.boolean(), displayName }))
  .strict()
  .readonly();

export const resetPersonPasswordRequestSchema = z.object({ password }).strict().readonly();

/**
 * The current password is only compared, so any length up to the bound is taken (an old one may be shorter). Left out
 * only by a person with no password yet: the engine checks that.
 */
export const changeOwnPasswordRequestSchema = z
  .object({ ...exactPartial({ current: z.string().min(1).max(200) }), password })
  .strict()
  .readonly();

export const autohubSignInSchema = z
  .object({
    linkId: z.string(),
    hubName: z.string(),
    linkedAt: timestamp,
    origin: z.enum(['created', 'linked', 'synced']),
  })
  .readonly();

export const signInMethodsSchema = z
  .object({ password: z.boolean(), autohub: z.array(autohubSignInSchema).readonly() })
  .readonly();

export const passwordChangeResultSchema = z.object({ done: z.literal(true) }).readonly();

// @gen:schemas

export const directoryHttp = {
  listPeople: directoryPersonListSchema,
  createPerson: directoryPersonSchema,
  updatePerson: directoryPersonSchema,
  // The bodies (with the passwords) go in the requests built from the params; nothing of them is logged.
  resetPersonPassword: passwordChangeResultSchema,
  changeOwnPassword: passwordChangeResultSchema,
  getMySignInMethods: signInMethodsSchema,
  unlinkMyAutohub: signInMethodsSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof directoryApi>;
