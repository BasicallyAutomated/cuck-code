/**
 * The relay (A4b.3): the one other container on an egress sandbox's network. It listens on `egress:3128` and pipes
 * every connection, byte for byte, into the runner's proxy socket mounted read-only at /egress. It holds no policy
 * and has no network of its own beyond the sandbox's internal one, so even a relay a sandbox took over could only
 * talk to the proxy, which decides and logs everything. Hardened like a sandbox: no capabilities, read-only root,
 * no new privileges, small memory and pids caps.
 */
import { LABELS } from '../template.ts';

export const RELAY_PREFIX = 'cc-egr-';
export const RELAY_ROLE = 'egress-relay';
export const ROLE_LABEL = 'cc.role';
/** The relay's name on the sandbox's network, and its port: what the sandbox's proxy variables point at. */
export const RELAY_ALIAS = 'egress';
export const RELAY_PORT = 3128;
/** Where the proxy's socket folder appears inside the relay. */
export const RELAY_MOUNT = '/egress';
export const SOCKET_NAME = 'p.sock';

const RELAY_JS = [
  "const net = require('node:net');",
  'net.createServer((c) => {',
  `  const u = net.connect(${JSON.stringify(`${RELAY_MOUNT}/${SOCKET_NAME}`)});`,
  '  const end = () => { c.destroy(); u.destroy(); };',
  "  c.on('error', end); u.on('error', end); c.on('close', end); u.on('close', end);",
  '  c.pipe(u); u.pipe(c);',
  `}).listen(${String(RELAY_PORT)}, '0.0.0.0');`,
  "process.on('SIGTERM', () => process.exit(0));",
].join('\n');

/** The proxy user a preview's dev server names itself with (./log.ts › EgressClient `preview`). */
export const PREVIEW_PROXY_USER = 'cc-preview';

/**
 * The proxy variables a sandbox in egress mode starts with (upper and lower case: tools read either). With `user`,
 * the proxy URL carries it (`http://cc-preview@egress:3128`), which clients send as `Proxy-Authorization`: the proxy
 * logs whose request it was (./proxy.ts › clientOf). It grants nothing.
 */
export function proxyEnv(user?: typeof PREVIEW_PROXY_USER): readonly string[] {
  const url = `http://${user === undefined ? '' : `${user}@`}${RELAY_ALIAS}:${String(RELAY_PORT)}`;
  return [
    `HTTP_PROXY=${url}`,
    `HTTPS_PROXY=${url}`,
    `http_proxy=${url}`,
    `https_proxy=${url}`,
    'NO_PROXY=localhost,127.0.0.1,::1',
    'no_proxy=localhost,127.0.0.1,::1',
  ];
}

export interface RelayInput {
  readonly runnerId: string;
  readonly projectId: string;
  readonly imageRef: string;
  readonly network: string;
  /** The host folder holding the proxy's socket for this sandbox only. */
  readonly socketDir: string;
  readonly uid: number;
  readonly gid: number;
}

export function buildRelayBody(input: RelayInput): unknown {
  return {
    Image: input.imageRef,
    Entrypoint: ['node'],
    Cmd: ['-e', RELAY_JS],
    User: `${String(input.uid)}:${String(input.gid)}`,
    WorkingDir: '/',
    Labels: {
      [LABELS.runner]: input.runnerId,
      [LABELS.project]: input.projectId,
      [ROLE_LABEL]: RELAY_ROLE,
    },
    Env: ['PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'],
    HostConfig: {
      Mounts: [
        {
          Type: 'bind',
          Source: input.socketDir,
          Target: RELAY_MOUNT,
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
      RestartPolicy: { Name: 'unless-stopped' },
    },
    NetworkingConfig: { EndpointsConfig: { [input.network]: { Aliases: [RELAY_ALIAS] } } },
  };
}
