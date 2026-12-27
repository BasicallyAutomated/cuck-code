/**
 * Stub data for the SSH targets panel: ALL of its mock data lives here, keyed by endpoint id (the `?mock=` grammar
 * picks a variant). The populated panel is a project with two targets: a router the person added (write,
 * an agent session's read lease open) and a NAS a colleague added and granted them read on; one more target
 * exists that they may not see. Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type { SshHostKeysResult, SshKillResult, SshTargetEntry, SshTargetsData } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_MACHINE_OWNER } from './machines.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();
const KEY = 'AAAAC3NzaC1lZDI1NTE5AAAAIJm8b0wq3m7iJfLwXx5qUqz9cJ4nq6l0bW4k6h0bq4mK';

export const ROUTER: SshTargetEntry = {
  id: 'ssh-target-router',
  name: 'edge router',
  host: 'router.example.net',
  port: 22,
  username: 'admin',
  credentialSecret: 'ROUTER_SSH_KEY',
  hostKey: {
    type: 'ssh-ed25519',
    fingerprint: 'SHA256:q3mN0w2p8YbE4cV7xK1tR6uZ9aH5sD3fG2jL8kP0oWe',
    line: `ssh-ed25519 ${KEY}`,
  },
  via: { machineId: 'machine-workstation', online: true },
  viaRoot: '/srv/work',
  readCommands: ['show', 'uptime'],
  disabled: false,
  level: 'write',
  levelReason: 'owner',
  canManage: true,
  leases: [
    {
      id: 'ssh-lease-check',
      userId: MOCK_MACHINE_OWNER,
      mine: true,
      level: 'read',
      purpose: 'check the uplink',
      sessionId: 'session-uplink',
      startedAt: at(12),
      expiresAt: at(-48),
    },
  ],
  createdAt: at(60 * 24 * 3),
};

export const NAS: SshTargetEntry = {
  id: 'ssh-target-nas',
  name: 'storage',
  host: 'nas.example.net',
  port: 2222,
  username: 'ops',
  credentialSecret: 'NAS_SSH_KEY',
  hostKey: {
    type: 'ssh-ed25519',
    fingerprint: 'SHA256:Zx8cV2bN5mQ1wE4rT7yU0iO3pA6sD9fG2hJ5kL8zXc0',
    line: `ssh-ed25519 ${KEY}`,
  },
  via: { machineId: 'machine-build-box', online: false },
  viaRoot: '/home/ops/work',
  readCommands: ['zpool status', 'df'],
  disabled: false,
  level: 'read',
  levelReason: 'granted',
  canManage: false,
  leases: [],
  createdAt: at(60 * 24 * 10),
};

export function generateSshTargets(): SshTargetsData {
  return { targets: [ROUTER, NAS], hidden: 1, generatedAt: at(0) };
}

const refused = (code: 'forbidden' | 'not_found' | 'validation', message: string, request: string) =>
  apiError(code, message, request, false);

export function createSshTargetsMocks() {
  return {
    listSshTargets: {
      populated: generateSshTargets(),
      empty: { targets: [], hidden: 0, generatedAt: at(0) },
      error: apiError('unavailable', 'SSH targets are temporarily unavailable.', 'mock-req-ssh-list', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<SshTargetsData>,
    createSshTarget: {
      success: ROUTER,
      error: refused('validation', 'That is not a public host key this server can pin.', 'mock-req-ssh-create'),
    } satisfies MockMutationVariants<SshTargetEntry>,
    scanSshHostKeys: {
      success: { keys: [ROUTER.hostKey] },
      error: refused('forbidden', 'Scanning needs Direct on that worker.', 'mock-req-ssh-scan'),
    } satisfies MockMutationVariants<SshHostKeysResult>,
    updateSshTarget: {
      success: ROUTER,
      error: refused('forbidden', 'Only the person who added the target changes it.', 'mock-req-ssh-update'),
    } satisfies MockMutationVariants<SshTargetEntry>,
    endSshTargetLease: {
      success: ROUTER,
      error: refused('forbidden', 'Only its holder or a manager ends a lease.', 'mock-req-ssh-end-lease'),
    } satisfies MockMutationVariants<SshTargetEntry>,
    killSshTargetLeases: {
      success: { ended: 1 },
      error: refused('forbidden', 'Nothing here is yours to stop.', 'mock-req-ssh-kill'),
    } satisfies MockMutationVariants<SshKillResult>,
  };
}
