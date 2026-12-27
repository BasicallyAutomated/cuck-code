/**
 * Test support for verify-local-machines (L.8): the local engine as server/main.ts starts it (the app secret from the
 * vault, `LOCAL_MODULES`, `startServer`, the `engine-ready port=N` line), plus a line protocol on stdin that
 * does what an agent session will do once the agent loop is local (L.4): start a lease on a paired machine, run tool
 * calls through it, read its audit. Nothing in the server imports it.
 *
 *   in:  {"id":1,"op":"lease","machineId":"m_…","level":"sandbox","root":"/…"}
 *        {"id":2,"op":"call","leaseId":"…","tool":"cmd.run","input":{"command":"true"}}
 *        {"id":3,"op":"audit","leaseId":"…"}   {"id":4,"op":"open","machineId":"m_…"}   {"id":5,"op":"stop"}
 *   out: {"id":1,"ok":true,"leaseId":"…"} or {"id":1,"ok":false,"code":"level","message":"…"}, one line each
 */
import { createInterface } from 'node:readline';
import type { PermissionMode } from '../../../../packages/tool-host/src/protocol/permissions.ts';
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { startServer } from '../../../core/server.ts';
import { LOCAL_USER_ID } from '../../auth/local.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { toolAudit, type LeasedHost } from '../leases.ts';
import { machinesOf } from '../module.ts';
import { openLeases, type MachinesTables } from '../repo.ts';
import type { MachineLevel } from '../rules.ts';
import { MachineRefusal } from '../service.ts';

type Command =
  | {
      readonly id: number;
      readonly op: 'lease';
      readonly machineId: string;
      readonly level: MachineLevel;
      readonly root: string;
      readonly mode?: PermissionMode;
    }
  | {
      readonly id: number;
      readonly op: 'call';
      readonly leaseId: string;
      readonly tool: string;
      readonly input: unknown;
    }
  | { readonly id: number; readonly op: 'audit'; readonly leaseId: string }
  | { readonly id: number; readonly op: 'open'; readonly machineId: string }
  | { readonly id: number; readonly op: 'stop' };

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, LOCAL_MODULES);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);

const services = server.built.services;
const leases = new Map<string, LeasedHost>();
const answer = (value: Readonly<Record<string, unknown>>): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};

async function run(command: Command): Promise<Readonly<Record<string, unknown>>> {
  const machines = machinesOf(services);
  if (machines === undefined) return { ok: false, code: 'unavailable', message: 'no machines module' };
  switch (command.op) {
    case 'lease': {
      const host = await machines.startLease(
        { userId: LOCAL_USER_ID, serverAdmin: false },
        {
          machineId: command.machineId,
          level: command.level,
          purpose: `verify ${command.level}`,
          root: command.root,
          mode: command.mode ?? 'acceptEdits',
          onPermission: () => Promise.resolve('allow_once'),
        },
      );
      leases.set(host.lease.id, host);
      return { ok: true, leaseId: host.lease.id };
    }
    case 'call': {
      const host = leases.get(command.leaseId);
      if (host === undefined) return { ok: false, code: 'not_found', message: 'no such lease here' };
      return {
        ok: true,
        result: await host.call({ id: `c${String(command.id)}`, tool: command.tool, input: command.input }),
      };
    }
    case 'audit':
      return { ok: true, rows: await toolAudit(services.db.$extendTables<MachinesTables>(), command.leaseId) };
    case 'open':
      return {
        ok: true,
        leases: (await openLeases(services.db.$extendTables<MachinesTables>(), command.machineId)).map(
          (lease) => lease.id,
        ),
      };
    case 'stop':
      await server.stop();
      return { ok: true };
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const command = JSON.parse(line) as Command;
  run(command)
    .then((result) => {
      answer({ id: command.id, ...result });
      if (command.op === 'stop') process.exit(0);
    })
    .catch((error: unknown) => {
      if (error instanceof MachineRefusal)
        answer({ id: command.id, ok: false, code: error.code, message: error.message });
      else
        answer({
          id: command.id,
          ok: false,
          code: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
    });
});
