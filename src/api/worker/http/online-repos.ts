/** Online repositories over HTTP: the zod schemas the server checks requests with and HttpBackend its answers. */
import * as z from 'zod';
import type { onlineReposApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const onlineRepoSchema = z
  .object({
    id,
    name: z.string(),
    url: z.string(),
    branch: z.string(),
    credentialSecret: z.string().nullable(),
    checkedAt: timestamp.nullable(),
    ref: z.string(),
    incoming: count.nullable(),
    outgoing: count.nullable(),
    commits: z.array(z.object({ sha: z.string(), title: z.string(), at: timestamp }).readonly()).readonly(),
    conflicts: z.array(z.string()).readonly(),
    unrelated: z.boolean(),
  })
  .readonly();

export const onlineReposDataSchema = z
  .object({ repos: z.array(onlineRepoSchema).readonly(), branch: z.string().nullable() })
  .readonly();

export const createOnlineRepoRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    url: z.string().trim().min(1).max(2000),
    // git's own rules for a branch name, in the subset the app makes branches with (server/features/git/service.ts).
    branch: z
      .string()
      .trim()
      .regex(/^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\.lock(?:\/|$))[A-Za-z0-9._/-]{1,200}(?<![./])$/),
    credentialSecret: z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/)
      .nullable(),
  })
  .readonly();

export const onlineRepoMergeResultSchema = z
  .object({
    outcome: z.enum(['merged', 'up-to-date', 'conflicts', 'unsaved']),
    files: z.array(z.string()).readonly(),
    repo: onlineRepoSchema,
  })
  .readonly();

export const onlineRepoRemovedSchema = z.object({ removed: z.literal(true) }).readonly();

// @gen:schemas

export const onlineReposHttp = {
  listOnlineRepos: onlineReposDataSchema,
  createOnlineRepo: onlineRepoSchema,
  checkOnlineRepo: onlineRepoSchema,
  mergeOnlineRepo: onlineRepoMergeResultSchema,
  pushOnlineRepo: onlineRepoSchema,
  removeOnlineRepo: onlineRepoRemovedSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof onlineReposApi>;
