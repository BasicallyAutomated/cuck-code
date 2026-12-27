/**
 * The warm-starts verify's checks (scripts/verify/warm-starts.ts): A3.18's warm starts and A2.8's remembered setup,
 * each proved from INSIDE real sandboxes on a real engine through the real runner, relay and egress proxy, and each
 * naming the mutant (./warm-mutants.ts) it must catch.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dispatch } from '../../../runner/src/dialback.ts';
import { parsePolicy, type EgressPolicy } from '../../../runner/src/egress/policy.ts';
import type { SandboxView } from '../../../runner/src/runner.ts';
import { parseRequest, type ProjectRef } from '../../../runner/src/vocabulary.ts';
import type { InstallResult, WarmStatus } from '../../../runner/src/warm/warm.ts';
import type { EgressFixture } from './egress-fixture.ts';
import { newProject } from './sandbox-fixture.ts';
import type { WarmRun, WarmVariant } from './warm-fixture.ts';
import { blindDevcontainer, bridgeBuild, keyIgnoringManifests, NeverHitWarm } from './warm-mutants.ts';

export interface CheckContext {
  readonly fixture: EgressFixture;
  readonly run: WarmRun;
  readonly mutant: boolean;
}

export interface Check {
  readonly id: string;
  readonly line: 'A3.18' | 'A2.8';
  readonly claim: string;
  readonly run: (ctx: CheckContext) => Promise<string>;
  readonly mutant: { readonly description: string; readonly variant: WarmVariant };
}

function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const show = (value: unknown) => JSON.stringify(value);
const registries = (): EgressPolicy => parsePolicy({ registries: true });

async function project(
  ctx: CheckContext,
  files: Readonly<Record<string, string>>,
): Promise<ProjectRef & { dir: string }> {
  const ref = await newProject(ctx.fixture.base);
  await write(ref.dir, files);
  return ref;
}

async function write(dir: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
}

function ensure(ctx: CheckContext, ref: ProjectRef, profile: string, egress?: EgressPolicy): Promise<SandboxView> {
  return ctx.run.runner.ensureSandbox(ref, profile, randomUUID(), egress);
}

/** The project's warm state, through the vocabulary (`warmStatus { wait: true }`). */
async function status(ctx: CheckContext, projectId: string): Promise<WarmStatus> {
  const answer = await dispatch(ctx.run.runner, { op: 'warmStatus', args: { projectId, wait: true } }, parseRequest);
  if (!answer.ok) throw new Error(`warmStatus: ${show(answer)}`);
  return answer.result as WarmStatus;
}

async function python(ctx: CheckContext, id: string, code: string): Promise<{ ok: boolean; out: string }> {
  const result = await ctx.run.runner.exec(id, ['python3', '-c', code], '/work', 60);
  return { ok: result.exitCode === 0, out: (result.stdout + result.stderr).trim().slice(-300) };
}

const hitOf = (view: SandboxView) => `${view.warm?.hit ?? 'none'} in ${String(view.warm?.ms ?? -1)} ms`;

export const CHECKS: readonly Check[] = [
  {
    id: 'warm-hit',
    line: 'A3.18',
    claim: 'the second start of a project hits its cached image (the start time and the hit recorded)',
    async run(ctx) {
      const ref = await project(ctx, { 'requirements.txt': 'six==1.16.0\n' });
      const first = await ensure(ctx, ref, 'python', registries());
      expect(first.warm?.hit === 'base', `first start: ${hitOf(first)}`);
      const cold = await python(ctx, first.sandboxId, 'import six');
      expect(!cold.ok, 'six importable from the base image (negative control)');
      const built = await status(ctx, ref.projectId);
      expect(built.state === 'ready' && built.lastBuild !== null, `build: ${show(built)}`);
      await ctx.run.runner.remove(first.sandboxId);
      const second = await ensure(ctx, ref, 'python', registries());
      expect(second.warm?.hit === 'exact', `second start: ${hitOf(second)}`);
      const after = await status(ctx, ref.projectId);
      expect(after.lastStart?.hit === 'exact', `recorded start: ${show(after.lastStart)}`);
      const warm = await python(ctx, second.sandboxId, 'import six; print(six.__version__)');
      expect(warm.ok && warm.out.endsWith('1.16.0'), `six from the warm image: ${warm.out}`);
      return `first start ${hitOf(first)} (six missing), build ${String(built.lastBuild.ms)} ms (${String(built.lastBuild.steps)} step), second start ${hitOf(second)}, six ${warm.out} from the image`;
    },
    mutant: { description: 'the cache is never read', variant: { WarmType: NeverHitWarm } },
  },
  {
    id: 'manifest-rebuild',
    line: 'A3.18',
    claim: 'a changed manifest rebuilds the image, and the stopped sandbox is remade from it on its next start',
    async run(ctx) {
      const ref = await project(ctx, { 'requirements.txt': 'six==1.16.0\n' });
      const first = await ensure(ctx, ref, 'python', registries());
      const one = await status(ctx, ref.projectId);
      expect(one.state === 'ready', `first build: ${show(one)}`);
      await ctx.run.runner.remove(first.sandboxId);
      const second = await ensure(ctx, ref, 'python', registries());
      expect(second.warm?.hit === 'exact', `start before the change: ${hitOf(second)}`);
      await write(ref.dir, { 'requirements.txt': 'six==1.16.0\nidna==3.7\n' });
      await ctx.run.runner.stop(second.sandboxId);
      const resumed = await ensure(ctx, ref, 'python', registries());
      expect(resumed.sandboxId === second.sandboxId, 'the stopped sandbox was not simply started again');
      const two = await status(ctx, ref.projectId);
      expect(
        two.state === 'ready' && two.key !== one.key,
        `no rebuild after the change: ${show({ one: one.key, two: two.key, state: two.state })}`,
      );
      await ctx.run.runner.stop(resumed.sandboxId);
      const remade = await ensure(ctx, ref, 'python', registries());
      expect(remade.sandboxId !== second.sandboxId, 'the sandbox was not remade from the rebuilt image');
      expect(remade.warm?.hit === 'exact' && remade.warm.key === two.key, `remade start: ${show(remade.warm)}`);
      const idna = await python(ctx, remade.sandboxId, 'import idna, six; print(idna.__version__)');
      expect(idna.ok, `idna missing after the rebuild: ${idna.out}`);
      return `key ${(one.key ?? '').slice(0, 12)} → ${two.key.slice(0, 12)} after requirements.txt changed; rebuilt in ${String(two.lastBuild?.ms)} ms; the stopped sandbox remade (${hitOf(remade)}), idna ${idna.out}`;
    },
    mutant: { description: 'the cache key ignores the manifests', variant: { warm: { key: keyIgnoringManifests } } },
  },
  {
    id: 'devcontainer',
    line: 'A3.18',
    claim: 'an imported .devcontainer is honoured (pinned image, env, onCreateCommand) and its ignored fields named',
    async run(ctx) {
      const ref = await project(ctx, {
        '.devcontainer/devcontainer.json': [
          '{',
          '  // a JSONC file, as VS Code writes it',
          `  "image": ${show(ctx.fixture.base.images.python)},`,
          '  "containerEnv": { "CC_DEV": "from-devcontainer", "PATH": "/nope" },',
          '  "onCreateCommand": "echo made-by-on-create > /opt/cc-made",',
          '  "postCreateCommand": "npm install",',
          '  "runArgs": ["--privileged"],',
          '}',
        ].join('\n'),
      });
      // The profile's own image is Node: python3 can only come from the devcontainer's image.
      const first = await ensure(ctx, ref, 'node', registries());
      const built = await status(ctx, ref.projectId);
      expect(built.state === 'ready', `build: ${show(built)}`);
      await ctx.run.runner.remove(first.sandboxId);
      const second = await ensure(ctx, ref, 'node', registries());
      expect(second.warm?.hit === 'exact', `second start: ${hitOf(second)}`);
      const probe = await ctx.run.runner.exec(
        second.sandboxId,
        ['/bin/sh', '-c', 'python3 --version && cat /opt/cc-made && echo "env=$CC_DEV" && echo "path=$PATH"'],
        '/work',
        30,
      );
      const out = probe.stdout.trim();
      expect(
        probe.exitCode === 0 && out.startsWith('Python 3.12'),
        `not the devcontainer's image: ${out} ${probe.stderr}`,
      );
      expect(out.includes('made-by-on-create'), `onCreateCommand did not run: ${out}`);
      expect(out.includes('env=from-devcontainer'), `containerEnv not honoured: ${out}`);
      expect(!out.includes('/nope'), 'a reserved variable (PATH) was taken from the devcontainer');
      const ignored = built.devcontainer?.ignored.map((entry) => entry.field) ?? [];
      expect(ignored.includes('postCreateCommand') && ignored.includes('runArgs'), `ignored: ${show(ignored)}`);
      return `honoured ${show(built.devcontainer?.honoured)}, ignored ${show(ignored)}; in the sandbox: ${out.split('\n').join(' | ')}`;
    },
    mutant: { description: 'the devcontainer is never read', variant: { warm: { devcontainer: blindDevcontainer } } },
  },
  {
    id: 'live-install',
    line: 'A2.8',
    claim:
      'a live pip install in a RUNNING sandbox goes through the proxy and lands, is remembered, and the project image is rebuilt through the proxy only',
    async run(ctx) {
      const ref = await project(ctx, {});
      const view = await ensure(ctx, ref, 'python', registries());
      const answer = await dispatch(
        ctx.run.runner,
        { op: 'install', args: { sandboxId: view.sandboxId, step: { manager: 'pip', packages: ['six==1.16.0'] } } },
        parseRequest,
      );
      expect(answer.ok, `install: ${show(answer)}`);
      const result = answer.result as InstallResult;
      expect(result.landed === 'sandbox' && result.exitCode === 0, `install: ${show(result)}`);
      const live = await python(ctx, view.sandboxId, 'import six; print(six.__file__)');
      expect(live.ok, `six not importable in the running sandbox: ${live.out}`);
      expect(result.remembered, `not remembered: ${show(result.status)}`);
      expect(
        result.status.setup.some((step) => step.manager === 'pip' && step.packages.includes('six==1.16.0')),
        `setup: ${show(result.status.setup)}`,
      );
      const build = result.status.lastBuild;
      expect(build !== null, 'no build');
      // The build's own window (the runner's clock, which also stamps the proxy's lines): the live pip's requests
      // all started before it.
      const buildStart = Date.parse(build.at) - build.ms;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const during = ctx.run.log.filter(
        (entry) => Date.parse(entry.startedAt) >= buildStart && entry.decision === 'allowed' && entry.bytesDown > 0,
      );
      const hosts = [...new Set(during.map((entry) => entry.host))];
      expect(
        hosts.includes('files.pythonhosted.org'),
        `the build's downloads are not in the proxy log: ${show(hosts)}`,
      );
      await ctx.run.runner.remove(view.sandboxId);
      // Network OFF this time: the warm image still applies (its key has no network mode), and six needs no download.
      const offline = await ensure(ctx, ref, 'python');
      const inspect = await ctx.fixture.base.engine.inspect(offline.sandboxId);
      expect(inspect?.HostConfig.NetworkMode === 'none', `network: ${String(inspect?.HostConfig.NetworkMode)}`);
      expect(offline.warm?.hit === 'exact', `offline start: ${hitOf(offline)}`);
      const fromImage = await python(ctx, offline.sandboxId, 'import six; print(six.__file__)');
      expect(fromImage.ok && fromImage.out.startsWith('/usr/local/lib/'), `six not in the image: ${fromImage.out}`);
      return `pip six==1.16.0 in the running sandbox (${live.out}); remembered ${show(result.status.setup)}; rebuilt in ${String(build.ms)} ms with ${String(during.length)} proxied downloads from ${show(hosts)}; a new sandbox with NetworkMode none (${hitOf(offline)}) imports ${fromImage.out}`;
    },
    mutant: {
      description: 'the warm build gets a direct bridge network and no proxy',
      variant: { warm: { build: bridgeBuild } },
    },
  },
];
