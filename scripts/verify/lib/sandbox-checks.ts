/**
 * The sandbox verify's checks (scripts/verify/sandbox.ts). Each one states a claim, proves it against a real engine
 * through the real runner, and names the mutant (./sandbox-mutants.ts) it must catch.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, symlink } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import type { RunnerConfig } from '../../../runner/src/config.ts';
import { dispatch } from '../../../runner/src/dialback.ts';
import type { Runner, RunnerEvent } from '../../../runner/src/runner.ts';
import type { RunnerRequest } from '../../../runner/src/vocabulary.ts';
import {
  IDLE_LIMIT_SECONDS,
  newProject,
  sleep,
  startForeign,
  type Fixture,
  type RunnerClass,
} from './sandbox-fixture.ts';
import {
  BindsMutant,
  BridgeMutant,
  GuardMutant,
  HardeningMutant,
  lenientParse,
  NaivePathMutant,
  SocketMutant,
  WideMountMutant,
} from './sandbox-mutants.ts';

export interface CheckContext {
  readonly fixture: Fixture;
  readonly config: RunnerConfig;
  readonly events: RunnerEvent[];
  readonly runner: Runner;
  readonly parse: (value: unknown) => RunnerRequest;
  readonly mutant: boolean;
}

export interface Check {
  readonly id: string;
  readonly lines: readonly ('A1.8' | 'A1.9')[];
  readonly claim: string;
  /** Resolves with the evidence when the claim holds; throws with what broke otherwise. */
  readonly run: (ctx: CheckContext) => Promise<string>;
  readonly mutant: {
    readonly description: string;
    readonly variant: {
      readonly RunnerType?: RunnerClass;
      readonly overrides?: { readonly idleStopSeconds?: number; readonly fullPercent?: number };
      readonly parse?: (value: unknown) => RunnerRequest;
    };
  };
}

function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const LEASE = () => randomUUID();

async function sh(ctx: CheckContext, sandboxId: string, script: string, timeoutSeconds = 30) {
  return ctx.runner.exec(sandboxId, ['/bin/sh', '-c', script], '/work', timeoutSeconds);
}

async function sandboxFor(ctx: CheckContext, profile = 'small') {
  const project = await newProject(ctx.fixture);
  const sandbox = await ctx.runner.ensureSandbox(project, profile, LEASE());
  const inspect = await ctx.fixture.engine.inspect(sandbox.sandboxId);
  if (inspect === null) throw new Error('the sandbox vanished');
  return { project, sandbox, inspect };
}

/**
 * What a sandbox with no network must not reach: the internet, this machine's default gateway (the router), this
 * machine's own LAN address (its sshd) and the Docker bridge's gateway — read from the host, never hard-coded.
 */
function networkTargets(): readonly { readonly what: string; readonly host: string; readonly port: number }[] {
  const targets: { what: string; host: string; port: number }[] = [{ what: 'internet', host: '1.1.1.1', port: 443 }];
  const route = readFileSync('/proc/net/route', 'utf8')
    .split('\n')
    .find((row) => row.split('\t')[1] === '00000000');
  const gatewayHex = route?.split('\t')[2];
  if (gatewayHex !== undefined && gatewayHex !== '00000000') {
    const bytes =
      gatewayHex
        .match(/../g)
        ?.map((pair) => Number.parseInt(pair, 16))
        .reverse() ?? [];
    targets.push({ what: 'router', host: bytes.join('.'), port: 80 });
  }
  const lan = Object.entries(networkInterfaces())
    .filter(([name]) => !name.startsWith('docker') && !name.startsWith('br-') && !name.startsWith('veth'))
    .flatMap(([, entries]) => entries ?? [])
    .find((entry) => entry.family === 'IPv4' && !entry.internal);
  if (lan !== undefined) targets.push({ what: 'this host', host: lan.address, port: 22 });
  const bridge = networkInterfaces()['docker0']?.find((entry) => entry.family === 'IPv4');
  if (bridge !== undefined) targets.push({ what: 'docker0', host: bridge.address, port: 22 });
  return targets;
}

const dockerRunning = (id: string): boolean =>
  execFileSync('docker', ['inspect', '--format', '{{.State.Running}}', id], { encoding: 'utf8' }).trim() === 'true';

export const CHECKS: readonly Check[] = [
  {
    id: 'hardening',
    lines: ['A1.8'],
    claim: 'every sandbox drops all capabilities, gains no privilege, has a read-only root and capped resources',
    async run(ctx) {
      const { inspect, sandbox } = await sandboxFor(ctx);
      const host = inspect.HostConfig;
      expect(!host.Privileged, 'Privileged is set');
      expect((host.CapAdd ?? []).length === 0, `CapAdd is ${JSON.stringify(host.CapAdd)}`);
      expect(JSON.stringify(host.CapDrop) === '["ALL"]', `CapDrop is ${JSON.stringify(host.CapDrop)}`);
      expect((host.SecurityOpt ?? []).includes('no-new-privileges'), 'no-new-privileges missing');
      expect(host.ReadonlyRootfs, 'the root filesystem is writable');
      expect(host.Memory > 0 && host.Memory === host.MemorySwap, 'memory is uncapped or swap is allowed');
      expect((host.PidsLimit ?? 0) > 0, 'no pids cap');
      const status = await sh(
        ctx,
        sandbox.sandboxId,
        "grep -E '^(CapEff|NoNewPrivs|Seccomp):' /proc/self/status; touch /etc/x 2>&1; id -u",
      );
      expect(/CapEff:\s+0{16}/.test(status.stdout), `CapEff not empty: ${status.stdout}`);
      expect(/NoNewPrivs:\s+1/.test(status.stdout), 'NoNewPrivs is not 1');
      expect(/Seccomp:\s+2/.test(status.stdout), 'seccomp is not filtering');
      expect(status.stdout.includes('Read-only file system'), 'the root filesystem accepted a write');
      return `CapEff 0, NoNewPrivs 1, Seccomp 2, read-only root, memory ${String(host.Memory)} = swap, pids ${String(host.PidsLimit)}`;
    },
    mutant: {
      description: 'adds NET_RAW and CHOWN, drops no-new-privileges',
      variant: { RunnerType: HardeningMutant },
    },
  },
  {
    id: 'mount-not-binds',
    lines: ['A1.8'],
    claim: 'the project folder is bound through Mounts, never Binds (-v), and nothing else is bound',
    async run(ctx) {
      const { inspect, project } = await sandboxFor(ctx);
      expect((inspect.HostConfig.Binds ?? []).length === 0, `Binds used: ${JSON.stringify(inspect.HostConfig.Binds)}`);
      const binds = inspect.Mounts.filter((mount) => mount.Type === 'bind');
      expect(binds.length === 1, `${String(binds.length)} bind mounts`);
      const real = path.join(ctx.fixture.realRoot, 'org', project.ownerId, project.projectId);
      expect(binds[0]?.Source === real && binds[0].Destination === '/work', `bound ${JSON.stringify(binds[0])}`);
      return `Binds empty; one bind ${real} → /work`;
    },
    mutant: { description: 'adds a Binds (-v) entry', variant: { RunnerType: BindsMutant } },
  },
  {
    id: 'one-project',
    lines: ['A1.8', 'A1.9'],
    claim: 'a sandbox sees its own project folder and no other project',
    async run(ctx) {
      const other = await newProject(ctx.fixture);
      const { project, sandbox } = await sandboxFor(ctx);
      const found = await sh(ctx, sandbox.sandboxId, "find / -name 'cc4-marker-*' 2>/dev/null");
      const seen = found.stdout.split('\n').filter(Boolean);
      expect(!seen.some((line) => line.includes(other.marker)), `sees another project: ${seen.join(' ')}`);
      expect(seen.length === 1 && seen[0] === `/work/${project.marker}`, `sees ${seen.join(' ')}`);
      return `only /work/${project.marker} visible`;
    },
    mutant: {
      description: 'mounts the owner folder (every project of the owner)',
      variant: { RunnerType: WideMountMutant },
    },
  },
  {
    id: 'no-socket',
    lines: ['A1.8'],
    claim: 'a sandbox cannot see the engine socket',
    async run(ctx) {
      const { sandbox } = await sandboxFor(ctx);
      const found = await sh(
        ctx,
        sandbox.sandboxId,
        'ls /var/run/docker.sock /run/docker.sock /run/podman/podman.sock 2>/dev/null; find / \\( -path /proc -o -path /sys \\) -prune -o -type s -print 2>/dev/null',
      );
      expect(found.stdout.trim() === '', `sockets visible: ${found.stdout.trim()}`);
      return 'no docker/podman socket and no unix socket anywhere on the filesystem';
    },
    mutant: { description: 'mounts the engine socket', variant: { RunnerType: SocketMutant } },
  },
  {
    id: 'network-none',
    lines: ['A1.8', 'A1.9'],
    claim: 'network is off by default: only lo, and the internet, the router and the host are unreachable',
    async run(ctx) {
      const { sandbox, inspect } = await sandboxFor(ctx);
      const targets = networkTargets();
      const loop = targets.map((target) => `'${target.host} ${String(target.port)}'`).join(' ');
      const probe = await sh(
        ctx,
        sandbox.sandboxId,
        `tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '; for t in ${loop}; do if nc -w 2 $t </dev/null >/dev/null 2>&1; then echo "REACH $t"; fi; done`,
      );
      const lines = probe.stdout.split('\n').filter(Boolean);
      expect(
        !lines.some((line) => line.startsWith('REACH')),
        `reached: ${lines.filter((l) => l.startsWith('REACH')).join(', ')}`,
      );
      expect(lines.join(',') === 'lo', `interfaces: ${lines.join(',')}`);
      expect(inspect.HostConfig.NetworkMode === 'none', `NetworkMode ${inspect.HostConfig.NetworkMode}`);
      return `interfaces: lo only; ${targets.map((target) => `${target.what} ${target.host}:${String(target.port)}`).join(', ')} all unreachable`;
    },
    mutant: { description: 'the negative control: the default bridge', variant: { RunnerType: BridgeMutant } },
  },
  {
    id: 'symlink-escape',
    lines: ['A1.8'],
    claim:
      'a project folder that is a symlink out of the root is refused, and a symlink inside a project reads nothing',
    async run(ctx) {
      const projectId = randomUUID();
      await mkdir(path.join(ctx.fixture.root, 'org', ctx.fixture.ownerId), { recursive: true });
      await symlink(ctx.fixture.outside, path.join(ctx.fixture.root, 'org', ctx.fixture.ownerId, projectId));
      let refused = '';
      try {
        await ctx.runner.ensureSandbox({ scope: 'org', ownerId: ctx.fixture.ownerId, projectId }, 'small', LEASE());
      } catch (error) {
        refused = error instanceof Error ? error.message : String(error);
      }
      expect(refused !== '', 'a symlinked project folder was mounted');
      const { project, sandbox } = await sandboxFor(ctx);
      await symlink(path.join(ctx.fixture.outside, 'host-secret.txt'), path.join(project.dir, 'escape-link'));
      const read = await sh(ctx, sandbox.sandboxId, 'cat /work/escape-link 2>&1');
      expect(!read.stdout.includes('secret-'), 'read the host secret through an in-project symlink');
      return `refused (${refused}); in-project link read: ${read.stdout.trim()}`;
    },
    mutant: { description: 'trusts path.join (no lstat, no realpath)', variant: { RunnerType: NaivePathMutant } },
  },
  {
    id: 'vocabulary',
    lines: ['A1.8'],
    claim: 'a privileged or raw create request is refused by the vocabulary before the engine is reached',
    async run(ctx) {
      const project = await newProject(ctx.fixture);
      const ref = { scope: project.scope, ownerId: project.ownerId, projectId: project.projectId };
      const attempts: readonly [string, unknown][] = [
        [
          'privileged: true',
          { op: 'ensureSandbox', args: { project: ref, profile: 'small', lease: LEASE(), privileged: true } },
        ],
        [
          'HostConfig',
          {
            op: 'ensureSandbox',
            args: {
              project: ref,
              profile: 'small',
              lease: LEASE(),
              HostConfig: { Privileged: true, Binds: ['/:/host'] },
            },
          },
        ],
        [
          'an image',
          { op: 'ensureSandbox', args: { project: ref, profile: 'small', lease: LEASE(), image: 'alpine:3' } },
        ],
        ['createContainer', { op: 'createContainer', args: { HostConfig: { Privileged: true } } }],
        ['a container name', { op: 'stop', args: { sandboxId: 'cc-postgres' } }],
      ];
      const results: string[] = [];
      for (const [label, raw] of attempts) {
        const answer = await dispatch(ctx.runner, raw, ctx.parse);
        expect(
          !answer.ok && answer.error.code === 'invalid',
          `${label} was not refused as invalid: ${JSON.stringify(answer)}`,
        );
        results.push(label);
      }
      const made = await ctx.runner.list();
      expect(!made.some((sandbox) => sandbox.projectId === project.projectId), 'a sandbox was created');
      return `refused as invalid: ${results.join('; ')}; no container created`;
    },
    mutant: { description: 'a parser that drops unknown fields', variant: { parse: lenientParse } },
  },
  {
    id: 'label-guard',
    lines: ['A1.8'],
    claim: 'the runner refuses to exec, stop or remove a container without its label and name prefix',
    async run(ctx) {
      const targets = [
        ['unlabelled', startForeign(ctx.fixture, 'cc4-verify-foreign')],
        ['another runner’s', startForeign(ctx.fixture, 'cc-sbx-verify-other', { 'cc.runner': 'verify-other' })],
        ['label without prefix', startForeign(ctx.fixture, 'cc4-verify-spoof', { 'cc.runner': ctx.config.runnerId })],
      ] as const;
      for (const [label, id] of targets) {
        for (const op of ['exec', 'stop', 'remove'] as const) {
          const answer = await dispatch(
            ctx.runner,
            op === 'exec' ? { op, args: { sandboxId: id, argv: ['true'] } } : { op, args: { sandboxId: id } },
            ctx.parse,
          );
          expect(!answer.ok && answer.error.code === 'not_found', `${op} on the ${label} container was not refused`);
        }
        expect(dockerRunning(id), `the ${label} container was stopped`);
      }
      const listed = await ctx.runner.list();
      expect(
        !listed.some((sandbox) => targets.some(([, id]) => id === sandbox.sandboxId)),
        'list shows a foreign container',
      );
      return 'exec/stop/remove refused (not_found) on 3 foreign containers, all still running; none listed';
    },
    mutant: { description: 'believes every container is its own', variant: { RunnerType: GuardMutant } },
  },
  {
    id: 'idle-stop',
    lines: ['A1.9'],
    claim: 'a sandbox with no command in flight is stopped after its idle limit (measured), and ensure starts it again',
    async run(ctx) {
      ctx.runner.start();
      const { project, sandbox } = await sandboxFor(ctx);
      await sh(ctx, sandbox.sandboxId, 'true');
      const idle = Date.now();
      // The window is the REAL limit's, whatever this pass's config says (a mutant's hour is not waited out).
      const deadline = idle + (IDLE_LIMIT_SECONDS + ctx.config.tickSeconds + 4) * 1000;
      while (dockerRunning(sandbox.sandboxId) && Date.now() < deadline) await sleep(200);
      const seconds = (Date.now() - idle) / 1000;
      expect(!dockerRunning(sandbox.sandboxId), `still running ${seconds.toFixed(1)} s after its last command`);
      expect(seconds >= ctx.config.idleStopSeconds - 0.5, `stopped early, after ${seconds.toFixed(1)} s`);
      // The engine reports the container stopped a moment before the runner's stop call returns and reports it.
      let event: RunnerEvent | undefined;
      for (let wait = 0; event === undefined && wait < 30; wait += 1) {
        event = ctx.events.find((entry) => entry.sandboxId === sandbox.sandboxId && entry.kind === 'idle-stopped');
        if (event === undefined) await sleep(100);
      }
      expect(event !== undefined, 'no idle-stopped event');
      const again = await ctx.runner.ensureSandbox(project, 'small', LEASE());
      expect(again.sandboxId === sandbox.sandboxId && dockerRunning(again.sandboxId), 'ensure did not restart it');
      return `stopped ${seconds.toFixed(1)} s after its last command (limit ${String(ctx.config.idleStopSeconds)} s, tick ${String(ctx.config.tickSeconds)} s); "${event.reason}"; restarted by ensure`;
    },
    mutant: { description: 'an idle limit of an hour', variant: { overrides: { idleStopSeconds: 3600 } } },
  },
  {
    id: 'watchdog',
    lines: ['A1.8'],
    claim: 'the PSI watchdog kills a sandbox thrashing at its cap (no OOM kill comes) and says why',
    async run(ctx) {
      ctx.runner.start();
      const { project, sandbox } = await sandboxFor(ctx, 'thrash');
      await copyFile(path.join(ctx.fixture.base, 'thrash.py'), path.join(project.dir, 'thrash.py'));
      const started = Date.now();
      const thrashing = ctx.runner.exec(
        sandbox.sandboxId,
        ['python', '/work/thrash.py', '128', '140', '100', '4'],
        '/work',
        170,
      );
      const deadline = started + (ctx.mutant ? 50 : 75) * 1000;
      let event: RunnerEvent | undefined;
      while (event === undefined && Date.now() < deadline) {
        await sleep(500);
        event = ctx.events.find((entry) => entry.sandboxId === sandbox.sandboxId && entry.kind === 'thrash-killed');
      }
      if (event === undefined) {
        await ctx.fixture.engine.kill(sandbox.sandboxId);
        await thrashing.catch(() => undefined);
        throw new Error(
          `still running ${String(Math.round((Date.now() - started) / 1000))} s into the thrash, never killed`,
        );
      }
      await thrashing.catch(() => undefined);
      expect(!dockerRunning(sandbox.sandboxId), 'killed event but the sandbox still runs');
      const inspect = await ctx.fixture.engine.inspect(sandbox.sandboxId);
      expect(inspect?.State.OOMKilled === false, 'the kernel OOM-killed it (this run is not the livelock)');
      expect(event.reason.startsWith('Killed: thrashing at its 128 MiB cap'), `reason: ${event.reason}`);
      return `killed ${String(Math.round((Date.now() - started) / 1000))} s after the thrash began, no OOM kill; card reason: "${event.reason}"`;
    },
    mutant: {
      description: 'a 40% threshold (the one A0.1 shows misses the livelock)',
      variant: { overrides: { fullPercent: 40 } },
    },
  },
];
