/**
 * Credentials over HTTP: the zod schemas the answers are validated with, and the request bodies the server parses
 * (server/features/credentials/module.ts). No schema here has a place for a stored value in an ANSWER.
 */
import * as z from 'zod';
import {
  CREDENTIAL_HOST_PATTERN,
  CREDENTIAL_NAME_PATTERN,
  CREDENTIAL_TOOLS,
  CREDENTIAL_TYPES,
  MAX_CREDENTIAL_VALUE_LENGTH,
  type credentialsApi,
} from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const credentialTypeSchema = z.enum(CREDENTIAL_TYPES);
export const credentialToolSchema = z.enum(CREDENTIAL_TOOLS);

export const credentialRulesSchema = z
  .object({
    projectIds: z.array(id).max(200).readonly().nullable(),
    tools: z.array(credentialToolSchema).max(3).readonly(),
    hosts: z.array(z.string().regex(CREDENTIAL_HOST_PATTERN).max(260)).max(50).readonly(),
    trusted: z.boolean(),
    fillAnywhere: z.boolean().default(false),
  })
  .readonly();

export const credentialFieldViewSchema = z
  .object({ key: z.string(), secret: z.boolean(), present: z.boolean(), shown: z.string().nullable() })
  .readonly();

export const credentialSchema = z
  .object({
    id,
    name: z.string(),
    type: credentialTypeSchema,
    description: z.string(),
    source: z.enum(['app', 'hub']),
    hubCredentialId: z.string().nullable(),
    fields: z.array(credentialFieldViewSchema).readonly(),
    fingerprint: z.string().nullable(),
    rules: credentialRulesSchema,
    env: z.array(z.string()).readonly(),
    placeholders: z.array(z.string()).readonly(),
    createdAt: timestamp,
    updatedAt: timestamp,
    lastUsedAt: timestamp.nullable(),
  })
  .readonly();

export const hubCredentialOfferSchema = z
  .object({
    hubCredentialId: z.string(),
    linkId: z.string().exactOptional(),
    name: z.string(),
    type: credentialTypeSchema,
    description: z.string(),
    mask: z.string().nullable(),
    linkedAs: id.nullable(),
  })
  .readonly();

export const credentialListSchema = z
  .object({
    items: z.array(credentialSchema).readonly(),
    hub: z
      .object({
        state: z.enum(['ok', 'not-linked', 'not-offered', 'not-yours', 'error']),
        items: z.array(hubCredentialOfferSchema).readonly(),
      })
      .readonly(),
  })
  .readonly();

export const credentialUseEntrySchema = z
  .object({
    id,
    at: timestamp,
    tool: credentialToolSchema,
    host: z.string().nullable(),
    sessionId: id.nullable(),
    projectId: id.nullable(),
    outcome: z.enum(['used', 'refused', 'declined', 'failed']),
    detail: z.string(),
  })
  .readonly();

export const credentialUseListSchema = z.object({ items: z.array(credentialUseEntrySchema).readonly() }).readonly();

const fieldValues = z.record(z.string().min(1).max(128), z.string().max(MAX_CREDENTIAL_VALUE_LENGTH));

export const createCredentialRequestSchema = z
  .object({
    name: z.string().regex(CREDENTIAL_NAME_PATTERN),
    type: credentialTypeSchema,
    description: z.string().max(300).optional(),
    fields: fieldValues,
    rules: credentialRulesSchema,
  })
  .readonly();

export const updateCredentialRequestSchema = z
  .object({ description: z.string().max(300).optional(), rules: credentialRulesSchema.optional() })
  .readonly();

export const replaceCredentialValueRequestSchema = z.object({ fields: fieldValues }).readonly();

export const linkHubCredentialRequestSchema = z
  .object({
    hubCredentialId: z.string().min(1).max(200),
    linkId: z.string().min(1).max(64).exactOptional(),
    name: z.string().regex(CREDENTIAL_NAME_PATTERN).optional(),
    rules: credentialRulesSchema,
  })
  .readonly();

export const credentialsHttp = {
  listCredentials: credentialListSchema,
  createCredential: credentialSchema,
  updateCredential: credentialSchema,
  replaceCredentialValue: credentialSchema,
  deleteCredential: z.null(),
  listCredentialUses: credentialUseListSchema,
  linkHubCredential: credentialSchema,
} satisfies HttpRoutesFor<typeof credentialsApi>;
