/**
 * The session over HTTP (L.11: no sign-in is left, only `getSession`). `sessionSchema` is also the local engine's
 * answer schema (server/features/auth/local.ts). There is no token to keep or refresh (L.13): HttpBackend sends the
 * launch token, or nothing on the LAN page (its cookie), and the engine answers for its one person.
 */
import * as z from 'zod';
import type { authApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const sessionSchema = z
  .object({
    user: z
      .object({
        id,
        displayName: z.string(),
        email: z.string(),
        emailVerified: z.boolean(),
        ...exactPartial({ admin: z.boolean() }),
      })
      .readonly(),
    expiresAt: timestamp,
  })
  .readonly();

export const getOnboardingResultSchema = z.object({ required: z.boolean() }).readonly();

/** The password's bounds match the LAN page's own (server/core/lan/password.ts: 8 to 200 characters). */
export const completeOnboardingRequestSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    email: z.email().max(254),
    password: z.string().min(8).max(200),
  })
  .readonly();

export const completeOnboardingResultSchema = sessionSchema;

/** The welcome inside AutoHUB (accounts phase 4a): who the hub says the page is for, or nothing to do. */
export const getHubWelcomeResultSchema = z.discriminatedUnion('required', [
  z.object({ required: z.literal(false) }).readonly(),
  z
    .object({
      required: z.literal(true),
      hubName: z.string(),
      name: z.string(),
      email: z.string().nullable(),
      addressTaken: z.boolean(),
      takenFrom: z.string().min(1).nullable().exactOptional(),
    })
    .readonly(),
]);

/** The password is only compared (any length up to the LAN page's bound, like changeOwnPassword's current one). */
export const completeHubWelcomeRequestSchema = z.discriminatedUnion('mode', [
  z
    .object({ mode: z.literal('create') })
    .strict()
    .readonly(),
  z
    .object({ mode: z.literal('link'), email: z.email().max(254), password: z.string().min(1).max(200) })
    .strict()
    .readonly(),
]);

export const completeHubWelcomeResultSchema = sessionSchema;

// @gen:schemas

export const authHttp = {
  getSession: async (http, params, ctx) => {
    try {
      return await http.json('getSession', params, sessionSchema, ctx, null);
    } catch (error) {
      // Refused (no launch token, a wrong one, the LAN page's cookie gone): no session.
      if (error instanceof ApiFailure && error.body.code === 'unauthorized') return null;
      throw error;
    }
  },
  getOnboarding: getOnboardingResultSchema,
  // The body (with the password) goes in the request built from the params; nothing of it is logged.
  completeOnboarding: completeOnboardingResultSchema,
  getHubWelcome: getHubWelcomeResultSchema,
  // The body (with the password, when linking) goes in the request built from the params; nothing of it is logged.
  completeHubWelcome: completeHubWelcomeResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof authApi>;
