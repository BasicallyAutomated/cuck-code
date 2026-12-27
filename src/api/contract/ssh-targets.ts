/**
 * SSH targets (A6.1, A6.2; DESIGN § Phases 6, Network hardware without agents): a project's routers, NAS and
 * hypervisors that run no agent, reached over SSH through a paired worker. The credential is one of the project's
 * secrets, named here and never shown; the device's host key is pinned when the target is added.
 *
 * Who sees what: a target shows to the person who added it and to anyone holding a level above none on it; the rest
 * are counted (`hidden`). Its rules and every open lease show to its managers (who added it, a server admin);
 * anyone else sees only their own leases. Every write is the server's to allow.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** none < read (only the target's read commands) < write (any command). */
export type SshAccessLevel = 'none' | 'read' | 'write';
export type SshRuleLevel = Exclude<SshAccessLevel, 'none'>;
export type SshLevelReason = 'disabled' | 'owner' | 'granted' | 'no_rule' | 'denied';

export interface SshLeaseView {
  readonly id: Id;
  readonly userId: Id;
  readonly mine: boolean;
  readonly level: SshRuleLevel;
  readonly purpose: string;
  /** The agent session that holds it (null: a person's own). */
  readonly sessionId: string | null;
  readonly startedAt: IsoTimestamp;
  readonly expiresAt: IsoTimestamp;
}

/** A device's public host key: what is pinned, and what a scan offers to pin. */
export interface SshHostKeyView {
  readonly type: string;
  /** `SHA256:…`, as `ssh-keygen -l` prints it. */
  readonly fingerprint: string;
  /** The key itself (`type base64`), to send back when adding the target. */
  readonly line: string;
}

export interface SshTargetEntry {
  readonly id: Id;
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  /** The project secret holding the private key (its name only). */
  readonly credentialSecret: string;
  readonly hostKey: SshHostKeyView;
  /** The worker it is reached through, and whether it is connected now. */
  readonly via: { readonly machineId: Id; readonly online: boolean };
  /** The folder on that worker its commands run in. */
  readonly viaRoot: string;
  /** Command starts that count as reads; everything else is a write. */
  readonly readCommands: readonly string[];
  readonly disabled: boolean;
  readonly level: SshAccessLevel;
  readonly levelReason: SshLevelReason;
  /** The caller added it, or is a server admin: on/off, every lease. */
  readonly canManage: boolean;
  readonly leases: readonly SshLeaseView[];
  readonly createdAt: IsoTimestamp;
}

/** What GET /v1/code/projects/:projectId/ssh-targets answers. */
export interface SshTargetsData {
  readonly targets: readonly SshTargetEntry[];
  /** Targets of this project the caller may not see (counted, never named). */
  readonly hidden: number;
  readonly generatedAt: IsoTimestamp;
}

export interface CreateSshTargetRequest {
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly credentialSecret: string;
  /** The device's public host key the person confirmed (a scan's `line`, or pasted). */
  readonly hostKey: string;
  readonly viaMachineId: Id;
  readonly viaRoot: string;
  readonly readCommands: readonly string[];
}

/** Reads a device's host keys through a worker the caller holds Direct on, for them to confirm one. */
export interface ScanSshHostKeysRequest {
  readonly machineId: Id;
  readonly root: string;
  readonly host: string;
  readonly port: number;
}

export interface SshHostKeysResult {
  readonly keys: readonly SshHostKeyView[];
}

/** Off ends every lease on the target at once. */
export interface UpdateSshTargetRequest {
  readonly disabled: boolean;
}

export interface SshKillResult {
  readonly ended: number;
}

// @gen:types

const BASE = '/v1/code/projects/:projectId/ssh-targets';

export const sshTargetsApi = defineApi({
  endpoints: {
    listSshTargets: endpoint.get(BASE).returns<SshTargetsData>(),
    createSshTarget: endpoint.post(BASE).body<CreateSshTargetRequest>().returns<SshTargetEntry>(),
    scanSshHostKeys: endpoint.post(`${BASE}/host-keys`).body<ScanSshHostKeysRequest>().returns<SshHostKeysResult>(),
    updateSshTarget: endpoint.patch(`${BASE}/:targetId`).body<UpdateSshTargetRequest>().returns<SshTargetEntry>(),
    endSshTargetLease: endpoint.delete(`${BASE}/:targetId/leases/:leaseId`).returns<SshTargetEntry>(),
    killSshTargetLeases: endpoint.post(`${BASE}/:targetId/kill`).returns<SshKillResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listSshTargets: (projectId: Id, options?: RequestOptions) =>
      request('listSshTargets', { path: { projectId } }, options),
    createSshTarget: (projectId: Id, body: CreateSshTargetRequest, options?: RequestOptions) =>
      request('createSshTarget', { path: { projectId }, body }, options),
    scanSshHostKeys: (projectId: Id, body: ScanSshHostKeysRequest, options?: RequestOptions) =>
      request('scanSshHostKeys', { path: { projectId }, body }, options),
    updateSshTarget: (projectId: Id, targetId: Id, body: UpdateSshTargetRequest, options?: RequestOptions) =>
      request('updateSshTarget', { path: { projectId, targetId }, body }, options),
    endSshTargetLease: (projectId: Id, targetId: Id, leaseId: Id, options?: RequestOptions) =>
      request('endSshTargetLease', { path: { projectId, targetId, leaseId } }, options),
    /** The kill switch: ends every lease on the target the caller may end; their commands stop at once. */
    killSshTargetLeases: (projectId: Id, targetId: Id, options?: RequestOptions) =>
      request('killSshTargetLeases', { path: { projectId, targetId } }, options),
    // @gen:client
  }),
});
