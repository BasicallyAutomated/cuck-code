/** SSH targets over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type { sshTargetsApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const sshRuleLevelSchema = z.enum(['read', 'write']);
const level = z.enum(['none', 'read', 'write']);
const levelReason = z.enum(['disabled', 'owner', 'granted', 'no_rule', 'denied']);
/** A read command: one to four plain words (server/features/ssh-targets/levels.ts › validReadPrefix). */
const readCommand = z
  .string()
  .max(120)
  .regex(/^[A-Za-z0-9_./:=,-]+( [A-Za-z0-9_./:=,-]+){0,3}$/);

export const sshHostKeyViewSchema = z
  .object({ type: z.string(), fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/), line: z.string() })
  .readonly();

export const sshLeaseViewSchema = z
  .object({
    id,
    userId: id,
    mine: z.boolean(),
    level: sshRuleLevelSchema,
    purpose: z.string(),
    sessionId: z.string().nullable(),
    startedAt: timestamp,
    expiresAt: timestamp,
  })
  .readonly();

export const sshTargetEntrySchema = z
  .object({
    id,
    name: z.string(),
    host: z.string(),
    port: z.number().int().min(1).max(65_535),
    username: z.string(),
    credentialSecret: z.string(),
    hostKey: sshHostKeyViewSchema,
    via: z.object({ machineId: id, online: z.boolean() }).readonly(),
    viaRoot: z.string(),
    readCommands: z.array(z.string()).readonly(),
    disabled: z.boolean(),
    level,
    levelReason,
    canManage: z.boolean(),
    leases: z.array(sshLeaseViewSchema).readonly(),
    createdAt: timestamp,
  })
  .readonly();

export const sshTargetsDataSchema = z
  .object({ targets: z.array(sshTargetEntrySchema).readonly(), hidden: count, generatedAt: timestamp })
  .readonly();

export const createSshTargetRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    host: z.string().min(1).max(253),
    port: z.number().int().min(1).max(65_535),
    username: z.string().min(1).max(32),
    credentialSecret: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
    hostKey: z.string().min(16).max(4200),
    viaMachineId: id,
    viaRoot: z.string().min(1).max(500),
    readCommands: z.array(readCommand).max(50).readonly(),
  })
  .readonly();

export const scanSshHostKeysRequestSchema = z
  .object({
    machineId: id,
    root: z.string().min(1).max(500),
    host: z.string().min(1).max(253),
    port: z.number().int().min(1).max(65_535),
  })
  .readonly();

export const sshHostKeysResultSchema = z.object({ keys: z.array(sshHostKeyViewSchema).readonly() }).readonly();

export const updateSshTargetRequestSchema = z.object({ disabled: z.boolean() }).readonly();

export const sshKillResultSchema = z.object({ ended: count }).readonly();

// @gen:schemas

export const sshTargetsHttp = {
  listSshTargets: sshTargetsDataSchema,
  createSshTarget: sshTargetEntrySchema,
  scanSshHostKeys: sshHostKeysResultSchema,
  updateSshTarget: sshTargetEntrySchema,
  endSshTargetLease: sshTargetEntrySchema,
  killSshTargetLeases: sshKillResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof sshTargetsApi>;
