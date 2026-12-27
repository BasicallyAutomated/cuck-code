/** A project's areas over HTTP (contract: src/api/contract/areas.ts): answers and request bodies. */
import * as z from 'zod';
import {
  PROJECT_AREA_KINDS,
  PROJECT_AREA_SOURCES,
  PROJECT_AREA_STATUSES,
  type areasApi,
} from '../../contract/index.ts';
import { areaPath, id, timestamp } from '../schemas.ts';
import { codeProjectSchema } from './code.ts';
import type { HttpRoutesFor } from './types.ts';

export const projectAreaSchema = z
  .object({
    id,
    projectId: id,
    path: areaPath,
    name: z.string().min(1).max(200),
    kind: z.enum(PROJECT_AREA_KINDS),
    status: z.enum(PROJECT_AREA_STATUSES),
    source: z.enum(PROJECT_AREA_SOURCES),
    promotedProjectId: id.nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const projectAreaListSchema = z
  .object({ projectId: id, areas: z.array(projectAreaSchema).readonly(), canManage: z.boolean() })
  .readonly();

const areaName = z.string().trim().min(1).max(200);

export const addProjectAreaRequestSchema = z
  .object({ path: areaPath, name: areaName.exactOptional(), kind: z.enum(PROJECT_AREA_KINDS).exactOptional() })
  .strict();

export const updateProjectAreaRequestSchema = z
  .object({ status: z.enum(PROJECT_AREA_STATUSES).exactOptional(), name: areaName.exactOptional() })
  .strict();

export const promoteProjectAreaRequestSchema = z.object({ name: areaName.exactOptional() }).strict();

export const promoteProjectAreaResultSchema = z
  .object({ area: projectAreaSchema, project: codeProjectSchema, movedMemories: z.number().int().min(0) })
  .readonly();

export const demoteProjectAreaResultSchema = z
  .object({ area: projectAreaSchema, movedMemories: z.number().int().min(0) })
  .readonly();

export const areasHttp = {
  listCodeProjectAreas: projectAreaListSchema,
  detectCodeProjectAreas: projectAreaListSchema,
  addCodeProjectArea: projectAreaSchema,
  updateCodeProjectArea: projectAreaSchema,
  promoteCodeProjectArea: promoteProjectAreaResultSchema,
  demoteCodeProjectArea: demoteProjectAreaResultSchema,
} satisfies HttpRoutesFor<typeof areasApi>;
