/**
 * Test fixture for the SSH target proofs (./verify-ssh-*.test.ts): the local app's server on SQLite (the one person), a project whose secret
 * holds a private key made for this suite (the credential, and the canary), a REAL `cuck worker` paired and opted in
 * (in process), the disposable target authorizing that key, and a spy on what the hub sends the worker. Test-only.
 */
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyRequest } from 'fastify';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { testServer, type Signed, type TestServer } from '../../test/harness.ts';
import { enableForOwner, pairedWorker, REMOTE } from '../machines/fixture.ts';
import { machinesOf } from '../machines/module.ts';
import type { MachinesService } from '../machines/service.ts';
import { sshTargetsOf } from './module.ts';
import { keypair, scratchTarget, type Scratch } from './scratch.ts';
import type { SshTargetsService } from './service.ts';

export const SECRET = 'SCRATCH_SSH_KEY';

export interface ProofStack {
  readonly t: TestServer;
  readonly machines: MachinesService;
  readonly ssh: SshTargetsService;
  readonly alice: Signed;
  readonly principal: Principal;
  readonly project: CodeProject;
  readonly machineId: string;
  readonly workerRoot: string;
  readonly scratch: Scratch;
  /** The private key (the canary): it must reach the worker's env and nothing else. */
  readonly credential: string;
  /** Another key's public half: a host key the target does NOT have. */
  readonly wrongHostKey: string;
  /** Every call the hub sent a worker on a lease (tool and input), in order. */
  readonly sent: { readonly tool: string; readonly input: unknown }[];
  readonly close: () => Promise<void>;
}

export async function proofStack(alias: string, who: string): Promise<ProofStack> {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc47-ssh-proof-')));
  const t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
  await t.built.app.listen({ port: 0, host: '127.0.0.1' });
  const hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
  const machines = machinesOf(t.built.services);
  const ssh = sshTargetsOf(t.built.services);
  if (machines === undefined || ssh === undefined) throw new Error('the machines or ssh-targets module is not ready');
  // The one person (L.11: nobody signs up); `who` names the project only.
  const alice = t.local;
  const as = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: alice.accessToken, ...(body === undefined ? {} : { body }) });
  const created = await as('POST', '/v1/code/projects', { name: `${who}-net`, source: { kind: 'sample' } });
  if (created.statusCode !== 200) throw new Error(created.body);
  const project = created.json<CodeProject>();
  const keys = path.join(root, 'keys');
  await mkdir(keys);
  const client = keypair(keys, 'client');
  const wrong = keypair(keys, 'wrong-host');
  const put = await as('PUT', `/v1/code/projects/${project.id}/secrets/${SECRET}`, { value: client.secret });
  if (put.statusCode !== 200) throw new Error(put.body);
  const principal = await t.built.services.hooks.authenticate({
    headers: { authorization: `Bearer ${alice.accessToken}`, host: 'localhost' },
    ip: '127.0.0.1',
  } as FastifyRequest);
  if (principal === null) throw new Error('not signed in');
  const workers = path.join(root, 'worker');
  await mkdir(workers, { recursive: true });
  const sides: WorkerSide[] = [];
  const { machineId } = await pairedWorker({ t, hub, root: workers, machines, sides }, alice.userId, REMOTE);
  // Pairing leaves it at its Sandbox ceiling (L.8); a target rides a Direct lease on it.
  await enableForOwner(machines, machineId, { userId: alice.userId, serverAdmin: false });
  const scratch = scratchTarget(alias, client.pub);
  // What the hub hands the worker: every lease's calls pass through here.
  const sent: { tool: string; input: unknown }[] = [];
  const start = machines.startLease.bind(machines);
  machines.startLease = async (actor, request) => {
    const host = await start(actor, request);
    return {
      ...host,
      call: (call, context) => {
        sent.push({ tool: call.tool, input: call.input });
        return host.call(call, context);
      },
    };
  };
  return {
    t,
    machines,
    ssh,
    alice,
    principal,
    project,
    machineId,
    workerRoot: workers,
    scratch,
    credential: client.secret,
    wrongHostKey: wrong.pub,
    sent,
    close: async () => {
      scratch.cleanUp();
      for (const side of sides) await side.close();
      await t.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** Every common encoding of a value, and how often any of them occurs in a text. */
const forms = (value: string): readonly string[] => [
  value,
  encodeURIComponent(value),
  Buffer.from(value).toString('base64'),
  Buffer.from(value).toString('base64url'),
  JSON.stringify(value).slice(1, -1),
];
export const hits = (haystack: string, value: string): number =>
  forms(value).reduce((sum, form) => sum + haystack.split(form).length - 1, 0);

/** The canary's distinctive pieces: the whole key and each of its base64 lines. */
export const canaryPieces = (key: string): readonly string[] => [
  key,
  ...key
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= 20 && !line.startsWith('-----')),
];
