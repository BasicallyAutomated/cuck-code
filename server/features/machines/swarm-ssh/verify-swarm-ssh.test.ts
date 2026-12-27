/**
 * The swarm's SSH, end to end on this machine (./service.ts): a REAL OpenSSH sshd stands in for target machine B (its
 * own host key, its account's authorized_keys in a home of its own), a REAL Node tool host over B's folder is B's
 * tool road (the authorize and revoke scripts run there), a REAL https listener with the gateway's own device-route
 * handlers stands in for the worker gateway, and `sh` stands in for machine A running the wrapped command with the
 * real `ssh`, `rsync` and the CLI's `ssh-proxy` as its ProxyCommand. The stand-in tunnel is the relay's dialer: it
 * counts its connections and joins them to B's sshd.
 *
 * Proven: `ssh beta …` and `rsync … beta:…` work by name from A; direct LAN when B's address answers, through the
 * relay when it does not; the key is in B's authorized_keys (marked, with an end time) only while the command runs;
 * A's own ~/.ssh is never made; the command's folder is gone when it exits. Negative controls: once the lease ended,
 * the same command is refused by B (the key is gone) and by the relay (the token is gone).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:https';
import { connect } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MachineView } from '../../../../packages/agent-runtime/src/tools/machines/index.ts';
import { createNodeToolHost, type NodeToolHost } from '../../../../packages/tool-host/src/node/index.ts';
import { makeGatewayCertificate } from '../certificate.ts';
import type { MachineCommands } from '../commands.ts';
import { deviceRouteHandlers } from '../gateway.ts';
import type { MachinesDb } from '../repo.ts';
import type { MachinesService } from '../service.ts';
import { mentionedHosts, swarmSshConfig } from './config.ts';
import { SSH_PROXY_PATH, SshProxyTokens, sshProxyEndpoint } from './proxy.ts';
import { SwarmSsh } from './service.ts';
import { directCopyScript } from '../tool-port.ts';

const SSHD = '/usr/sbin/sshd';
const REPO = resolve(import.meta.dirname, '../../../..');

const view = (over: Partial<MachineView> & Pick<MachineView, 'machineId' | 'name'>): MachineView => ({
  os: 'linux',
  arch: 'x64',
  mine: true,
  connected: true,
  workerEnabled: true,
  level: 'direct',
  gpu: false,
  lastSeenAt: new Date().toISOString(),
  reachedBy: 'worker',
  folder: null,
  modes: ['tools'],
  toolsNeedFolder: true,
  noToolsBecause: null,
  ...over,
});

describe('the swarm ssh_config', () => {
  const hosts = [
    {
      machineId: 'm_b',
      aliases: ['m_b', 'beta', 'beta.lan', 'Bad Name'],
      address: '10.0.0.2',
      port: 22,
      user: 'u',
      hostKeys: ['ssh-ed25519 AAAAC3Nz'],
    },
    {
      machineId: 'm_c',
      aliases: ['m_c', 'gamma'],
      address: null,
      port: 22,
      user: null,
      hostKeys: ['ssh-ed25519 AAAAC3Nz'],
    },
    { machineId: 'm_d', aliases: ['m_d'], address: '10.0.0.4', port: 22, user: null, hostKeys: [] },
  ];
  const road = { cli: '@CUCK@', url: 'wss://10.20.1.2:47802', pin: 'AB:CD' };

  it('names every machine by its aliases, never matches anything else, and proxies only where it can', () => {
    const { proxy, direct } = swarmSshConfig(hosts, road);
    expect(proxy).toContain('Host m_b beta beta.lan\n');
    expect(proxy).not.toMatch(/^Host \*/m);
    expect(proxy).toContain(
      'ProxyCommand @CUCK@ ssh-proxy --url wss://10.20.1.2:47802 --pin AB:CD --token-file @DIR@/token --direct 10.0.0.2:22 m_b',
    );
    // No address: only the relay reaches it; no pinned key: never in either.
    expect(proxy).toContain('Host m_c gamma');
    expect(direct).not.toContain('gamma');
    expect(proxy + direct).not.toContain('m_d');
    for (const config of [proxy, direct]) {
      expect(config).toContain('IdentitiesOnly yes');
      expect(config).toContain('UserKnownHostsFile @DIR@/known_hosts');
      expect(config).toContain('StrictHostKeyChecking yes');
      expect(config).not.toMatch(/^\s*(Include|IdentityFile ~|UserKnownHostsFile ~)/m);
    }
  });

  it('authorizes only the machines a command names after ssh, scp, rsync or git', () => {
    expect(mentionedHosts('ssh beta uptime', hosts).map((h) => h.machineId)).toEqual(['m_b']);
    expect(mentionedHosts('rsync -a dist/ gamma:/srv/x', hosts).map((h) => h.machineId)).toEqual(['m_c']);
    expect(mentionedHosts('scp a.txt root@beta.lan:/tmp/', hosts).map((h) => h.machineId)).toEqual(['m_b']);
    expect(mentionedHosts('echo beta', hosts)).toEqual([]);
  });
});

describe.skipIf(!existsSync(SSHD))('the swarm ssh, end to end (a real sshd as machine B)', () => {
  let base: string;
  let sshdPort: number;
  let sshd: ReturnType<typeof spawn> | null = null;
  let gateway: Server;
  let gatewayPort: number;
  let tokens: SshProxyTokens;
  let tunnelled = 0;
  let homeA: string;
  let homeB: string;
  let rootB: string;
  let shim: string;
  let pin: string;
  const hosts: NodeToolHost[] = [];

  const freePort = (): Promise<number> =>
    new Promise((done) => {
      const server = createServer();
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        server.close(() => {
          done(typeof address === 'object' && address !== null ? address.port : 0);
        });
      });
    });

  const listening = async (port: number): Promise<void> => {
    for (let i = 0; i < 100; i += 1) {
      const ok = await new Promise<boolean>((done) => {
        const socket = connect(port, '127.0.0.1');
        socket.once('connect', () => {
          socket.destroy();
          done(true);
        });
        socket.once('error', () => {
          done(false);
        });
      });
      if (ok) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('sshd did not start');
  };

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'cc-swarm-ssh-'));
    homeA = join(base, 'home-a');
    homeB = join(base, 'home-b');
    rootB = join(base, 'root-b');
    const sshdDir = join(base, 'sshd');
    for (const dir of [homeA, homeB, rootB, sshdDir, join(base, 'bin')]) await mkdir(dir, { recursive: true });
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(sshdDir, 'ssh_host_ed25519_key')]);
    sshdPort = await freePort();
    await writeFile(
      join(sshdDir, 'sshd_config'),
      [
        `Port ${String(sshdPort)}`,
        'ListenAddress 127.0.0.1',
        `HostKey ${join(sshdDir, 'ssh_host_ed25519_key')}`,
        `PidFile ${join(sshdDir, 'sshd.pid')}`,
        `AuthorizedKeysFile ${join(homeB, '.ssh/authorized_keys')}`,
        'StrictModes no',
        'UsePAM no',
        'PasswordAuthentication no',
        'KbdInteractiveAuthentication no',
        'PubkeyAuthentication yes',
        `AllowUsers ${userInfo().username}`,
        '',
      ].join('\n'),
    );
    sshd = spawn(SSHD, ['-D', '-e', '-f', join(sshdDir, 'sshd_config')], { stdio: 'ignore' });
    await listening(sshdPort);
    // The gateway: the real device-route handlers, the relay registered as a peer path, a real certificate.
    tokens = new SshProxyTokens();
    const cert = makeGatewayCertificate('test', new Date());
    pin = cert.fingerprint;
    // The stand-in tunnel: whatever address B was given, it reaches B's sshd.
    const endpoint = sshProxyEndpoint(tokens, () => {
      tunnelled += 1;
      return new Promise((done) => {
        const socket = connect(sshdPort, '127.0.0.1');
        socket.once('connect', () => {
          done(socket);
        });
        socket.once('error', () => {
          done(null);
        });
      });
    });
    const handlers = deviceRouteHandlers({
      engineUrl: () => null,
      endpoint: { handleUpgrade: (_req, socket) => socket.destroy() },
      peerEndpoints: () => new Map([[SSH_PROXY_PATH, endpoint]]),
      clientOf: () => undefined,
    });
    gateway = createServer({ cert: cert.certificate, key: cert.privateKey }, handlers.request);
    gateway.on('upgrade', handlers.upgrade);
    await new Promise<void>((done) => gateway.listen(0, '127.0.0.1', done));
    const address = gateway.address();
    gatewayPort = typeof address === 'object' && address !== null ? address.port : 0;
    // A's `cuck`: the CLI's ssh-proxy, from this checkout.
    const runner = join(base, 'bin', 'proxy-runner.mjs');
    await writeFile(
      runner,
      `const m = await import(${JSON.stringify(join(REPO, 'packages/cli/src/ssh-proxy.ts'))});\nconst argv = process.argv.slice(2);\nprocess.exitCode = await m.sshProxyMain(argv[0] === "ssh-proxy" ? argv.slice(1) : argv, process);\n`,
    );
    shim = join(base, 'bin');
    await writeFile(
      join(shim, 'cuck'),
      `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(runner)} "$@"\n`,
    );
    await chmod(join(shim, 'cuck'), 0o755);
  }, 60_000);

  afterAll(async () => {
    sshd?.kill();
    gateway.close();
    await Promise.all(hosts.map((host) => host.dispose()));
    await rm(base, { recursive: true, force: true });
  });

  /** SwarmSsh over stand-ins: B's tool road is a real Node tool host (its HOME and sshd folder are B's). */
  async function swarm(): Promise<SwarmSsh> {
    const tool = await createNodeToolHost({
      root: rootB,
      env: { ...process.env, HOME: homeB },
      permissions: { mode: 'bypass', allowBypass: true },
      git: false,
      lsp: false,
      enforce: false,
    });
    hosts.push(tool);
    const commands = {
      openHost: () =>
        Promise.resolve({
          road: 'worker',
          close: () => Promise.resolve(),
          host: {
            call: (call: { id: string; tool: string; input: Record<string, unknown> }) =>
              tool.call({
                ...call,
                input: {
                  ...call.input,
                  env: { ...(call.input['env'] as Record<string, string>), CC_SSHD_DIR: join(base, 'sshd') },
                },
              }),
          },
        }),
    } as unknown as MachineCommands;
    const chain: Record<string, unknown> = {};
    for (const name of ['selectFrom', 'select', 'where', 'orderBy', 'limit']) chain[name] = () => chain;
    chain['executeTakeFirst'] = () => Promise.resolve({ root: rootB });
    return new SwarmSsh({
      machines: {} as MachinesService,
      commands,
      db: chain as unknown as MachinesDb,
      tokens,
      now: () => new Date(),
      road: () => ({ url: `wss://127.0.0.1:${String(gatewayPort)}`, pin }),
    });
  }

  /** Machine A: `sh` running the wrapped command with its bundle on stdin. */
  const onA = (command: string, stdin?: string): Promise<{ code: number | null; out: string; err: string }> =>
    new Promise((done) => {
      const child = spawn('sh', ['-c', command], {
        env: { PATH: `${shim}:${process.env['PATH'] ?? ''}`, HOME: homeA, TMPDIR: base },
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (data: Buffer) => (out += data.toString()));
      child.stderr.on('data', (data: Buffer) => (err += data.toString()));
      child.on('close', (code) => {
        done({ code, out, err });
      });
      child.stdin.end(stdin ?? '');
    });

  const machines = (address: string): MachineView[] => [
    view({ machineId: 'm_a', name: 'alpha' }),
    view({ machineId: 'm_b', name: 'beta', hostname: 'beta.lan', addresses: [address] }),
  ];

  it('ssh beta works by name, through the relay; the key lives only as long as the command', async () => {
    const service = await swarm();
    const list = machines('192.0.2.1');
    const actor = { userId: 'u', serverAdmin: false };
    const prepared = await service.prepare(
      actor,
      list[0] as MachineView,
      list,
      'ssh beta "echo hello-from-$(hostname -s)"; echo "dir=$CUCK_SWARM_SSH"',
      {
        stdin: true,
      },
    );
    expect(prepared).not.toBeNull();
    if (prepared === null) return;
    expect(prepared.authorized).toEqual(['m_b']);
    const keys = await readFile(join(homeB, '.ssh/authorized_keys'), 'utf8');
    expect(keys).toMatch(
      /^expiry-time="\d{12}",no-agent-forwarding,no-X11-forwarding ssh-ed25519 \S+ cuck-swarm:\S+:\d+$/m,
    );
    const before = tunnelled;
    const ran = await onA(prepared.command, prepared.stdin);
    expect(ran.err).not.toMatch(/Permission denied|Host key verification failed/);
    expect(ran.out).toContain('hello-from-');
    expect(tunnelled).toBe(before + 1);
    const dir = /dir=(\S+)/.exec(ran.out)?.[1] ?? '';
    expect(dir).not.toBe('');
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(join(homeA, '.ssh'))).toBe(false);
    await prepared.cleanup();
    expect(await readFile(join(homeB, '.ssh/authorized_keys'), 'utf8')).not.toContain('cuck-swarm:');
    // Negative control: the same command after its lease ended is refused (no key on B, no token at the relay).
    const after = await onA(prepared.command, prepared.stdin);
    expect(after.out).not.toContain('hello-from-');
    expect(after.err).toMatch(/would not relay|Permission denied|Connection closed|kex_exchange/);
  }, 60_000);

  it('rsync to beta goes straight over the LAN when its address answers (no relay)', async () => {
    const service = await swarm();
    const list = machines('127.0.0.1');
    const src = join(base, 'src-a');
    await mkdir(join(src, 'sub'), { recursive: true });
    await mkdir(join(src, 'node_modules'), { recursive: true });
    await writeFile(join(src, 'sub', 'f.txt'), 'straight over the LAN\n');
    await writeFile(join(src, 'node_modules', 'x'), 'left out');
    const dest = join(rootB, 'copied');
    const command = directCopyScript('m_b', src, dest, ['node_modules']);
    // The address answers on B's port: the ProxyCommand dials it itself.
    const prepared = await service.prepare({ userId: 'u', serverAdmin: false }, list[0] as MachineView, list, command, {
      stdin: true,
    });
    expect(prepared?.authorized).toEqual(['m_b']);
    if (prepared === null) return;
    // B's sshd listens on its own port, which the authorize answer named.
    const before = tunnelled;
    const ran = await onA(prepared.command, prepared.stdin);
    expect(ran.code, ran.err).toBe(0);
    expect(ran.out).toMatch(/via=(rsync|tar)/);
    expect(tunnelled).toBe(before);
    expect(await readFile(join(dest, 'sub', 'f.txt'), 'utf8')).toBe('straight over the LAN\n');
    expect(existsSync(join(dest, 'node_modules'))).toBe(false);
    await prepared.cleanup();
    expect(await readFile(join(homeB, '.ssh/authorized_keys'), 'utf8')).not.toContain('cuck-swarm:');
  }, 60_000);
});
