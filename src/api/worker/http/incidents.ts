/** Incidents over HTTP: the zod schemas HttpBackend validates answers with, and the server's query and body. */
import * as z from 'zod';
import type { incidentsApi } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const INCIDENT_SOURCES = ['health_gate', 'outside_alert'] as const;
export const INCIDENT_STATUSES = ['open', 'rolling_back', 'rolled_back', 'resolved'] as const;
export const INCIDENT_SEVERITIES = ['info', 'warning', 'critical'] as const;
export const INCIDENT_ROLLBACK_BLOCKS = [
  'not_reversible',
  'already_rolled_back',
  'rolling_back',
  'rollback_released',
  'nothing_changed',
  'no_previous_images',
  'runner_unreachable',
] as const;
export const INCIDENT_TRAIL_ACTIONS = [
  'opened',
  'alert',
  'rollback',
  'rollback_refused',
  'resolved',
  'runner_update',
] as const;

export const codeIncidentTrailEntrySchema = z
  .object({
    at: timestamp,
    actor: z.string().min(1).max(200),
    action: z.enum(INCIDENT_TRAIL_ACTIONS),
    detail: z.string().max(4000),
  })
  .readonly();

export const codeIncidentSchema = z
  .object({
    id,
    projectId: id.nullable(),
    targetId: z.string().min(1).max(40),
    targetName: z.string().min(1).max(200),
    jobId: z.string().min(1).max(64),
    source: z.enum(INCIDENT_SOURCES),
    severity: z.enum(INCIDENT_SEVERITIES),
    title: z.string().min(1).max(300),
    detail: z.string().max(4000),
    status: z.enum(INCIDENT_STATUSES),
    version: z.string().min(1).max(64),
    previousVersion: z.string().min(1).max(64).nullable(),
    jobStatus: z.string().min(1).max(32),
    reversible: z.boolean(),
    notReversibleBecause: z.array(z.string().max(500)).max(50).readonly(),
    snapshotPath: z.string().max(1024).nullable(),
    approvalId: z.string().min(1).max(200),
    acceptedBy: z.string().min(1).max(200),
    rollbackBlocked: z.enum(INCIDENT_ROLLBACK_BLOCKS).nullable(),
    openedAt: timestamp,
    updatedAt: timestamp,
    trail: z.array(codeIncidentTrailEntrySchema).max(500).readonly(),
  })
  .readonly();

export const codeIncidentListSchema = z
  .object({ incidents: z.array(codeIncidentSchema).readonly(), runnerConfigured: z.boolean() })
  .readonly();

export const codeIncidentQuerySchema = z
  .object({
    projectId: id.exactOptional(),
    open: z.union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')]).exactOptional(),
  })
  .readonly();

export const resolveCodeIncidentRequestSchema = z.object({ note: z.string().trim().max(2000) }).readonly();

export const incidentsHttp = {
  listCodeIncidents: codeIncidentListSchema,
  rollbackCodeIncident: codeIncidentSchema,
  resolveCodeIncident: codeIncidentSchema,
} satisfies HttpRoutesFor<typeof incidentsApi>;
