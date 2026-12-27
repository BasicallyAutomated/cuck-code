/**
 * A machine's own command rules (2026-12-21, the WD OS ISO chat). Formatting a USB card on node-white was refused by `mkfs*`, a deny
 * pattern built into the tool host that no setting showed or could lift, and the refusal read like a rule of the
 * machine's. Now the machine's owner (or a server admin) turns any built-in pattern off for that machine and adds
 * patterns of their own; every command on the SSH machine (a run_on_machine lease, a session placed there) gets them;
 * and a refusal says whose pattern it was.
 *
 * Real server (SQLite), a real machines row, the real MachinesService; only the SSH connection is a stand-in that
 * records the command policy the lease would open with.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandPolicy } from '../../../packages/tool-host/src/policy/commands.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { machinesOf } from './module.ts';
import type { MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';
import type { SshMachines } from './ssh/service.ts';

const MACHINE = 'm_command_rules_wd';

describe('a machine’s own command rules', () => {
  let t: TestServer;
  let service: MachinesService;
  /** What the stand-in SSH host was last opened with (an object, so a callback's write is seen). */
  const seen: { policy: CommandPolicy | null } = { policy: null };
  const lastOpened = (): CommandPolicy | null => seen.policy;
  const owner = () => ({ userId: t.local.userId, serverAdmin: false });

  /** The command policy a lease on the machine opens with (the stand-in SSH refuses after recording it). */
  async function leasePolicy(): Promise<CommandPolicy> {
    seen.policy = null;
    await service
      .startLease(owner(), { machineId: MACHINE, level: 'direct', purpose: 'test', root: '/home/studio', mode: 'ask' })
      .catch(() => undefined);
    const policy = lastOpened();
    if (policy === null) throw new Error('the lease never reached the SSH host');
    return policy;
  }

  beforeAll(async () => {
    t = await testServer();
    const live = machinesOf(t.built.services);
    if (live === undefined) throw new Error('the machines module is not ready');
    service = live;
    const now = t.now();
    await t.built.services.db
      .$extendTables<MachinesTables>()
      .insertInto('machines')
      .values({
        id: MACHINE,
        owner_id: t.local.userId,
        name: 'node-white',
        public_key: null,
        os: 'linux',
        arch: 'x64',
        tool_host_version: '1',
        protocol: '1.5',
        tools: '[]',
        sandboxes: false,
        gpu: false,
        enforcement: null,
        fingerprint: 'e'.repeat(64),
        is_hub_host: false,
        worker_enabled: true,
        ceiling: 'full',
        paired_at: now,
        connected_at: null,
        last_seen_at: now,
        revoked_at: null,
      })
      .execute();
    service.useSsh({
      isSsh: (machineId: string) => Promise.resolve(machineId === MACHINE),
      openHost: (_machineId: string, _root: string, options: { permissions: { commands: CommandPolicy } }) => {
        seen.policy = options.permissions.commands;
        return Promise.reject(new Error('stand-in: no SSH here'));
      },
      // The panel reads no SSH record (no connection details in this stand-in), so the entry shows no SSH part.
      record: () => Promise.resolve(null),
      close: () => undefined,
    } as unknown as SshMachines);
  });
  afterAll(async () => t.close());

  it('by default the built-in list holds, and its refusal says it is built in, not the machine’s', async () => {
    const policy = await leasePolicy();
    const hit = policy.deniedBy('mkfs.vfat -F 32 -n WIN11 /dev/sdb1');
    expect(hit).toMatchObject({ pattern: 'mkfs*', source: 'built-in' });
    expect((await service.machine(MACHINE)).commandRules).toMatchObject({ lifted: [], deny: [] });
  });

  it('the owner lifts mkfs* on their machine: it runs there; every other built-in pattern still holds', async () => {
    await service.setCommandRules(MACHINE, owner(), { lifted: ['mkfs*'], deny: ['nmap:*'] });
    const policy = await leasePolicy();
    expect(policy.denied('mkfs.vfat -F 32 -n WIN11 /dev/sdb1')).toBe(false);
    expect(policy.denied('sudo mkfs.vfat -F 32 -n WIN11 /dev/sdb1')).toBe(false);
    expect(policy.denied('dd if=x.iso of=/dev/sdb')).toBe(true);
    expect(policy.denied('rm -rf /')).toBe(true);
    // The machine's own pattern holds, and says whose it is.
    expect(policy.deniedBy('nmap -sn 10.20.12.0/24')).toMatchObject({ pattern: 'nmap:*', source: 'machine' });
  });

  it('putting it back makes it hold again', async () => {
    await service.setCommandRules(MACHINE, owner(), { lifted: [], deny: [] });
    expect((await leasePolicy()).denied('mkfs.vfat /dev/sdb1')).toBe(true);
  });

  it('refuses someone who is not the owner or an admin, and a pattern that is not built in', async () => {
    await expect(
      service.setCommandRules(
        MACHINE,
        { userId: 'u_someone_else', serverAdmin: false },
        { lifted: ['mkfs*'], deny: [] },
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      service.setCommandRules(MACHINE, owner(), { lifted: ['not-a-built-in*'], deny: [] }),
    ).rejects.toMatchObject({ code: 'unsupported' });
    expect((await leasePolicy()).denied('mkfs.vfat /dev/sdb1')).toBe(true);
  });

  it('over HTTP: PATCH /v1/machines/:id takes the rules; a lift that is not built in is a 400', async () => {
    const patch = (commandRules: unknown) =>
      t.request('PATCH', `/v1/machines/${MACHINE}`, { token: t.local.accessToken, body: { commandRules } });
    expect((await patch({ lifted: ['mkfs*'], deny: [] })).statusCode).toBe(200);
    expect((await leasePolicy()).denied('mkfs.vfat /dev/sdb1')).toBe(false);
    expect((await patch({ lifted: ['ls*'], deny: [] })).statusCode).toBe(400);
    expect((await service.machine(MACHINE)).commandRules.lifted).toEqual(['mkfs*']);
  });
});
