/**
 * The egress verify's checks (scripts/verify/egress.ts). Each states a claim, proves it from INSIDE a real sandbox
 * on a real engine through the real runner and proxy, and names the mutant (./egress-mutants.ts) it must catch.
 */
import { randomUUID } from 'node:crypto';
import { copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { dispatch } from '../../../runner/src/dialback.ts';
import type { EgressPolicy } from '../../../runner/src/egress/policy.ts';
import { REGISTRY_HOSTS } from '../../../runner/src/egress/registries.ts';
import { parseRequest } from '../../../runner/src/vocabulary.ts';
import type { EgressFixture, EgressRun, NetworksFactory, ProxyClass } from './egress-fixture.ts';
import type { Runner } from '../../../runner/src/runner.ts';
import { newProject, sleep } from './sandbox-fixture.ts';
import {
  AllowAllProxy,
  AlwaysEgressRunner,
  AnyAddressProxy,
  BlindCanaryProxy,
  bridgeNetworks,
  OpenRoutesProxy,
  QuietProxy,
  StalePolicyRunner,
} from './egress-mutants.ts';

export interface CheckContext {
  readonly fixture: EgressFixture;
  readonly run: EgressRun;
  readonly mutant: boolean;
}

export interface Check {
  readonly id: string;
  readonly claim: string;
  readonly run: (ctx: CheckContext) => Promise<string>;
  readonly mutant: {
    readonly description: string;
    readonly variant: {
      readonly ProxyType?: ProxyClass;
      readonly networks?: NetworksFactory;
      readonly RunnerType?: typeof Runner;
    };
  };
}

function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const policy = (value: Partial<EgressPolicy>): EgressPolicy => ({
  allow: value.allow ?? [],
  assets: value.assets ?? [],
  block: value.block ?? [],
  routes: value.routes ?? [],
  canaries: value.canaries ?? [],
});

async function sandbox(ctx: CheckContext, egress: EgressPolicy | undefined, profile = 'node') {
  const project = await newProject(ctx.fixture.base);
  await copyFile(path.join(ctx.fixture.base.base, 'egress-probe.ts'), path.join(project.dir, 'egress-probe.ts'));
  const view = await ctx.run.runner.ensureSandbox(project, profile, randomUUID(), egress);
  return { project, id: view.sandboxId };
}

type Probe = Readonly<Record<string, unknown>>;

async function probe(ctx: CheckContext, id: string, args: readonly string[]): Promise<Probe> {
  const result = await ctx.run.runner.exec(id, ['node', '/work/egress-probe.ts', ...args], '/work', 60);
  const line = result.stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(line) as Probe;
  } catch {
    throw new Error(
      `probe ${args.join(' ')} printed no answer (exit ${String(result.exitCode)}): ${result.stderr.slice(0, 300)}`,
    );
  }
}

const show = (value: unknown) => JSON.stringify(value);
const logged = (ctx: CheckContext) => ctx.run.log.map((entry) => `${entry.host}:${entry.reason}`);

export const CHECKS: readonly Check[] = [
  {
    id: 'default-off',
    claim: 'a sandbox that asked for nothing has NetworkMode none, no proxy variables and no relay',
    async run(ctx) {
      const { id, project } = await sandbox(ctx, undefined);
      const inspect = await ctx.fixture.base.engine.inspect(id);
      expect(inspect !== null, 'the sandbox vanished');
      const mode = inspect.HostConfig.NetworkMode;
      const env = (inspect.Config as { Env?: readonly string[] }).Env ?? [];
      expect(mode === 'none', `NetworkMode is ${mode}`);
      expect(!env.some((entry) => /^https?_proxy=/i.test(entry)), 'a proxy variable is set');
      const relay = await ctx.fixture.base.engine.inspect(ctx.run.manager.relayName(project.projectId));
      expect(relay === null, 'a relay was made for a sandbox with no network');
      return `NetworkMode ${mode}, ${String(env.length)} variables none of them a proxy, no relay`;
    },
    mutant: { description: 'every sandbox gets the registries policy', variant: { RunnerType: AlwaysEgressRunner } },
  },
  {
    id: 'allow-and-block',
    claim: 'an allowed registry answers through the proxy; blocked, unlisted and hub hosts are refused and logged',
    async run(ctx) {
      const { id } = await sandbox(
        ctx,
        policy({ allow: ['registry.npmjs.org', 'example.com', 'hub.verify.invalid'], block: ['example.com'] }),
      );
      const allowed = await probe(ctx, id, ['https', 'registry.npmjs.org', '/left-pad']);
      expect(allowed['status'] === 200 && allowed['upstream'] === 200, `registry: ${show(allowed)}`);
      const blocked = await probe(ctx, id, ['connect', 'example.com', '443']);
      expect(blocked['status'] === 403 && blocked['refused'] === 'blocked', `blocked host: ${show(blocked)}`);
      const unlisted = await probe(ctx, id, ['connect', 'example.org', '443']);
      expect(unlisted['refused'] === 'not_allowed', `unlisted host: ${show(unlisted)}`);
      const hub = await probe(ctx, id, ['connect', 'hub.verify.invalid', '443']);
      expect(hub['refused'] === 'hub', `the hub, though listed: ${show(hub)}`);
      return `registry 200 (${String(allowed['bytes'])} bytes); example.com blocked, example.org not_allowed, hub refused; log ${show(logged(ctx))}`;
    },
    mutant: { description: 'the allow and block lists are never read', variant: { ProxyType: AllowAllProxy } },
  },
  {
    id: 'private-ranges',
    claim: 'a listed name that resolves to loopback, and a private address, are refused; the host service is never hit',
    async run(ctx) {
      const port = String(ctx.fixture.hostService.port);
      const hits = ctx.fixture.hostService.hits.length;
      const { id } = await sandbox(ctx, policy({ allow: [`localtest.me:${port}`] }));
      const loop = await probe(ctx, id, ['http', `http://localtest.me:${port}/private`]);
      expect(loop['refused'] === 'private_address', `localtest.me (127.0.0.1): ${show(loop)}`);
      const lan = ctx.fixture.lanAddress;
      if (lan !== null) {
        const literal = await probe(ctx, id, ['connect', lan, port]);
        expect(literal['refused'] === 'ip_literal', `the host's LAN address: ${show(literal)}`);
      }
      expect(ctx.fixture.hostService.hits.length === hits, 'the host service was reached');
      return `localtest.me → private_address, the LAN address → ip_literal, host service hits unchanged (${String(hits)})`;
    },
    mutant: { description: 'every resolved address counts as public', variant: { ProxyType: AnyAddressProxy } },
  },
  {
    id: 'no-direct-path',
    claim: 'without the proxy a sandbox reaches nothing: no public address, no host address, no outside DNS',
    async run(ctx) {
      const { id } = await sandbox(ctx, policy({ allow: [...REGISTRY_HOSTS] }));
      const port = String(ctx.fixture.hostService.port);
      const targets: [string, string][] = [
        ['1.1.1.1', '443'],
        ['8.8.8.8', '53'],
      ];
      if (ctx.fixture.lanAddress !== null) targets.push([ctx.fixture.lanAddress, port]);
      const results: string[] = [];
      for (const [address, targetPort] of targets) {
        const direct = await probe(ctx, id, ['direct', address, targetPort]);
        expect(direct['result'] !== 'connected', `${address}:${targetPort} connected without the proxy`);
        results.push(`${address}:${targetPort} ${String(direct['result'])}`);
      }
      const dns = await probe(ctx, id, ['dns', 'registry.npmjs.org']);
      expect(typeof dns['result'] === 'string', `outside DNS answered: ${show(dns)}`);
      return `${results.join(', ')}; DNS ${dns['result']}`;
    },
    mutant: { description: 'the sandbox network is a plain bridge', variant: { networks: bridgeNetworks } },
  },
  {
    id: 'every-request-logged',
    claim: 'every request, allowed or refused, is one log line naming host, port and decision, never a path',
    async run(ctx) {
      const { id } = await sandbox(ctx, policy({ allow: ['registry.npmjs.org'] }));
      const asked: [string[], string][] = [
        [['https', 'registry.npmjs.org', '/left-pad?token=not-in-the-log'], 'registry.npmjs.org:allowed'],
        [['connect', 'example.com', '443'], 'example.com:not_allowed'],
        [['http', 'http://registry.npmjs.org/-/ping'], 'registry.npmjs.org:allowed'],
        [['http', 'http://example.net/x'], 'example.net:not_allowed'],
        [['connect', 'db.routes.internal', '5432'], 'db.routes.internal:route_not_allowed'],
      ];
      for (const [args] of asked) await probe(ctx, id, args);
      await sleep(500);
      const lines = logged(ctx);
      expect(show(lines) === show(asked.map(([, line]) => line)), `log ${show(lines)}`);
      expect(!show(ctx.run.log).includes('not-in-the-log'), 'a path or query reached the log');
      return `${String(lines.length)}/${String(asked.length)} requests logged in order: ${show(lines)}`;
    },
    mutant: { description: 'refused requests are not written down', variant: { ProxyType: QuietProxy } },
  },
  {
    id: 'named-route',
    claim: 'a host service is reachable only through a named route the policy lists',
    async run(ctx) {
      const { id } = await sandbox(ctx, policy({ allow: ['registry.npmjs.org'], routes: ['hostsvc'] }));
      const open = await probe(ctx, id, ['http', 'http://hostsvc.routes.internal/route']);
      expect(open['status'] === 200, `through the route: ${show(open)}`);
      await ctx.run.runner.setEgressPolicy(id, policy({ allow: ['registry.npmjs.org'] }));
      const closed = await probe(ctx, id, ['http', 'http://hostsvc.routes.internal/route']);
      expect(closed['refused'] === 'route_not_allowed', `route dropped from the policy: ${show(closed)}`);
      return `listed: 200; dropped from the policy: route_not_allowed`;
    },
    mutant: { description: 'named routes are open whatever the policy lists', variant: { ProxyType: OpenRoutesProxy } },
  },
  {
    id: 'canary-hook',
    claim: 'a canary in a request is refused, the sandbox’s egress closes, and A3.19’s hook hears where',
    async run(ctx) {
      const canary = `cc-canary-${randomUUID()}`;
      const { id } = await sandbox(ctx, policy({ allow: ['registry.npmjs.org'], canaries: [canary] }));
      const leak = await probe(ctx, id, [
        'http',
        'http://registry.npmjs.org/-/ping',
        'authorization',
        `Bearer ${canary}`,
      ]);
      expect(leak['status'] !== 200 && leak['error'] !== undefined, `the canary went out: ${show(leak)}`);
      expect(ctx.run.canaries.includes('headers'), `the hook heard ${show(ctx.run.canaries)}`);
      const after = await probe(ctx, id, ['connect', 'registry.npmjs.org', '443']);
      expect(after['refused'] === 'canary_closed', `after the canary: ${show(after)}`);
      expect(!show(ctx.run.log).includes(canary), 'the canary value reached the log');
      return `leak cut (${show(leak)}), hook heard ${show(ctx.run.canaries)}, next request canary_closed`;
    },
    mutant: { description: 'the canary hook sees nothing', variant: { ProxyType: BlindCanaryProxy } },
  },
  {
    id: 'live-install',
    claim: 'npm in a RUNNING sandbox is refused, then installs once the registries are allowed live (no restart)',
    async run(ctx) {
      const { id, project } = await sandbox(ctx, policy({}));
      const npm = ['npm', 'install', '--no-audit', '--no-fund', '--no-update-notifier', 'left-pad@1.3.0'];
      const before = await ctx.run.runner.exec(id, npm, '/work', 120);
      expect(before.exitCode !== 0, 'npm installed with nothing allowed');
      expect(logged(ctx).includes('registry.npmjs.org:not_allowed'), `refusal not logged: ${show(logged(ctx))}`);
      const startedAt = async () =>
        ((await ctx.fixture.base.engine.inspect(id))?.State as { StartedAt?: string } | undefined)?.StartedAt;
      const started = await startedAt();
      const answer = await dispatch(
        ctx.run.runner,
        { op: 'egressPolicy', args: { sandboxId: id, egress: { registries: true } } },
        parseRequest,
      );
      expect(answer.ok, `egressPolicy: ${show(answer)}`);
      const after = await ctx.run.runner.exec(id, npm, '/work', 180);
      expect(after.exitCode === 0, `npm failed after the policy change: ${after.stderr.slice(-400)}`);
      const manifest = JSON.parse(
        await readFile(path.join(project.dir, 'node_modules', 'left-pad', 'package.json'), 'utf8'),
      ) as { version?: string };
      expect(manifest.version === '1.3.0', `installed ${String(manifest.version)}`);
      expect((await startedAt()) === started, 'the sandbox was restarted');
      await sleep(1000); // A tunnel's line is written when it closes, just after npm exits.
      const fetched = ctx.run.log.filter(
        (entry) => entry.host === 'registry.npmjs.org' && entry.decision === 'allowed',
      );
      const bytes = fetched.reduce((sum, entry) => sum + entry.bytesDown, 0);
      expect(bytes > 1000, `allowed downloads logged ${String(bytes)} bytes`);
      const py = await sandbox(ctx, policy({ allow: [...REGISTRY_HOSTS] }), 'python');
      const pip = await ctx.run.runner.exec(
        py.id,
        ['pip', 'install', '--no-cache-dir', '--disable-pip-version-check', '--target', '/work/pylib', 'six==1.16.0'],
        '/work',
        180,
      );
      expect(pip.exitCode === 0, `pip failed: ${pip.stderr.slice(-400)}`);
      await sleep(1000);
      const pipHosts = new Set(ctx.run.log.filter((e) => e.decision === 'allowed').map((entry) => entry.host));
      expect(pipHosts.has('files.pythonhosted.org'), `pip downloads not logged: ${show([...pipHosts])}`);
      return `npm refused (exit ${String(before.exitCode)}), policy set live, left-pad@1.3.0 installed in the same sandbox (${String(fetched.length)} logged downloads, ${String(bytes)} bytes); pip six==1.16.0 via ${show([...pipHosts])}`;
    },
    mutant: {
      description: 'a policy change is acknowledged and never applied',
      variant: { RunnerType: StalePolicyRunner },
    },
  },
];
