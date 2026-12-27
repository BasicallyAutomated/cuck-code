/**
 * Test support for verify-local-hub-machines (L.20): the AGENT end of the AutoHUB agents a stand-in hub offers. Each
 * agent is the real worker code (`WorkerSide` with the Node tool host confined to its root, and for Sandbox the
 * worker's runner over `HostExecEngine`), reached the two ways an agent's embedded tool-host is:
 *
 *  - relay: the hub granted a lease on the `relay` road; a WorkerSide is attached to a RelaySocket whose frames the
 *    stand-in hub carries (`onToolHost` up, `sendToolHost` down), one per lease;
 *  - lan-tool-host: the app named its worker gateway in `lease.open.gateway` (URL, certificate fingerprint, the app's
 *    own pairing code); the hub hands that to the agent (0x83), which dials the GATEWAY pinned to that certificate
 *    with that code (the phub-code-worker's part, ah103), pairs once, and stays connected;
 *  - ssh: a `lease.ssh` the hub accepted runs as `/bin/sh -c` in the agent's root (its reverse-tunnel SSH).
 *
 * An agent with `toolHost: false` plays one before 0.1.70 (no tool-host worker): its link answers, but every session
 * it is asked to open closes before a tool host says hello, as the real ones do; its SSH still runs.
 *
 * Nothing in the server imports it.
 */
import { execFile } from 'node:child_process';
import { connectUrl, dial } from '../../../../packages/cli/src/worker/connection.ts';
import { hostFactory } from '../../../../packages/cli/src/worker/command.ts';
import { newIdentity, type Identity } from '../../../../packages/cli/src/worker/identity.ts';
import { laneHandler } from '../../../../packages/cli/src/worker/lanes.ts';
import { transferHandler } from '../../../../packages/cli/src/worker/sync.ts';
import { memoryJournal, WorkerSide } from '../../../../packages/tool-host/src/wire/worker.ts';
import type { WorkerSandboxes } from '../../../../runner/src/worker-mode/index.ts';
import type { StandInHub } from '../../app-link/testing/stand-in-hub.ts';
import { workerReport } from '../fixture.ts';
import { RelaySocket } from '../hub-relay.ts';

export interface StandInAgent {
  readonly agentId: string;
  readonly root: string;
  readonly fingerprint: string;
  /** The worker's runner (Sandbox sessions); null: Direct only. */
  readonly runner: WorkerSandboxes | null;
  /**
   * cc232: sync, collect and lanes with the worker's own handlers (packages/cli/src/worker/sync.ts, lanes.ts), their
   * bundles in frames on a relayed lease; absent: the agent refuses them ("this worker does not sync").
   */
  readonly dataFolder?: string;
  /** False: no tool-host worker (an agent before 0.1.70): a tool lease is closed before its hello. */
  readonly toolHost?: boolean;
}

export class StandInAgents {
  readonly #hub: StandInHub;
  readonly #appBase: () => string;
  readonly #agents = new Map<string, StandInAgent>();
  readonly #sockets = new Map<string, RelaySocket>();
  readonly #sides = new Set<WorkerSide>();
  readonly #lan = new Map<string, { identity: Identity; machineId: string }>();
  /** Every LAN pairing an agent made (the code it used). */
  readonly lanPairings: string[] = [];
  /** Every gateway an agent was told to dial (the URL and the pin it dialled with). */
  readonly lanDials: { readonly url: string; readonly pin: string }[] = [];
  /** Every command an agent ran over its SSH. */
  readonly sshRuns: { readonly agentLease: string; readonly command: string }[] = [];
  readonly #leaseAgent = new Map<string, StandInAgent>();

  constructor(hub: StandInHub, appBase: () => string, agents: readonly StandInAgent[]) {
    this.#hub = hub;
    this.#appBase = appBase;
    for (const agent of agents) this.#agents.set(agent.agentId, agent);
    hub.onGranted = (open, granted) => {
      const agent = this.#agents.get(open.agentId);
      if (agent === undefined || granted.status !== 'granted') return;
      this.#leaseAgent.set(open.leaseId, agent);
      if (granted.route === 'relay') void this.#relay(open.leaseId, agent);
      else if (granted.route === 'lan-tool-host' && open.gateway !== undefined)
        void this.#dialLan(agent, open.gateway.url, open.gateway.fingerprint, open.gateway.pairingCode);
    };
    hub.onSsh = (item) => {
      const agent = this.#leaseAgent.get(item.leaseId);
      if (agent === undefined) return Promise.resolve({ ok: false, error: 'unknown-agent' });
      this.sshRuns.push({ agentLease: item.leaseId, command: item.command });
      const started = Date.now();
      return new Promise((done) => {
        execFile(
          '/bin/sh',
          ['-c', item.command],
          { cwd: agent.root, timeout: item.timeoutMs ?? 120_000, maxBuffer: 1024 * 1024 },
          (error, stdout, stderr) => {
            const code = error === null ? 0 : typeof error.code === 'number' ? error.code : null;
            done({
              ok: true,
              exitCode: code,
              exitSignal: error?.signal ?? null,
              output: stdout + stderr,
              truncated: false,
              ms: Date.now() - started,
              killedBy: error?.killed === true ? 'timeout' : null,
            });
          },
        );
      });
    };
    hub.onToolHost = (frame) => {
      this.#sockets.get(frame.leaseId)?.receive(frame);
    };
    hub.onLeaseClosed = (close) => {
      this.#sockets.get(close.leaseId)?.close();
      this.#sockets.delete(close.leaseId);
    };
  }

  #side(agent: StandInAgent): Promise<WorkerSide> {
    const transfers =
      agent.dataFolder === undefined
        ? null
        : {
            roots: [agent.root],
            // Never reached on the frames road (a relayed agent has no road to the app's HTTPS).
            hubUrl: 'https://unreachable.invalid',
            env: process.env,
            sandboxes: agent.runner,
            dataFolder: agent.dataFolder,
          };
    return WorkerSide.start({
      journal: memoryJournal(),
      createHost:
        agent.toolHost === false
          ? () => Promise.reject(new Error('no tool-host worker'))
          : hostFactory([agent.root], false, process.env, agent.runner),
      ...(transfers === null ? {} : { onTransfer: transferHandler(transfers), onLane: laneHandler(transfers) }),
    }).then((side) => {
      this.#sides.add(side);
      return side;
    });
  }

  async #relay(leaseId: string, agent: StandInAgent): Promise<void> {
    const socket = new RelaySocket(leaseId, (frame) => {
      this.#hub.sendToolHost(frame);
      return Promise.resolve();
    });
    this.#sockets.set(leaseId, socket);
    const side = await this.#side(agent);
    side.attach(socket);
  }

  async #dialLan(agent: StandInAgent, gatewayUrl: string, pin: string, code: string): Promise<void> {
    this.lanDials.push({ url: gatewayUrl, pin });
    if (this.#lan.has(agent.agentId)) return; // already paired and connected: the code goes unused
    const url = connectUrl(gatewayUrl);
    const identity = await newIdentity(this.#appBase());
    const report = { ...workerReport(agent.fingerprint), sandboxes: agent.runner !== null };
    // The hub tells both ends at once; the app may take a moment to keep the code: retry briefly, as the agent does.
    let machineId: string | null = null;
    for (let attempt = 0; attempt < 40 && machineId === null; attempt += 1) {
      try {
        const paired = await dial({ url, identity, report, pairingCode: code, pin });
        paired.socket.close();
        machineId = paired.machineId;
      } catch {
        await new Promise((done) => setTimeout(done, 50));
      }
    }
    if (machineId === null) return;
    this.lanPairings.push(code);
    const live: Identity = { stored: { ...identity.stored, machineId }, sign: (payload) => identity.sign(payload) };
    this.#lan.set(agent.agentId, { identity: live, machineId });
    const side = await this.#side(agent);
    const { socket } = await dial({ url, identity: live, report, pin });
    side.attach(socket);
  }

  /** The machine id an agent paired as on the LAN, if it did. */
  lanMachineOf(agentId: string): string | undefined {
    return this.#lan.get(agentId)?.machineId;
  }

  async close(): Promise<void> {
    for (const socket of this.#sockets.values()) socket.close();
    this.#sockets.clear();
    for (const side of this.#sides) await side.close().catch(() => undefined);
    this.#sides.clear();
  }
}
