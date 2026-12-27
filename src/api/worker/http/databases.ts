/**
 * Databases and deployments over HTTP (../../contract/databases.ts): the zod schemas HttpBackend validates answers with,
 * and the engine its requests with (server/features/databases). No answer has a place for a credential's value.
 */
import * as z from 'zod';
import type { databasesApi } from '../../contract/index.ts';
import { id, nullSchema, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const databaseEngineSchema = z.enum(['sqlite', 'postgres']);
const notes = z.string().max(8000);
const name = z.string().trim().min(1).max(80);
/** The credential store's name pattern (src/api/contract/credentials.ts › CREDENTIAL_NAME_PATTERN). */
const credentialName = z.string().regex(/^(?!CC_)[A-Z][A-Z0-9_]{1,63}$/);
const filePath = z.string().min(2).max(1024);
const targetId = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);
const url = z
  .string()
  .regex(/^https?:\/\/\S+$/)
  .max(1024);

export const linkedDatabaseSchema = z
  .object({
    id,
    name: z.string(),
    engine: databaseEngineSchema,
    filePath: z.string().nullable(),
    machineId: z.string().nullable(),
    machineFolder: z.string().nullable(),
    credentialName: z.string().nullable(),
    notes: z.string(),
    projectIds: z.array(id).readonly(),
    canManage: z.boolean(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly();

export const linkedDatabaseListSchema = z.object({ databases: z.array(linkedDatabaseSchema).readonly() }).readonly();

export const createLinkedDatabaseRequestSchema = z
  .object({
    name,
    engine: databaseEngineSchema,
    filePath: filePath.exactOptional(),
    machineId: z.string().min(3).max(60).exactOptional(),
    machineFolder: filePath.exactOptional(),
    credentialName: credentialName.exactOptional(),
    notes: notes.exactOptional(),
  })
  .strict()
  .readonly();

export const updateLinkedDatabaseRequestSchema = z
  .object({
    name: name.exactOptional(),
    filePath: filePath.exactOptional(),
    machineId: z.string().min(3).max(60).exactOptional(),
    machineFolder: filePath.exactOptional(),
    credentialName: credentialName.exactOptional(),
    notes: notes.exactOptional(),
  })
  .strict()
  .readonly();

export const linkedDeploymentSchema = z
  .object({
    id,
    targetId: z.string(),
    name: z.string(),
    url: z.string().nullable(),
    notes: z.string(),
    projectIds: z.array(id).readonly(),
    onDesk: z.boolean(),
    canManage: z.boolean(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly();

export const deployTargetChoiceSchema = z.object({ id: z.string(), name: z.string(), linked: z.boolean() }).readonly();

export const linkedDeploymentListSchema = z
  .object({
    deployments: z.array(linkedDeploymentSchema).readonly(),
    targets: z.array(deployTargetChoiceSchema).readonly(),
  })
  .readonly();

export const createLinkedDeploymentRequestSchema = z
  .object({ targetId, url: url.nullable().exactOptional(), notes: notes.exactOptional() })
  .strict()
  .readonly();

export const updateLinkedDeploymentRequestSchema = z
  .object({ url: url.nullable().exactOptional(), notes: notes.exactOptional() })
  .strict()
  .readonly();

export const projectResourcesSchema = z
  .object({
    databases: z.array(linkedDatabaseSchema).readonly(),
    deployments: z.array(linkedDeploymentSchema).readonly(),
  })
  .readonly();

export const databaseCellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const databaseColumnSchema = z
  .object({ name: z.string(), type: z.string(), nullable: z.boolean(), primaryKey: z.boolean() })
  .readonly();

export const databaseTableSchema = z
  .object({
    schema: z.string().nullable(),
    name: z.string(),
    kind: z.enum(['table', 'view']),
    columns: z.array(databaseColumnSchema).readonly(),
  })
  .readonly();

export const databaseTableListSchema = z.object({ tables: z.array(databaseTableSchema).readonly() }).readonly();

export const databaseRowsSchema = z
  .object({
    columns: z.array(z.string()).readonly(),
    rows: z.array(z.array(databaseCellSchema).readonly()).readonly(),
    offset: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    hasMore: z.boolean(),
    ms: z.number().nonnegative(),
  })
  .readonly();

const identifier = z.string().min(1).max(128);
const pageLimit = z.coerce.number().int().min(1).max(500);

export const databaseRowsQuerySchema = z
  .object({
    table: identifier,
    schema: identifier.exactOptional(),
    offset: z.coerce.number().int().min(0).max(10_000_000).exactOptional(),
    limit: pageLimit.exactOptional(),
  })
  .readonly();

export const runDatabaseQueryRequestSchema = z
  .object({ sql: z.string().min(1).max(20_000), limit: z.number().int().min(1).max(500).exactOptional() })
  .strict()
  .readonly();

const cells = z.record(identifier, databaseCellSchema);

export const proposeDatabaseChangeRequestSchema = z
  .object({
    table: identifier,
    schema: identifier.exactOptional(),
    operation: z.enum(['insert', 'update', 'delete']),
    key: cells.exactOptional(),
    values: cells.exactOptional(),
    reason: z.string().max(500).exactOptional(),
  })
  .strict()
  .readonly();

export const databaseChangePreviewSchema = z
  .object({
    database: z.string(),
    engine: databaseEngineSchema,
    table: z.string(),
    operation: z.enum(['insert', 'update', 'delete']),
    statement: z.string(),
    before: databaseRowsSchema.nullable(),
    values: z.record(z.string(), databaseCellSchema).nullable(),
  })
  .readonly();

export const databaseChangeProposalSchema = z
  .object({ approvalId: id, preview: databaseChangePreviewSchema })
  .readonly();

export const controlDeploymentRequestSchema = z
  .object({ action: z.enum(['restart', 'stop']), reason: z.string().max(500).exactOptional() })
  .strict()
  .readonly();

export const deploymentControlProposalSchema = z
  .object({ approvalId: id, action: z.enum(['restart', 'stop']), targetId: z.string() })
  .readonly();

// @gen:schemas

export const databasesHttp = {
  listLinkedDatabases: linkedDatabaseListSchema,
  createLinkedDatabase: linkedDatabaseSchema,
  updateLinkedDatabase: linkedDatabaseSchema,
  deleteLinkedDatabase: nullSchema,
  linkDatabaseToProject: linkedDatabaseSchema,
  unlinkDatabaseFromProject: linkedDatabaseSchema,
  listDatabaseTables: databaseTableListSchema,
  listDatabaseRows: databaseRowsSchema,
  runDatabaseQuery: databaseRowsSchema,
  proposeDatabaseChange: databaseChangeProposalSchema,
  listLinkedDeployments: linkedDeploymentListSchema,
  createLinkedDeployment: linkedDeploymentSchema,
  updateLinkedDeployment: linkedDeploymentSchema,
  deleteLinkedDeployment: nullSchema,
  linkDeploymentToProject: linkedDeploymentSchema,
  unlinkDeploymentFromProject: linkedDeploymentSchema,
  controlDeployment: deploymentControlProposalSchema,
  listProjectResources: projectResourcesSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof databasesApi>;
