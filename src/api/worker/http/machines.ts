/** Paired machines over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import {
  AUTOHUB_DEVICE_ID_PATTERN,
  MACHINE_DEVICE_KINDS,
  MACHINE_PAIRED_VIA,
  MACHINE_ROUTES,
  MACHINE_WORKER_ROUTES,
  type machinesApi,
} from '../../contract/index.ts';
import { DEFAULT_DENY_PATTERNS } from '../../../../packages/tool-host/src/policy/commands.ts';
import { count, id, timestamp } from '../schemas.ts';
import { codeTerminalSchema } from './code.ts';
import type { HttpRoutesFor } from './types.ts';
import {
  deviceWorktreesSchema,
  projectWorktreesSchema,
  pushWorkingTreeResultSchema,
  syncWorkingTreeResultSchema,
  wipeWorkingTreesAnswerSchema,
  workingTreeSchema,
  worktreeInputsSchema,
  deviceInputSourcesSchema,
} from './worktrees.ts';

export const machineRuleLevelSchema = z.enum(['sandbox', 'direct', 'full']);
export const machineAccessLevelSchema = z.enum(['none', 'sandbox', 'direct', 'full']);
const levelReason = z.enum([
  'off',
  'revoked',
  'owner',
  'granted',
  'no_rule',
  'denied',
  'hub_host',
  'kiosk',
  'hub_limit',
  'unassigned',
  'assigned',
  'stockyard',
]);
/** Why the caller holds the level they hold (contract `MachineLevelReason`). */
export const machineLevelReasonSchema = levelReason;

export const machineLeaseViewSchema = z
  .object({
    id,
    userId: id,
    mine: z.boolean(),
    level: machineRuleLevelSchema,
    purpose: z.string(),
    root: z.string(),
    startedAt: timestamp,
  })
  .readonly();

export const machineHubViewSchema = z
  .object({
    agentId: z.string(),
    merged: z.boolean(),
    maxLevel: machineAccessLevelSchema,
    routes: z.array(z.enum(['ssh', 'lan-tool-host', 'relay'])).readonly(),
    notes: z
      .array(
        z
          .object({ id: z.string(), body: z.string(), authorName: z.string(), ai: z.boolean(), updatedAt: timestamp })
          .readonly(),
      )
      .readonly(),
    businessId: z.string().exactOptional(),
    linkId: z.string().exactOptional(),
    hubName: z.string().nullable().exactOptional(),
    businessName: z.string().nullable().exactOptional(),
    relaySlots: z.number().int().min(1).max(64).exactOptional(),
  })
  .readonly();

const sshHostKeyView = z.object({ type: z.string(), fingerprint: z.string(), line: z.string() }).readonly();
export const sshMachineProblemSchema = z.enum([
  'host_key_changed',
  'auth_failed',
  'credential_refused',
  'unreachable',
  'timeout',
  'no_sftp',
  'not_posix',
  'no_folder',
]);

export const machineSshViewSchema = z
  .object({
    host: z.string(),
    port: z.number().int(),
    username: z.string(),
    auth: z.enum(['generated', 'key', 'secret']),
    hostKey: sshHostKeyView,
    publicKey: z.string().nullable(),
    secret: z.object({ projectId: id, name: z.string() }).readonly().nullable(),
    folder: z.string(),
    state: z.enum(['reachable', 'unreachable', 'host_key_changed']),
    problem: sshMachineProblemSchema.nullable(),
    presentedFingerprint: z.string().nullable(),
    lastProbeAt: timestamp.nullable(),
    replacedKey: z.object({ line: z.string(), fingerprint: z.string() }).readonly().nullable(),
  })
  .readonly();

/** An AutoHUB agent's id (contract `AUTOHUB_DEVICE_ID_PATTERN`). */
export const autohubDeviceIdSchema = z.string().regex(AUTOHUB_DEVICE_ID_PATTERN);

/** How a machine is connected now (contract `MachineConnection`). */
export const machineConnectionSchema = z
  .object({ route: z.enum(MACHINE_ROUTES), since: timestamp.exactOptional() })
  .readonly();

export const machineDeviceKindSchema = z.enum(MACHINE_DEVICE_KINDS);

export const machineHardwareSchema = z
  .object({
    cpu: z.string().nullable(),
    cores: z.number().int().positive().nullable(),
    threads: z.number().int().positive().nullable(),
    memoryGiB: z.number().nonnegative().nullable(),
    gpus: z.array(z.string()).readonly(),
    storage: z.array(z.string()).readonly(),
    os: z.string().nullable(),
    measuredAt: timestamp.nullable(),
  })
  .readonly();

export const machineDeviceSchema = z
  .object({
    id,
    name: z.string(),
    kind: machineDeviceKindSchema,
    runsOn: id.nullable(),
    guestId: z.string().nullable(),
    role: z.string().nullable(),
    hardware: machineHardwareSchema.nullable(),
    routes: z.array(id).readonly(),
  })
  .readonly();

const deviceName = z.string().trim().min(1).max(80);
const guestIdText = z.string().trim().min(1).max(40);
const roleText = z.string().trim().min(1).max(200);
const hardwareText = z.string().trim().min(1).max(200);

export const createMachineDeviceRequestSchema = z
  .object({
    name: deviceName,
    kind: machineDeviceKindSchema.exactOptional(),
    runsOn: id.nullable().exactOptional(),
    guestId: guestIdText.nullable().exactOptional(),
    role: roleText.nullable().exactOptional(),
  })
  .strict()
  .readonly();

export const machineHardwareInputSchema = z
  .object({
    cpu: hardwareText.nullable().exactOptional(),
    cores: z.number().int().min(1).max(4096).nullable().exactOptional(),
    threads: z.number().int().min(1).max(8192).nullable().exactOptional(),
    memoryGiB: z.number().min(0).max(1_000_000).nullable().exactOptional(),
    gpus: z.array(hardwareText).max(16).readonly().exactOptional(),
    storage: z.array(hardwareText).max(64).readonly().exactOptional(),
    os: hardwareText.nullable().exactOptional(),
  })
  .strict()
  .readonly();

export const updateMachineDeviceRequestSchema = z
  .object({
    name: deviceName.exactOptional(),
    kind: machineDeviceKindSchema.exactOptional(),
    runsOn: id.nullable().exactOptional(),
    guestId: guestIdText.nullable().exactOptional(),
    role: roleText.nullable().exactOptional(),
    hardware: machineHardwareInputSchema.nullable().exactOptional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Name at least one field to change.' } as const)
  .readonly();

export const deleteMachineDeviceResultSchema = z.object({ id }).readonly();

export const addMachineDeviceRouteRequestSchema = z.object({ machineId: id }).strict().readonly();

export const measureMachineDeviceRequestSchema = z.object({ machineId: id.exactOptional() }).strict().readonly();

const denyPattern = z.string().trim().min(1).max(200);

export const machineCommandRulesSchema = z
  .object({
    lifted: z
      .array(
        z.string().refine((pattern) => DEFAULT_DENY_PATTERNS.includes(pattern), {
          message: 'Not one of the built-in deny patterns.',
        }),
      )
      .max(DEFAULT_DENY_PATTERNS.length)
      .readonly(),
    deny: z.array(denyPattern).max(100).readonly(),
  })
  .strict()
  .readonly();

export const machineCommandRulesViewSchema = z
  .object({
    builtIn: z.array(z.string()).readonly(),
    lifted: z.array(z.string()).readonly(),
    deny: z.array(z.string()).readonly(),
  })
  .readonly();

export const machineEntrySchema = z
  .object({
    id,
    name: z.string(),
    os: z.string(),
    arch: z.string(),
    toolHostVersion: z.string(),
    isHubHost: z.boolean(),
    mine: z.boolean(),
    online: z.boolean(),
    workerEnabled: z.boolean(),
    gpu: z.boolean(),
    sandboxes: z.boolean(),
    level: machineAccessLevelSchema,
    levelReason,
    canManage: z.boolean(),
    leases: z.array(machineLeaseViewSchema).readonly(),
    lastSeenAt: timestamp,
    ceiling: machineAccessLevelSchema.exactOptional(),
    hub: machineHubViewSchema.exactOptional(),
    ssh: machineSshViewSchema.exactOptional(),
    commandRules: machineCommandRulesViewSchema.exactOptional(),
    pairedVia: z.enum(MACHINE_PAIRED_VIA).exactOptional(),
    autohubDeviceId: autohubDeviceIdSchema.exactOptional(),
    connection: machineConnectionSchema.nullable().exactOptional(),
    lastRoute: z.enum(MACHINE_WORKER_ROUTES).exactOptional(),
    deviceId: id.exactOptional(),
  })
  .readonly();

export const machinesDataSchema = z
  .object({
    machines: z.array(machineEntrySchema).readonly(),
    hidden: count,
    generatedAt: timestamp,
    devices: z.array(machineDeviceSchema).readonly().exactOptional(),
  })
  .readonly();

/** A code is 8 characters of the pairing alphabet (Crockford base32: packages/tool-host/src/wire/worker-auth.ts). */
export const machinePairingCodeSchema = z
  .object({
    code: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{8}$/),
    expiresAt: timestamp,
    warnings: z
      .array(z.enum(['no-password']))
      .readonly()
      .exactOptional(),
  })
  .readonly();

export const updateMachineRequestSchema = z
  .object({
    workerEnabled: z.boolean().exactOptional(),
    ceiling: machineAccessLevelSchema.exactOptional(),
    relaySlots: z.number().int().min(1).max(64).exactOptional(),
    commandRules: machineCommandRulesSchema.exactOptional(),
  })
  .refine(
    (body) =>
      body.workerEnabled !== undefined ||
      body.ceiling !== undefined ||
      body.relaySlots !== undefined ||
      body.commandRules !== undefined,
    { message: 'Name the opt-in, the ceiling, the relay slots or the command rules.' } as const,
  )
  .readonly();

export const machineKillResultSchema = z.object({ ended: count }).readonly();

export const controlWarningSchema = z.enum(['no-password']);

export const workerGatewaySchema = z
  .object({
    acceptWorkers: z.boolean(),
    running: z.boolean(),
    url: z.string().nullable(),
    fingerprint: z.string().nullable(),
    problem: z.enum(['no-network', 'bind-failed', 'engine-unavailable', 'not-local']).nullable(),
    warnings: z.array(controlWarningSchema).readonly(),
  })
  .readonly();

export const updateWorkerGatewayRequestSchema = z.object({ acceptWorkers: z.boolean() }).strict().readonly();

export const runMachineCommandRequestSchema = z
  .object({
    command: z.string().min(1).max(8000),
    job: z.enum(['tool', 'shell']),
    level: z.enum(['sandbox', 'direct', 'full']).exactOptional(),
    root: z.string().min(1).max(1000).exactOptional(),
    timeoutMs: z.number().int().min(1).max(600_000).exactOptional(),
  })
  .strict()
  .readonly();

export const runMachineCommandResultSchema = z
  .object({
    road: z.enum(['worker', 'relay', 'lan-tool-host', 'ssh']),
    leaseId: id,
    ran: z.boolean(),
    exitCode: z.number().int().nullable(),
    output: z.string(),
    truncated: z.boolean(),
    ms: z.number().nonnegative(),
    error: z.string().nullable(),
  })
  .readonly();

export const openMachineTerminalRequestSchema = z
  .object({ cols: z.number().int().min(1).max(1000), rows: z.number().int().min(1).max(500) })
  .strict()
  .readonly();

/** A host as ssh may be given it (no leading `-`, no spaces), and a user name (packages/tool-host/src/ssh). */
const sshHost = z.string().min(1).max(253);
const sshFolder = z.string().min(1).max(1000).startsWith('/');
const passphrase = z.string().max(1024).exactOptional();

export const sshMachineCredentialSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('generated'), keyId: z.uuid() })
    .strict()
    .readonly(),
  z
    .object({ kind: z.literal('key'), privateKey: z.string().min(1).max(16_384), passphrase })
    .strict()
    .readonly(),
  z
    .object({ kind: z.literal('secret'), projectId: id, name: z.string().min(1).max(128), passphrase })
    .strict()
    .readonly(),
]);

export const sshMachineKeySchema = z.object({ keyId: z.uuid(), publicKey: z.string() }).readonly();

export const scanSshMachineKeysRequestSchema = z
  .object({ host: sshHost, port: z.number().int().min(1).max(65_535) })
  .strict()
  .readonly();

export const scanSshMachineKeysResultSchema = z.object({ keys: z.array(sshHostKeyView).readonly() }).readonly();

const draftShape = {
  host: sshHost,
  port: z.number().int().min(1).max(65_535),
  username: z.string().min(1).max(32),
  credential: sshMachineCredentialSchema,
  hostKey: z.string().min(1).max(8192),
  folder: sshFolder,
};

export const sshMachineDraftSchema = z.object(draftShape).strict().readonly();

export const sshMachineTestResultSchema = z
  .object({
    ok: z.boolean(),
    problem: sshMachineProblemSchema.nullable(),
    presentedFingerprint: z.string().nullable(),
    user: z.string().nullable(),
    system: z.string().nullable(),
    git: z.string().nullable(),
    folder: z.string().nullable(),
  })
  .readonly();

export const createSshMachineRequestSchema = z
  .object({ ...draftShape, name: z.string().min(1).max(80), ceiling: z.enum(['direct', 'full']) })
  .strict()
  .readonly();

export const updateSshMachineRequestSchema = z
  .object({
    folder: sshFolder.exactOptional(),
    credential: sshMachineCredentialSchema.exactOptional(),
    hostKey: z.string().min(1).max(8192).exactOptional(),
    createFolder: z.boolean().exactOptional(),
  })
  .strict()
  .refine((body) => body.folder !== undefined || body.credential !== undefined || body.hostKey !== undefined, {
    message: 'Name the folder, the credential or the host key.',
  } as const)
  .readonly();

/** Replace key (contract `SshMachineCredentialRequest`): the credential tried, or whose public line is installed. */
export const sshMachineCredentialRequestSchema = z
  .object({ credential: sshMachineCredentialSchema })
  .strict()
  .readonly();

export const installSshMachineKeyResultSchema = z
  .object({ publicKey: z.string(), fingerprint: z.string(), added: z.boolean() })
  .readonly();

export const settleSshMachineReplacedKeyRequestSchema = z
  .object({ action: z.enum(['remove', 'keep']) })
  .strict()
  .readonly();

export const settleSshMachineReplacedKeyResultSchema = z
  .object({ removed: z.number().int().min(0), machine: machineEntrySchema })
  .readonly();

const machineAssignmentOriginSchema = z.enum(['manual', 'stockyard']);

/** Accounts phase 5: who a machine is assigned to (contract `MachineHolders`). */
export const machineHoldersSchema = z
  .object({
    machineId: id,
    holders: z
      .array(
        z
          .object({
            userId: id,
            origin: machineAssignmentOriginSchema,
            assignedBy: z.string().nullable(),
            assignedAt: timestamp,
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const assignMachineRequestSchema = z.object({ userId: id }).strict().readonly();

/** The machines assigned to a person (contract `PersonMachines`). */
export const personMachinesSchema = z
  .object({
    userId: id,
    machines: z
      .array(
        z
          .object({ machineId: id, name: z.string(), origin: machineAssignmentOriginSchema, assignedAt: timestamp })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

// @gen:schemas

export const machinesHttp = {
  listMachines: machinesDataSchema,
  createMachinePairingCode: machinePairingCodeSchema,
  updateMachine: machineEntrySchema,
  endMachineLease: machineEntrySchema,
  killMachineLeases: machineKillResultSchema,
  revokeMachine: machineEntrySchema,
  getWorkerGateway: workerGatewaySchema,
  updateWorkerGateway: workerGatewaySchema,
  runMachineCommand: runMachineCommandResultSchema,
  openMachineTerminal: codeTerminalSchema,
  closeMachineTerminal: codeTerminalSchema,
  createSshMachineKey: sshMachineKeySchema,
  scanSshMachineKeys: scanSshMachineKeysResultSchema,
  testSshMachineDraft: sshMachineTestResultSchema,
  createSshMachine: machineEntrySchema,
  updateSshMachine: machineEntrySchema,
  testSshMachine: machineEntrySchema,
  testSshMachineCredential: sshMachineTestResultSchema,
  installSshMachineKey: installSshMachineKeyResultSchema,
  settleSshMachineReplacedKey: settleSshMachineReplacedKeyResultSchema,
  listProjectWorktrees: projectWorktreesSchema,
  getWorktree: workingTreeSchema,
  createWorktree: workingTreeSchema,
  syncWorktree: syncWorkingTreeResultSchema,
  pushWorktree: pushWorkingTreeResultSchema,
  wipeWorktree: wipeWorkingTreesAnswerSchema,
  wipeProjectWorktrees: wipeWorkingTreesAnswerSchema,
  listDeviceWorktrees: deviceWorktreesSchema,
  wipeDeviceWorktrees: wipeWorkingTreesAnswerSchema,
  getWorktreeInputs: worktreeInputsSchema,
  updateWorktreeInputs: worktreeInputsSchema,
  getDeviceInputSources: deviceInputSourcesSchema,
  setDeviceInputSource: deviceInputSourcesSchema,
  createMachineDevice: machineDeviceSchema,
  updateMachineDevice: machineDeviceSchema,
  deleteMachineDevice: deleteMachineDeviceResultSchema,
  addMachineDeviceRoute: machineDeviceSchema,
  removeMachineDeviceRoute: machineDeviceSchema,
  measureMachineDevice: machineDeviceSchema,
  listMachineHolders: machineHoldersSchema,
  assignMachine: machineHoldersSchema,
  unassignMachine: machineHoldersSchema,
  listPersonMachines: personMachinesSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof machinesApi>;
