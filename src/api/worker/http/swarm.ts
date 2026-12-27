/**
 * The LAN swarm over HTTP (contract: src/api/contract/swarm.ts): the zod schemas the app validates answers with, and
 * the request schemas the server (server/features/swarm) reads bodies with.
 */
import * as z from 'zod';
import type { swarmApi } from '../../contract/swarm.ts';
import { id, timestamp } from '../schemas.ts';
import { controlWarningSchema, machineAccessLevelSchema, machineEntrySchema, workerGatewaySchema } from './machines.ts';
import type { HttpRoutesFor } from './types.ts';

/** `XXXX-XXXX-TTTT`, typed with or without its dashes and spaces. */
export const MAX_SWARM_CODE = 32;

export const swarmInstanceSchema = z
  .object({
    instanceId: id,
    name: z.string(),
    url: z.string().nullable(),
    fingerprint: z.string().nullable(),
    accepting: z.boolean(),
    lastSeenAt: timestamp.nullable(),
    linked: z.boolean(),
    machineId: z.string().nullable(),
    online: z.boolean(),
    problem: z.enum(['unreachable', 'refused', 'not-accepting', 'revoked']).nullable(),
  })
  .readonly();

export const swarmPeerSchema = z
  .object({
    peerId: id,
    instanceId: z.string(),
    name: z.string(),
    ceiling: machineAccessLevelSchema,
    pairedAt: timestamp,
    lastSeenAt: timestamp.nullable(),
    online: z.boolean(),
  })
  .readonly();

export const swarmRemoteChangeSchema = z
  .object({
    id: z.string(),
    from: z.string(),
    instanceId: z.string(),
    kind: z.enum(['ceiling', 'accept-workers']),
    machine: z.string().nullable(),
    value: z.string(),
    outcome: z.enum(['applied', 'refused']),
    reason: z.string().nullable(),
    at: timestamp,
  })
  .readonly();

export const swarmStatusSchema = z
  .object({
    self: z.object({ instanceId: id, name: z.string() }).readonly(),
    interface: z.object({ name: z.string(), address: z.string(), network: z.string() }).readonly().nullable(),
    problem: z.enum(['no-network', 'not-local']).nullable(),
    instances: z.array(swarmInstanceSchema).readonly(),
    peers: z.array(swarmPeerSchema).readonly(),
    remoteChanges: z.object({ allowed: z.boolean(), recent: z.array(swarmRemoteChangeSchema).readonly() }).readonly(),
    warnings: z.array(controlWarningSchema).readonly(),
  })
  .readonly();

export const swarmPairingCodeSchema = z
  .object({
    code: z.string(),
    expiresAt: timestamp,
    warnings: z.array(controlWarningSchema).readonly().exactOptional(),
  })
  .readonly();

export const joinSwarmInstanceRequestSchema = z
  .object({
    instanceId: id,
    code: z
      .string()
      .trim()
      .min(12)
      .max(MAX_SWARM_CODE)
      .regex(/^[A-Za-z0-9 -]+$/),
  })
  .strict()
  .readonly();

export const updateSwarmPeerRequestSchema = z.object({ ceiling: machineAccessLevelSchema }).strict().readonly();

export const updateSwarmSettingsRequestSchema = z.object({ allowRemoteChanges: z.boolean() }).strict().readonly();

export const swarmRemoteChangeRequestSchema = z
  .discriminatedUnion('kind', [
    z
      .object({ kind: z.literal('ceiling'), machineId: z.string().min(1).max(80), ceiling: machineAccessLevelSchema })
      .strict(),
    z.object({ kind: z.literal('accept-workers'), acceptWorkers: z.boolean() }).strict(),
  ])
  .readonly();

export const swarmRemoteStatusSchema = z
  .object({
    instanceId: id,
    name: z.string(),
    lan: z
      .object({ enabled: z.boolean(), running: z.boolean(), passwordSet: z.boolean(), url: z.string().nullable() })
      .readonly()
      .nullable(),
    gateway: workerGatewaySchema,
    machines: z.array(machineEntrySchema).readonly(),
  })
  .readonly();

export const swarmConnectedSchema = z
  .object({ instanceId: z.string(), name: z.string(), lendsEngines: z.boolean() })
  .readonly();

export const swarmRoomPostSchema = z
  .object({
    id: z.string(),
    instanceId: z.string(),
    instanceName: z.string(),
    kind: z.string(),
    from: z.string(),
    author: z.enum(['person', 'agent', 'system']),
    text: z.string(),
    resource: z.object({ kind: z.string(), name: z.string() }).readonly().nullable(),
    at: timestamp,
  })
  .readonly();

export const swarmRoomViewSchema = z
  .object({
    connected: z.array(swarmConnectedSchema).readonly(),
    posts: z.array(swarmRoomPostSchema).readonly(),
  })
  .readonly();

export const swarmWorkItemSchema = z
  .object({
    id: z.string(),
    instanceId: z.string(),
    title: z.string(),
    detail: z.string(),
    postedBy: z.string(),
    postedFrom: z.string(),
    state: z.enum(['queued', 'claimed', 'done']),
    holder: z.string().nullable(),
    holderName: z.string().nullable(),
    leaseExpiresAt: timestamp.nullable(),
    claims: z.number().int(),
    result: z.string().nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const swarmWorkViewSchema = z
  .object({
    self: z.object({ instanceId: id, name: z.string() }).readonly(),
    connected: z.array(swarmConnectedSchema).readonly(),
    items: z.array(swarmWorkItemSchema).readonly(),
  })
  .readonly();

export const postSwarmWorkRequestSchema = z
  .object({ title: z.string().trim().min(1).max(200), detail: z.string().max(4000).exactOptional() })
  .strict()
  .readonly();

export const swarmWorkActionRequestSchema = z
  .object({ instanceId: z.string().min(8).max(80) })
  .strict()
  .readonly();

export const completeSwarmWorkRequestSchema = z
  .object({ instanceId: z.string().min(8).max(80), result: z.string().max(4000) })
  .strict()
  .readonly();

export const swarmHttp = {
  getSwarm: swarmStatusSchema,
  createSwarmPairingCode: swarmPairingCodeSchema,
  joinSwarmInstance: swarmStatusSchema,
  removeSwarmLink: swarmStatusSchema,
  updateSwarmPeer: swarmStatusSchema,
  removeSwarmPeer: swarmStatusSchema,
  getSwarmRemote: swarmRemoteStatusSchema,
  changeSwarmRemote: swarmRemoteStatusSchema,
  updateSwarmSettings: swarmStatusSchema,
  getSwarmRoom: swarmRoomViewSchema,
  listSwarmWork: swarmWorkViewSchema,
  postSwarmWork: swarmWorkItemSchema,
  claimSwarmWork: swarmWorkItemSchema,
  completeSwarmWork: swarmWorkItemSchema,
  releaseSwarmWork: swarmWorkItemSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof swarmApi>;
