/**
 * MCP servers over HTTP (contract: src/api/contract/mcp-servers.ts). The bounds here are the server's too: a name is
 * the registry grammar, a stdio entry names a program and no URL, an http entry a URL and no program, a declared host
 * is an egress-proxy host pattern (src/api/contract/code-egress.ts › isNetworkHost), and a read-only tool is an MCP
 * tool name.
 */
import * as z from 'zod';
import {
  MAX_MCP_READ_ONLY_TOOLS,
  MAX_MCP_SECRET_BYTES,
  MAX_MCP_SECRETS,
  MCP_CONNECTION_STATUSES,
  MCP_ENV_NAME_PATTERN,
  MCP_HEADER_NAME_PATTERN,
  MCP_RESERVED_HEADERS,
  MCP_SECRET_NAME_PATTERN,
  MAX_MCP_SERVER_ARGS,
  MAX_MCP_SERVER_HOSTS,
  MAX_MCP_SERVER_NAME,
  MCP_SERVER_LEVELS,
  MCP_SERVER_NAME_PATTERN,
  MCP_SERVER_TRANSPORTS,
  isMcpServerUrl,
  type mcpServersApi,
  type McpServerBlockedReason,
} from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import { networkHostSchema } from './code-egress.ts';
import type { HttpRoutesFor } from './types.ts';

const BLOCKED = [
  'not-allowlisted',
  'not-this-level',
  'network-off',
] as const satisfies readonly McpServerBlockedReason[];
/** An MCP tool name (packages/agent-runtime/src/tools/mcp-servers/protocol.ts › MCP_TOOL_NAME). */
export const MCP_TOOL_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
/** A program: a bare name or a path, no shell syntax (it is never run by a shell). */
export const MCP_COMMAND_PATTERN = /^[A-Za-z0-9_./@+-]{1,200}$/;

const levels = z.object({ hub: z.boolean(), org: z.boolean(), personal: z.boolean() }).readonly();
const name = z.string().max(MAX_MCP_SERVER_NAME).regex(MCP_SERVER_NAME_PATTERN);
const command = z.string().regex(MCP_COMMAND_PATTERN);
const argument = z.string().min(1).max(500);
const url = z.string().refine(isMcpServerUrl);
const toolName = z.string().regex(MCP_TOOL_NAME_PATTERN);

export const mcpServerEntrySchema = z
  .object({
    id,
    level: z.enum(MCP_SERVER_LEVELS),
    name: z.string(),
    title: z.string(),
    description: z.string(),
    transport: z.enum(MCP_SERVER_TRANSPORTS),
    command: z.string().nullable(),
    args: z.array(z.string()).readonly(),
    url: z.string().nullable(),
    hosts: z.array(z.string()).readonly(),
    readOnlyTools: z.array(z.string()).readonly(),
    updatedAt: timestamp,
    canChange: z.boolean(),
  })
  .readonly();

export const mcpAllowlistSchema = z
  .object({ orgId: id.nullable(), serverIds: z.array(id).readonly(), canChange: z.boolean() })
  .readonly();

export const mcpRegistrySchema = z
  .object({ entries: z.array(mcpServerEntrySchema).readonly(), canWrite: levels, allowlist: mcpAllowlistSchema })
  .readonly();

export const saveMcpServerRequestSchema = z
  .object({
    level: z.enum(MCP_SERVER_LEVELS),
    name,
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2_000).exactOptional(),
    transport: z.enum(MCP_SERVER_TRANSPORTS),
    command: command.nullable().exactOptional(),
    args: z.array(argument).max(MAX_MCP_SERVER_ARGS).readonly().exactOptional(),
    url: url.nullable().exactOptional(),
    hosts: z.array(networkHostSchema).max(MAX_MCP_SERVER_HOSTS).readonly().exactOptional(),
    readOnlyTools: z.array(toolName).max(MAX_MCP_READ_ONLY_TOOLS).readonly().exactOptional(),
  })
  .readonly();

export const mcpServerPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(120).exactOptional(),
    description: z.string().trim().max(2_000).exactOptional(),
    command: command.nullable().exactOptional(),
    args: z.array(argument).max(MAX_MCP_SERVER_ARGS).readonly().exactOptional(),
    url: url.nullable().exactOptional(),
    hosts: z.array(networkHostSchema).max(MAX_MCP_SERVER_HOSTS).readonly().exactOptional(),
    readOnlyTools: z.array(toolName).max(MAX_MCP_READ_ONLY_TOOLS).readonly().exactOptional(),
  })
  .readonly();

export const updateMcpAllowlistRequestSchema = z.object({ serverIds: z.array(id).max(256).readonly() }).readonly();

export const mcpServerGoneSchema = z.object({ id, deleted: z.literal(true) }).readonly();

export const projectMcpServersSchema = z
  .object({
    servers: z
      .array(
        z.object({ entry: mcpServerEntrySchema, enabled: z.boolean(), blocked: z.enum(BLOCKED).nullable() }).readonly(),
      )
      .readonly(),
    suggestions: z
      .array(
        z
          .object({
            name: z.string(),
            transport: z.enum(MCP_SERVER_TRANSPORTS),
            command: z.string().nullable(),
            args: z.array(z.string()).readonly(),
            url: z.string().nullable(),
            source: z.string(),
            registered: z.boolean(),
          })
          .readonly(),
      )
      .readonly(),
    canChange: z.boolean(),
    networkOff: z.boolean(),
  })
  .readonly();

export const setProjectMcpServerRequestSchema = z.object({ enabled: z.boolean() }).readonly();

// ── credentials and sign-in (D9, D10): names and states only, never a value ───────────────────────────────────────

const secretName = z.string().regex(MCP_SECRET_NAME_PATTERN);
const scope = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/);
const reserved = new Set<string>(MCP_RESERVED_HEADERS);

export const mcpEnvMappingSchema = z
  .object({ name: z.string().regex(MCP_ENV_NAME_PATTERN), secret: secretName })
  .readonly();

export const mcpHeaderTemplateSchema = z
  .object({
    name: z
      .string()
      .regex(MCP_HEADER_NAME_PATTERN)
      .refine((name) => !reserved.has(name.toLowerCase())),
    template: z
      .string()
      .min(1)
      .max(4_000)
      .refine((template) => !/[\r\n\0]/.test(template)),
  })
  .readonly();

export const mcpSecretViewSchema = z.object({ name: secretName, updatedAt: timestamp }).readonly();

export const mcpOAuthClientViewSchema = z
  .object({ clientId: z.string().min(1).max(500), hasSecret: z.boolean(), scopes: z.array(scope).readonly() })
  .readonly();

export const mcpOAuthConnectionSchema = z
  .object({
    serverId: id,
    status: z.enum(MCP_CONNECTION_STATUSES),
    owner: z.enum(['person', 'org']),
    scopes: z.array(scope).readonly(),
    expiresAt: timestamp.nullable(),
    connectedAt: timestamp.nullable(),
    issuer: z.string().min(1).max(2_000).nullable(),
    registration: z.enum(['dynamic', 'preregistered']).nullable(),
    error: z.string().max(2_000).nullable(),
    usedBy: z.array(z.object({ projectId: id, name: z.string().min(1) }).readonly()).readonly(),
    canChange: z.boolean(),
  })
  .readonly();

export const mcpServerCredentialsSchema = z
  .object({
    serverId: id,
    owner: z.enum(['hub', 'org', 'person']),
    secrets: z.array(mcpSecretViewSchema).max(MAX_MCP_SECRETS).readonly(),
    env: z.array(mcpEnvMappingSchema).max(MAX_MCP_SECRETS).readonly(),
    headers: z.array(mcpHeaderTemplateSchema).max(MAX_MCP_SECRETS).readonly(),
    oauthClient: mcpOAuthClientViewSchema.nullable(),
    oauth: mcpOAuthConnectionSchema.nullable(),
    missing: z.array(secretName).readonly(),
    canChange: z.boolean(),
  })
  .readonly();

export const updateMcpServerCredentialsRequestSchema = z
  .object({
    env: z.array(mcpEnvMappingSchema).max(MAX_MCP_SECRETS).readonly().exactOptional(),
    headers: z.array(mcpHeaderTemplateSchema).max(MAX_MCP_SECRETS).readonly().exactOptional(),
    oauthClient: z
      .object({
        clientId: z.string().min(1).max(500),
        clientSecret: z.string().min(1).max(MAX_MCP_SECRET_BYTES).nullable().exactOptional(),
        scopes: z.array(scope).max(64).readonly().exactOptional(),
      })
      .readonly()
      .nullable()
      .exactOptional(),
  })
  .readonly();

export const setMcpServerSecretRequestSchema = z
  .object({ name: secretName, value: z.string().min(1).max(MAX_MCP_SECRET_BYTES) })
  .readonly();

export const startMcpOAuthRequestSchema = z
  .object({
    returnTo: z
      .string()
      .max(2_000)
      .regex(/^\/(?!\/)[^\s\\]*$/)
      .exactOptional(),
  })
  .readonly();

export const mcpOAuthStartSchema = z
  .object({ authorizationUrl: z.url({ protocol: /^https?$/ }), expiresAt: timestamp })
  .readonly();

/** The callback's query (MCP_OAUTH_CALLBACK_PATH, a plain GET route): what the authorization server sends back. */
export const mcpOAuthCallbackQuerySchema = z
  .object({
    state: z.string().min(16).max(500),
    code: z.string().min(1).max(4_000).exactOptional(),
    error: z.string().min(1).max(200).exactOptional(),
    error_description: z.string().max(2_000).exactOptional(),
  })
  .readonly();

// @gen:schemas

export const mcpServersHttp = {
  getMcpRegistry: mcpRegistrySchema,
  createMcpServer: mcpServerEntrySchema,
  updateMcpServer: mcpServerEntrySchema,
  deleteMcpServer: mcpServerGoneSchema,
  updateMcpAllowlist: mcpAllowlistSchema,
  listProjectMcpServers: projectMcpServersSchema,
  setProjectMcpServer: projectMcpServersSchema,
  getMcpServerCredentials: mcpServerCredentialsSchema,
  updateMcpServerCredentials: mcpServerCredentialsSchema,
  setMcpServerSecret: mcpServerCredentialsSchema,
  deleteMcpServerSecret: mcpServerCredentialsSchema,
  startMcpOAuth: mcpOAuthStartSchema,
  getMcpConnection: mcpOAuthConnectionSchema,
  disconnectMcpServer: mcpOAuthConnectionSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof mcpServersApi>;
