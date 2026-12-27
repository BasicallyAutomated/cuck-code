/**
 * Warm starts (A3.18) and the remembered setup (A2.8): each project's sandbox image is cached, rebuilt when its
 * manifests (or devcontainer, or remembered setup) change, and a new sandbox starts from it in seconds.
 *
 *   choose()   before a sandbox is created: the image to create it from. The project's warm image for the CURRENT
 *              key is an `exact` hit; an older one (the key moved) is `stale`, used while the new one builds; none
 *              is `base`. Anything but an exact hit (with something to warm) starts a build in the background
 *              once the sandbox is up (`started`), single-flight per project: a session never waits on a build.
 *   started()  the sandbox is up: records how long the start took and whether it hit, and starts the pending build.
 *   install()  a package install in a RUNNING sandbox through its egress proxy (./setup.ts › liveArgv), then the
 *              step is remembered and the project's warm image rebuilt with it, through the same proxy (./build.ts).
 *   status()   the project's warm state: key, image, the last build and the last start, and why (devcontainer
 *              fields honoured and ignored, manifests refused, a build that needs the network).
 *
 * The remembered setup is a label on the warm image (`cc.warm.setup`): the newest image of the project carries it.
 * The key never includes the network mode (./key.ts).
 */
import type { EngineClient } from '../engine.ts';
import type { EgressManager } from '../egress/manager.ts';
import type { EgressPolicy } from '../egress/policy.ts';
import { proxyEnv } from '../egress/relay.ts';
import { RequestError } from '../strict.ts';
import { LABELS } from '../template.ts';
import {
  BuildFailed,
  buildCommands,
  ROLE_LABEL,
  runBuild,
  WARM_LABELS,
  WARM_ROLE,
  type BuildDeps,
  type BuildNetwork,
  type BuildOutcome,
  type BuildPlan,
} from './build.ts';
import { readDevcontainer, type Devcontainer } from './devcontainer.ts';
import type { ImageEngine, ImageSummary } from './image-engine.ts';
import { warmKey, type WarmInputs } from './key.ts';
import { readManifests, type ManifestRead } from './manifests.ts';
import { liveArgv, liveTarget, parseSetup, remember, type SetupStep } from './setup.ts';

/** The label a sandbox carries: the warm key its image was built for. */
export const SANDBOX_WARM_LABEL = 'cc.warm.key';

export type WarmHit = 'exact' | 'stale' | 'base' | 'resumed';
export type WarmState = 'none' | 'building' | 'ready' | 'failed' | 'needs_network';

export interface WarmChoice {
  readonly projectId: string;
  readonly key: string;
  readonly imageRef: string;
  readonly hit: WarmHit;
  readonly startedAt: number;
  /** True when a build should run once the sandbox is up. */
  readonly build: boolean;
}

export interface WarmStart {
  readonly hit: WarmHit;
  readonly ms: number;
  readonly at: string;
  readonly key: string;
}

export interface WarmStatus {
  readonly projectId: string;
  readonly key: string | null;
  readonly state: WarmState;
  readonly imageId: string | null;
  readonly lastBuild: { readonly ms: number; readonly steps: number; readonly at: string } | null;
  readonly lastStart: WarmStart | null;
  readonly reason: string | null;
  readonly setup: readonly SetupStep[];
  readonly devcontainer: {
    readonly path: string | null;
    readonly honoured: readonly string[];
    readonly ignored: readonly { readonly field: string; readonly reason: string }[];
    readonly error: string | null;
  } | null;
  readonly manifests: readonly string[];
  readonly refused: readonly { readonly path: string; readonly reason: string }[];
}

export interface InstallResult {
  readonly landed: 'sandbox' | 'image';
  readonly exitCode: number;
  readonly output: string;
  readonly remembered: boolean;
  readonly status: WarmStatus;
}

/** What the warm starts need from the runner (its own checks stay there: ownership, the project folder). */
export interface WarmRunnerPort {
  exec(
    sandboxId: string,
    argv: readonly string[],
    cwd: string,
    timeoutSeconds: number,
  ): Promise<{
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly timedOut: boolean;
  }>;
}

export interface WarmDeps {
  readonly runnerId: string;
  readonly engine: EngineClient;
  readonly images: ImageEngine;
  readonly egress?: EgressManager | undefined;
  readonly now?: () => number;
  /** The build (a mutant replaces its body). */
  readonly build?: (deps: BuildDeps, plan: BuildPlan) => Promise<BuildOutcome>;
  readonly buildBody?: BuildDeps['body'];
  /** The key (a mutant ignores the manifests). */
  readonly key?: (inputs: WarmInputs) => string;
  /** The devcontainer reader (a mutant reads nothing). */
  readonly devcontainer?: typeof readDevcontainer;
  readonly commandSeconds?: number;
}

interface Inputs {
  readonly key: string;
  readonly baseRef: string;
  readonly devcontainer: Devcontainer;
  readonly setup: readonly SetupStep[];
  readonly manifests: ManifestRead;
  readonly images: readonly ImageSummary[];
}

interface Pending {
  readonly inputs: Inputs;
  readonly memoryBytes: number;
  readonly pids: number;
}

interface ProjectState {
  status: WarmStatus;
  policy: EgressPolicy | null;
  building: Promise<WarmStatus> | null;
  pending: Pending | null;
}

const EMPTY = (projectId: string): WarmStatus => ({
  projectId,
  key: null,
  state: 'none',
  imageId: null,
  lastBuild: null,
  lastStart: null,
  reason: null,
  setup: [],
  devcontainer: null,
  manifests: [],
  refused: [],
});

export class WarmStarts {
  readonly #deps: WarmDeps;
  readonly #projects = new Map<string, ProjectState>();

  constructor(deps: WarmDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  #state(projectId: string): ProjectState {
    let state = this.#projects.get(projectId);
    if (state === undefined) {
      state = { status: EMPTY(projectId), policy: null, building: null, pending: null };
      this.#projects.set(projectId, state);
    }
    return state;
  }

  /** The project's warm images on this runner, newest first. */
  async #imagesOf(projectId: string): Promise<readonly ImageSummary[]> {
    const all = await this.#deps.images.list(`${LABELS.runner}=${this.#deps.runnerId}`);
    return all
      .filter((image) => image.Labels?.[ROLE_LABEL] === WARM_ROLE && image.Labels[LABELS.project] === projectId)
      .sort((a, b) => b.Created - a.Created);
  }

  async #inputs(projectId: string, projectDir: string, profileBase: string, extra?: SetupStep): Promise<Inputs> {
    const images = await this.#imagesOf(projectId);
    const devcontainer = await (this.#deps.devcontainer ?? readDevcontainer)(
      projectDir,
      async (ref) => (await this.#deps.images.inspect(ref)) !== null,
    );
    const manifests = await readManifests(projectDir);
    const remembered = parseSetup(images[0]?.Labels?.[WARM_LABELS.setup]);
    const setup = extra === undefined ? remembered : remember(remembered, extra);
    const baseRef = devcontainer.image ?? profileBase;
    const key = (this.#deps.key ?? warmKey)({
      baseRef,
      devcontainerHash: devcontainer.hash,
      setup,
      manifests: manifests.hashes,
    });
    return { key, baseRef, devcontainer, setup, manifests, images };
  }

  #describe(state: ProjectState, inputs: Inputs, patch: Partial<WarmStatus>): void {
    state.status = {
      ...state.status,
      key: inputs.key,
      setup: inputs.setup,
      devcontainer:
        inputs.devcontainer.path === null
          ? null
          : {
              path: inputs.devcontainer.path,
              honoured: inputs.devcontainer.honoured,
              ignored: inputs.devcontainer.ignored,
              error: inputs.devcontainer.error,
            },
      manifests: Object.keys(inputs.manifests.hashes).sort(),
      refused: inputs.manifests.refused,
      ...patch,
    };
  }

  /** Whether anything would be built for these inputs (no commands and no env: the base image IS the warm image). */
  static #hasWork(inputs: Inputs): boolean {
    return (
      buildCommands({
        onCreate: inputs.devcontainer.onCreate,
        setup: inputs.setup,
        installed: inputs.manifests.installed,
      }).length > 0 || Object.keys(inputs.devcontainer.env).length > 0
    );
  }

  /** The image a new sandbox of the project is created from (see the module comment). */
  async choose(input: {
    readonly projectId: string;
    readonly projectDir: string;
    readonly profileBase: string;
    readonly memoryBytes: number;
    readonly pids: number;
    readonly policy: EgressPolicy | null;
  }): Promise<WarmChoice> {
    const startedAt = this.#now();
    const state = this.#state(input.projectId);
    state.policy = input.policy;
    const inputs = await this.#inputs(input.projectId, input.projectDir, input.profileBase);
    const exact = inputs.images.find((image) => image.Labels?.[WARM_LABELS.key] === inputs.key);
    if (exact !== undefined) {
      this.#describe(state, inputs, { state: 'ready', imageId: exact.Id, reason: null });
      return { projectId: input.projectId, key: inputs.key, imageRef: exact.Id, hit: 'exact', startedAt, build: false };
    }
    if (!WarmStarts.#hasWork(inputs)) {
      this.#describe(state, inputs, { state: 'none', imageId: null, reason: null });
      return {
        projectId: input.projectId,
        key: inputs.key,
        imageRef: inputs.baseRef,
        hit: 'base',
        startedAt,
        build: false,
      };
    }
    state.pending = { inputs, memoryBytes: input.memoryBytes, pids: input.pids };
    const stale = inputs.images[0];
    if (state.building === null) this.#describe(state, inputs, { state: 'building', reason: null });
    return {
      projectId: input.projectId,
      key: inputs.key,
      imageRef: stale?.Id ?? inputs.baseRef,
      hit: stale === undefined ? 'base' : 'stale',
      startedAt,
      build: true,
    };
  }

  /**
   * A sandbox of the project already exists: whether it should be remade from the project's current warm image (it
   * is stopped and an image for the current key is ready). When the key moved and no image is ready yet, a build
   * starts in the background, so the sandbox's next start is remade from it.
   */
  async remakeFor(input: {
    readonly projectId: string;
    readonly projectDir: string;
    readonly profileBase: string;
    readonly memoryBytes: number;
    readonly pids: number;
    readonly policy: EgressPolicy | null;
    readonly running: boolean;
    readonly sandboxKey: string | undefined;
  }): Promise<boolean> {
    const state = this.#state(input.projectId);
    state.policy = input.policy;
    const inputs = await this.#inputs(input.projectId, input.projectDir, input.profileBase);
    if (inputs.key === input.sandboxKey) return false;
    const exact = inputs.images.find((image) => image.Labels?.[WARM_LABELS.key] === inputs.key);
    if (exact !== undefined) {
      this.#describe(state, inputs, { state: 'ready', imageId: exact.Id, reason: null });
      return !input.running;
    }
    if (!WarmStarts.#hasWork(inputs)) return !input.running && input.sandboxKey !== undefined;
    state.pending = { inputs, memoryBytes: input.memoryBytes, pids: input.pids };
    if (state.building === null) void this.#build(state);
    return false;
  }

  /** The sandbox is up: the start's time and hit are recorded, and a pending build begins. */
  started(choice: WarmChoice): WarmStart {
    const state = this.#state(choice.projectId);
    const start: WarmStart = {
      hit: choice.hit,
      ms: this.#now() - choice.startedAt,
      at: new Date(this.#now()).toISOString(),
      key: choice.key,
    };
    state.status = { ...state.status, lastStart: start };
    if (choice.build && state.pending !== null && state.building === null) void this.#build(state);
    return start;
  }

  /** An existing sandbox resumed (no image chosen): recorded as `resumed`. */
  resumed(projectId: string, key: string | undefined, startedAt: number): WarmStart {
    const state = this.#state(projectId);
    const start: WarmStart = {
      hit: 'resumed',
      ms: this.#now() - startedAt,
      at: new Date(this.#now()).toISOString(),
      key: key ?? '',
    };
    state.status = { ...state.status, lastStart: start };
    return start;
  }

  /** Records a project's policy (a live change): the next build uses it. */
  policyChanged(projectId: string, policy: EgressPolicy | null): void {
    this.#state(projectId).policy = policy;
  }

  /** The project's egress network for a build: its proxy listener as it is, or one opened with the policy. */
  async #network(projectId: string, policy: EgressPolicy | null): Promise<BuildNetwork> {
    const egress = this.#deps.egress;
    if (egress === undefined) return { kind: 'none' };
    const listening = egress.proxy.has(projectId);
    if (!listening && policy === null) return { kind: 'none' };
    const name = await egress.prepare(projectId);
    if (!listening && policy !== null) await egress.attach('', projectId, policy);
    return { kind: 'egress', name, env: proxyEnv() };
  }

  #build(state: ProjectState): Promise<WarmStatus> {
    const pending = state.pending;
    if (pending === null) return Promise.resolve(state.status);
    state.pending = null;
    const { inputs } = pending;
    const work = (async (): Promise<WarmStatus> => {
      this.#describe(state, inputs, { state: 'building', reason: null });
      try {
        const network = await this.#network(state.status.projectId, state.policy);
        const commands = buildCommands({
          onCreate: inputs.devcontainer.onCreate,
          setup: inputs.setup,
          installed: inputs.manifests.installed,
        });
        if (network.kind === 'none' && commands.length > 0) {
          this.#describe(state, inputs, {
            state: 'needs_network',
            reason: 'the warm build has packages to download and this project’s network is off',
          });
          return state.status;
        }
        const outcome = await (this.#deps.build ?? runBuild)(
          {
            engine: this.#deps.engine,
            images: this.#deps.images,
            ...(this.#deps.buildBody === undefined ? {} : { body: this.#deps.buildBody }),
            ...(this.#deps.now === undefined ? {} : { now: this.#deps.now }),
          },
          {
            runnerId: this.#deps.runnerId,
            projectId: state.status.projectId,
            key: inputs.key,
            baseRef: inputs.baseRef,
            env: inputs.devcontainer.env,
            onCreate: inputs.devcontainer.onCreate,
            setup: inputs.setup,
            installed: inputs.manifests.installed,
            memoryBytes: Math.max(pending.memoryBytes, 512 * 1024 * 1024),
            pids: Math.max(pending.pids, 256),
            network,
            commandSeconds: this.#deps.commandSeconds ?? 900,
          },
        );
        this.#describe(state, inputs, {
          state: 'ready',
          imageId: outcome.imageId,
          reason: null,
          lastBuild: { ms: outcome.ms, steps: outcome.steps, at: new Date(this.#now()).toISOString() },
        });
        await this.#prune(state.status.projectId, outcome.imageId).catch(() => undefined);
      } catch (error) {
        const failed = error instanceof BuildFailed ? error : null;
        this.#describe(state, inputs, {
          state: failed?.kind === 'needs_network' ? 'needs_network' : 'failed',
          reason: error instanceof Error ? error.message.slice(0, 800) : String(error),
        });
      }
      return state.status;
    })().finally(() => {
      state.building = null;
      // A newer request arrived while this one built: build that one too.
      if (state.pending !== null) void this.#build(state);
    });
    state.building = work;
    return work;
  }

  /** Keeps the newest two warm images of a project (the current and the one before it). */
  async #prune(projectId: string, keep: string): Promise<void> {
    const images = await this.#imagesOf(projectId);
    for (const image of images.slice(2)) {
      if (image.Id !== keep) await this.#deps.images.remove(image.Id).catch(() => undefined);
    }
  }

  /** The project's warm status; with `wait`, after any build in flight has finished. */
  async status(projectId: string, wait = false): Promise<WarmStatus> {
    const state = this.#state(projectId);
    if (wait) {
      while (state.building !== null) await state.building;
    }
    return state.status;
  }

  /**
   * A package install for a running egress sandbox: run live where it can land (npm, pip), then remembered and the
   * project's warm image rebuilt with it (waited for), through the proxy. The runner checked ownership and the mode.
   */
  async install(
    runner: WarmRunnerPort,
    input: {
      readonly sandboxId: string;
      readonly projectId: string;
      readonly projectDir: string;
      readonly profileBase: string;
      readonly memoryBytes: number;
      readonly pids: number;
      readonly step: SetupStep;
    },
  ): Promise<InstallResult> {
    const state = this.#state(input.projectId);
    if (state.policy === null && this.#deps.egress?.proxy.has(input.projectId) !== true) {
      throw new RequestError('refused', 'This sandbox has no network: turn on the project’s package registries first.');
    }
    const landed = liveTarget(input.step.manager);
    let exitCode = 0;
    let output = '';
    if (landed === 'sandbox') {
      const result = await runner.exec(input.sandboxId, liveArgv(input.step), '/work', 600);
      exitCode = result.timedOut ? -1 : result.exitCode;
      output = (result.stderr === '' ? result.stdout : result.stderr)
        .trim()
        .split('\n')
        .slice(-8)
        .join('\n')
        .slice(-1200);
      if (exitCode !== 0) return { landed, exitCode, output, remembered: false, status: state.status };
    }
    const inputs = await this.#inputs(input.projectId, input.projectDir, input.profileBase, input.step);
    state.pending = { inputs, memoryBytes: input.memoryBytes, pids: input.pids };
    while (state.building !== null) await state.building;
    const status = await this.#build(state);
    return { landed, exitCode, output, remembered: status.state === 'ready', status };
  }
}
