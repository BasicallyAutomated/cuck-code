/**
 * Agents co-editing one file over HTTP (contract: src/api/contract/co-editing.ts): the answers HttpBackend validates
 * and the query the server checks.
 */
import * as z from 'zod';
import type { coEditingApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const status = z.enum(['passed', 'failed', 'error', 'none']);
const outcome = { status, output: z.string().max(20_000), durationMs: count };
const path = z.string().min(1).max(1000);

export const codeSharedCheckSchema = z
  .object({
    revision: count,
    covers: z.array(count).readonly(),
    typecheck: z.object(outcome).readonly(),
    tests: z.object({ ...outcome, files: z.array(path).readonly().nullable() }).readonly(),
  })
  .readonly();

const person = z
  .object({
    id,
    name: z.string().min(1).max(200),
    slot: z.number().int().min(0).max(5),
    joinedAt: timestamp,
    cursor: z.object({ anchor: count, head: count }).readonly().nullable(),
  })
  .readonly();
const participant = z.object({ agentId: id, name: z.string().min(1).max(200), joinedAt: timestamp }).readonly();
const claim = z
  .object({
    id,
    agentId: id,
    start: count,
    end: count,
    startLine: count,
    endLine: count,
    expiresAt: timestamp,
    note: z.string().max(200),
  })
  .readonly();

const sharedFileShape = {
  path,
  featureId: z.string().min(1).max(200),
  revision: count,
  writtenRevision: count,
  lastCommit: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/)
    .nullable(),
  checking: z.boolean(),
  participants: z.array(participant).max(3).readonly(),
  people: z.array(person).max(6).readonly(),
  claims: z.array(claim).readonly(),
  lastCheck: codeSharedCheckSchema.nullable(),
};

export const codeSharedFileSchema = z.object(sharedFileShape).readonly();

export const codeSharedFileListSchema = z.object({ data: z.array(codeSharedFileSchema).readonly() }).readonly();

export const codeSharedFileDetailSchema = z.object({ ...sharedFileShape, text: z.string() }).readonly();

export const codeSharedFileQuerySchema = z.object({ path }).readonly();

const editShape = { from: count, to: count, insert: z.string().max(1_000_000) };
const edit = z.object(editShape).readonly();

export const codeSharedSyncRequestSchema = z
  .object({
    path,
    since: count.nullable(),
    cursor: z.object({ revision: count, anchor: count, head: count }).readonly().nullable(),
  })
  .readonly();

export const codeSharedSyncSchema = z
  .object({
    revision: count,
    writtenRevision: count,
    text: z.string().nullable(),
    ops: z.array(z.object({ ...editShape, revision: count, author: z.string().min(1).max(200) }).readonly()).readonly(),
    you: z.string().min(1).max(200),
    people: z.array(person).max(6).readonly(),
    agents: z.array(participant).max(3).readonly(),
    claims: z.array(claim).readonly(),
    checking: z.boolean(),
    lastCheck: codeSharedCheckSchema.nullable(),
  })
  .readonly();

/** At most this many separate edits in one call (a person's typing between two round trips is a handful). */
export const MAX_SHARED_EDITS = 200;

export const codeSharedEditRequestSchema = z
  .object({ path, revision: count, edits: z.array(edit).min(1).max(MAX_SHARED_EDITS).readonly() })
  .readonly();

export const codeSharedEditResultSchema = z.object({ revision: count, applied: count }).readonly();

export const codeSharedPathRequestSchema = z.object({ path }).readonly();

export const codeSharedWrittenSchema = z.object({ revision: count }).readonly();

export const coEditingHttp = {
  listCodeSharedFiles: codeSharedFileListSchema,
  getCodeSharedFile: codeSharedFileDetailSchema,
  syncCodeSharedFile: codeSharedSyncSchema,
  editCodeSharedFile: codeSharedEditResultSchema,
  leaveCodeSharedFile: codeSharedPathRequestSchema,
  writeCodeSharedFile: codeSharedWrittenSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof coEditingApi>;
