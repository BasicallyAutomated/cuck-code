/**
 * A run network's PEER relay (A4.2): the way a sandboxed role reaches a role on ANOTHER machine. It is one container
 * on the run's internal network, named for the remote role (its DNS alias), listening on that role's port; every
 * connection is piped, byte for byte, into a Unix socket the runner listens on (./manager.ts), and the runner connects
 * it to the one LAN address it was given for that role. The relay holds no address and no policy and has no network
 * but the run's, so a relay a sandbox took over still reaches exactly that one peer. Hardened like the egress relay:
 * no capabilities, read-only root, no new privileges, small memory and pids caps.
 */
import { LABELS } from '../template.ts';

export const PEER_RELAY_PREFIX = 'cc-runp-';
export const PEER_RELAY_ROLE = 'run-relay';
export const RUN_NETWORK_ROLE = 'run-network';
export const ROLE_LABEL = 'cc.role';
/** The run a container or network belongs to. */
export const RUN_LABEL = LABELS.run;
/** Where the run's socket folder appears inside the relay. */
export const PEER_MOUNT = '/peers';

/** The relay's program: listen on `port`, pipe each connection into `/peers/<alias>.sock`. */
export function peerRelayScript(alias: string, port: number): string {
  return [
    "const net = require('node:net');",
    'net.createServer((c) => {',
    `  const u = net.connect(${JSON.stringify(`${PEER_MOUNT}/${alias}.sock`)});`,
    '  const end = () => { c.destroy(); u.destroy(); };',
    "  c.on('error', end); u.on('error', end); c.on('close', end); u.on('close', end);",
    '  c.pipe(u); u.pipe(c);',
    `}).listen(${String(port)}, '0.0.0.0');`,
    "process.on('SIGTERM', () => process.exit(0));",
  ].join('\n');
}

export interface PeerRelayInput {
  readonly runnerId: string;
  readonly runId: string;
  readonly alias: string;
  readonly port: number;
  readonly imageRef: string;
  readonly network: string;
  /** The host folder holding this run's peer sockets only. */
  readonly socketDir: string;
  readonly uid: number;
  readonly gid: number;
}

export function buildPeerRelayBody(input: PeerRelayInput): unknown {
  return {
    Image: input.imageRef,
    Entrypoint: ['node'],
    Cmd: ['-e', peerRelayScript(input.alias, input.port)],
    User: `${String(input.uid)}:${String(input.gid)}`,
    WorkingDir: '/',
    Labels: {
      [LABELS.runner]: input.runnerId,
      [RUN_LABEL]: input.runId,
      [ROLE_LABEL]: PEER_RELAY_ROLE,
    },
    Env: ['PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'],
    HostConfig: {
      Mounts: [
        {
          Type: 'bind',
          Source: input.socketDir,
          Target: PEER_MOUNT,
          ReadOnly: true,
          BindOptions: { Propagation: 'rprivate', NonRecursive: true },
        },
      ],
      ReadonlyRootfs: true,
      CapDrop: ['ALL'],
      CapAdd: [],
      SecurityOpt: ['no-new-privileges'],
      Privileged: false,
      PidsLimit: 32,
      Memory: 64 * 1024 * 1024,
      MemorySwap: 64 * 1024 * 1024,
      NetworkMode: input.network,
      Init: true,
      IpcMode: 'private',
      RestartPolicy: { Name: 'no' },
    },
    NetworkingConfig: { EndpointsConfig: { [input.network]: { Aliases: [input.alias] } } },
  };
}
