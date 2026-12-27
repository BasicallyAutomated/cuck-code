/**
 * A CLI or app drives a `cuck serve` box over the swarm (L.23, the L.16 serve control rule): a linked instance asks
 * the box once what it is doing (`control: 'status'` in its hello, ./links.ts `remote`), and the box answers with
 * exactly what `cuck serve status` and `cuck serve machines` read there: its web page, its worker gateway and its
 * machines, from its own routes (`/v1/lan`, `/v1/worker-gateway`, `/v1/machines`), asked in process as this machine
 * with its launch token. Nothing new is decided here: the routes' own checks apply, and the box's ceiling for the
 * asking instance must not be none (./peers.ts).
 *
 * A change (`control: 'change'`: one of the box's machines' ceilings, or Accept workers) is the box's own decision
 * (./remote-changes.ts): applied only when it allows changes from paired instances (off by default), recorded either
 * way, and answered with the box's status after it. Otherwise a change is made on the box itself: its `cuck serve`
 * subcommands over SSH, or its LAN page (with or without a password, the warning shown).
 */
import type { FastifyInstance } from 'fastify';
import type { MachinesData, SwarmRemoteStatus, WorkerGateway } from '../../../src/api/contract/index.ts';
import { SwarmRefusal, type ControlAnswer, type ControlRequest } from './peers.ts';
import type { RemoteChanges } from './remote-changes.ts';
import type { PeerRecord } from './repo.ts';

interface Self {
  readonly instanceId: string;
  readonly name: string;
}

/**
 * The box's answer to a control request, from its own routes over in-process requests with its launch token: a read,
 * or a change (`changes` decides it, by this box's rule) followed by that read.
 */
export function controlReader(
  fastify: FastifyInstance,
  token: string | undefined,
  self: () => Self,
  changes?: () => RemoteChanges | undefined,
): (request: ControlRequest, peer: PeerRecord) => Promise<ControlAnswer> {
  const get = async <T>(url: string): Promise<T | null> => {
    const answer = await fastify.inject({
      method: 'GET',
      url,
      headers: { host: '127.0.0.1', ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
    });
    return answer.statusCode === 200 ? (JSON.parse(answer.body) as T) : null;
  };
  const read = async (): Promise<SwarmRemoteStatus> => {
    const [lan, gateway, machines] = await Promise.all([
      get<{ enabled: boolean; running: boolean; passwordSet: boolean; url: string | null }>('/v1/lan'),
      get<WorkerGateway>('/v1/worker-gateway'),
      get<MachinesData>('/v1/machines'),
    ]);
    if (gateway === null || machines === null) throw new Error('this box’s engine did not answer its own routes');
    const { instanceId, name } = self();
    return {
      instanceId,
      name,
      lan:
        lan === null
          ? null
          : { enabled: lan.enabled, running: lan.running, passwordSet: lan.passwordSet, url: lan.url },
      gateway,
      machines: machines.machines,
    };
  };
  return async (request, peer) => {
    if (request.op === 'status') return { result: await read() };
    const decider = changes?.();
    if (decider === undefined) throw new SwarmRefusal('refused', 'This box decides no changes from paired instances.');
    const effect = await decider.decide(peer, request.change);
    // Accept workers off closes every connection to this box's gateway, this one too: it is answered first, with
    // the status it is about to have, and made as the answer leaves.
    if (request.change.kind === 'accept-workers' && !request.change.acceptWorkers) {
      const before = await read();
      return { result: { ...before, gateway: { ...before.gateway, acceptWorkers: false } }, after: effect };
    }
    await effect();
    return { result: await read() };
  };
}
