/**
 * The MCP connections API over HTTP: the zod schemas (the server validates bodies with them, the client answers).
 * Note what is NOT here: no answer but `createMcpConnection`'s carries a token, and that one only once.
 */
import * as z from 'zod';
import { MCP_WRITE_SCOPES, type McpClient, type mcpApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const MCP_CLIENTS = ['claude-code', 'claude-ai', 'other'] as const satisfies readonly McpClient[];

const scopes = z.array(z.enum(MCP_WRITE_SCOPES)).readonly();
/** Organisations and projects a connection reaches: bounded, so a stuffed list is refused before any query. */
const orgIds = z.array(id).min(1).max(20).readonly();
const projectIds = z.array(id).max(50).readonly();

export const mcpConnectionSchema = z
  .object({
    id,
    label: z.string(),
    client: z.enum(MCP_CLIENTS),
    writeScopes: scopes,
    orgIds: z.array(id).readonly(),
    projectIds: z.array(id).readonly(),
    createdAt: timestamp,
    lastUsedAt: timestamp.nullable(),
  })
  .readonly();

export const mcpConnectionListSchema = z
  .object({
    connections: z.array(mcpConnectionSchema).readonly(),
    endpointUrl: z.string(),
    writesForbidden: z.boolean(),
  })
  .readonly();

export const createMcpConnectionRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    client: z.enum(MCP_CLIENTS),
    orgIds,
    projectIds: projectIds.exactOptional(),
  })
  .readonly();

export const mcpConnectionCreatedSchema = z
  .object({ connection: mcpConnectionSchema, token: z.string().min(20) })
  .readonly();

export const mcpConnectionPatchSchema = z
  .object({
    label: z.string().trim().min(1).max(80).exactOptional(),
    writeScopes: scopes.exactOptional(),
    orgIds: orgIds.exactOptional(),
    projectIds: projectIds.exactOptional(),
  })
  .readonly();

export const mcpConnectionGoneSchema = z.object({ id, revoked: z.literal(true) }).readonly();

export const mcpPolicySchema = z.object({ forbidWrites: z.boolean(), updatedAt: timestamp.nullable() }).readonly();

export const setMcpPolicyRequestSchema = z.object({ forbidWrites: z.boolean() }).readonly();

// @gen:schemas

export const mcpHttp = {
  listMcpConnections: mcpConnectionListSchema,
  createMcpConnection: mcpConnectionCreatedSchema,
  updateMcpConnection: mcpConnectionSchema,
  revokeMcpConnection: mcpConnectionGoneSchema,
  getMcpPolicy: mcpPolicySchema,
  setMcpPolicy: mcpPolicySchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof mcpApi>;
