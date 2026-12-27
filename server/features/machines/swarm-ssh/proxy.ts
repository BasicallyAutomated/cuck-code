/**
 * The swarm's SSH relay (`<cli> ssh-proxy`, packages/cli/src/ssh-proxy.ts, is its other end): a byte stream from a
 * command on one of the person's machines, through this app's worker gateway, to another machine's sshd. It is the
 * ProxyCommand of the swarm's ssh_config (./config.ts) for a machine the first one cannot reach directly.
 *
 *   GET /v1/machines/ssh-proxy?m=<machineId>   Upgrade: cuck-ssh-proxy   Authorization: Bearer <token>
 *
 * The token is the command's own (made by ./service.ts for that one command, a random 32 bytes, held here as its
 * SHA-256), names the machines that command may reach, and ends with it. Anything else answers 403 and closes. The
 * app then dials the machine (`SshDialer`: its LAN address, or an SSH machine's own host), answers `101` and joins
 * the two streams; it never reads what passes (SSH's own encryption and the pinned host keys decide the rest).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

export const SSH_PROXY_PATH = '/v1/machines/ssh-proxy';
export const SSH_PROXY_UPGRADE = 'cuck-ssh-proxy';

/** Where a machine's sshd answers, as this app reaches it. */
export interface SshTarget {
  readonly host: string;
  readonly port: number;
}

/** Opens a byte stream to a machine's sshd (null: this app cannot reach it). */
export type SshDialer = (machineId: string, target: SshTarget) => Promise<Duplex | null>;

interface Grant {
  readonly hash: Buffer;
  readonly targets: ReadonlyMap<string, SshTarget>;
  readonly endsAt: number;
  readonly streams: Set<Duplex>;
}

/** The tokens of the commands running now, each for the machines it may reach. */
export class SshProxyTokens {
  readonly #grants = new Map<string, Grant>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** A token for one command, valid for the machines in `targets` until `endsAt` or `revoke`. */
  issue(targets: ReadonlyMap<string, SshTarget>, endsAt: number): { readonly token: string; revoke(): void } {
    const token = randomBytes(32).toString('base64url');
    const id = randomBytes(9).toString('base64url');
    const grant: Grant = {
      hash: createHash('sha256').update(token).digest(),
      targets,
      endsAt,
      streams: new Set(),
    };
    this.#grants.set(id, grant);
    return {
      token,
      revoke: () => {
        this.#grants.delete(id);
        // Its relayed connections end with it (the command is over).
        for (const stream of grant.streams) stream.destroy();
      },
    };
  }

  /** The grant a presented token holds for `machineId`, or null. */
  check(token: string, machineId: string): Grant | null {
    const hash = createHash('sha256').update(token).digest();
    const now = this.#now();
    for (const [id, grant] of this.#grants) {
      if (grant.endsAt <= now) {
        this.#grants.delete(id);
        continue;
      }
      if (timingSafeEqual(grant.hash, hash)) return grant.targets.has(machineId) ? grant : null;
    }
    return null;
  }

  get size(): number {
    return this.#grants.size;
  }
}

const refuse = (socket: Duplex, status: string): void => {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
};

/** The gateway's endpoint for the relay (registered by path beside the worker socket: ../module.ts). */
export function sshProxyEndpoint(
  tokens: SshProxyTokens,
  dial: SshDialer = (_machineId, target) => tcpDial(target.host, target.port),
) {
  return {
    handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
      void (async () => {
        const url = new URL(request.url ?? '/', 'http://gateway');
        const machineId = url.searchParams.get('m') ?? '';
        const auth = request.headers.authorization ?? '';
        const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : '';
        if (
          url.pathname !== SSH_PROXY_PATH ||
          (request.headers.upgrade ?? '').toLowerCase() !== SSH_PROXY_UPGRADE ||
          token === '' ||
          machineId === ''
        ) {
          refuse(socket, '400 Bad Request');
          return;
        }
        const grant = tokens.check(token, machineId);
        if (grant === null) {
          refuse(socket, '403 Forbidden');
          return;
        }
        const where = grant.targets.get(machineId);
        const target = where === undefined ? null : await dial(machineId, where).catch(() => null);
        if (target === null) {
          refuse(socket, '502 Bad Gateway');
          return;
        }
        grant.streams.add(socket);
        grant.streams.add(target);
        const drop = (): void => {
          grant.streams.delete(socket);
          grant.streams.delete(target);
          socket.destroy();
          target.destroy();
        };
        socket.on('error', drop).on('close', drop);
        target.on('error', drop).on('close', drop);
        socket.write(
          `HTTP/1.1 101 Switching Protocols\r\nUpgrade: ${SSH_PROXY_UPGRADE}\r\nConnection: Upgrade\r\n\r\n`,
        );
        if (head.length > 0) target.write(head);
        socket.pipe(target);
        target.pipe(socket);
      })().catch(() => {
        socket.destroy();
      });
    },
  };
}

/** The default dialer: a TCP connection from this app to `host:port` (10 s to connect). */
export function tcpDial(host: string, port: number): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(null);
    }, 10_000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}
