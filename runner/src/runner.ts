/**
 * The runner: the closed vocabulary (./vocabulary.ts) over the engine socket (./engine.ts), and the watchdogs.
 *
 * Its rules, each checked by `scripts/verify/sandbox.ts` against a real engine with a mutant of this class:
 *  - every container it makes comes from ONE template (./template.ts) with ONE bind, the project folder the runner
 *    resolved itself (./paths.ts), and NetworkMode none;
 *  - it acts only on its own containers: every exec, stop, remove and stats first inspects the target and refuses
 *    unless it carries this runner's label and name prefix (A0.2 measured a socket proxy stopping a container its
 *    client never made); listing filters on the label, so the hub never sees anyone else's containers;
 *  - a sandbox idle for `idleStopSeconds` (no exec in flight, no terminal input or output) is stopped, and
 *    `ensureSandbox` starts it again; terminals (./terminals.ts) are interactive shells only this runner opened;
 *  - a sandbox thrashing at its cap is killed by the PSI watchdog (./watchdog.ts); one the kernel OOM-killed, or whose
 *    exec ran past its wall-clock cap, is reported too — every end has a reason the card shows.
 */
import type { RunnerCapabilities } from './capabilities.ts';
import type { RunnerConfig } from './config.ts';
import {
  EngineError,
  type ContainerInspect,
  type ContainerSummary,
  type EngineClient,
  type ExecResult,
} from './engine.ts';
import { readHostStats } from './host.ts';
import { resolveProjectDir } from './paths.ts';
import { RequestError } from './strict.ts';
import { PortForwards } from './preview/forward.ts';
import { RunnerTerminals, type RunnerStream } from './terminals.ts';
import { buildCreateBody, LABELS, NAME_PREFIX, type CreateBody, type TemplateInput } from './template.ts';
import { readGpus } from './gpu.ts';
import type { EgressManager } from './egress/manager.ts';
import type { EgressPolicy } from './egress/policy.ts';
import { proxyEnv } from './egress/relay.ts';
import type { SetupStep } from './warm/setup.ts';
import {
  SANDBOX_WARM_LABEL,
  type InstallResult,
  type WarmChoice,
  type WarmStart,
  type WarmStarts,
  type WarmStatus,
} from './warm/warm.ts';
import type { RunNetworkManager } from './run-network/manager.ts';
import type { ProjectRef, RunNetworkRef, RunnerRequest } from './vocabulary.ts';
import { cgroupDirOf, formatMiB, readSample, ThrashDetector } from './watchdog.ts';

export type RunnerEventKind = 'thrash-killed' | 'oom-killed' | 'idle-stopped' | 'exec-timeout';

/** The facts behind an end, so the hub renders it in the reader's language. */
export type RunnerEventDetail =
  | {
      readonly kind: 'thrash-killed';
      readonly capBytes: number | null;
      readonly stalledPercent: number;
      readonly windowSeconds: number;
    }
  | { readonly kind: 'oom-killed'; readonly capBytes: number; readonly usedBytes: number | null }
  | { readonly kind: 'idle-stopped'; readonly idleSeconds: number }
  | { readonly kind: 'exec-timeout'; readonly limitSeconds: number };

export interface RunnerEvent {
  readonly kind: RunnerEventKind;
  readonly detail: RunnerEventDetail;
  readonly sandboxId: string;
  readonly projectId: string | null;
  readonly lease: string | null;
  /** One sentence for the card ("Killed: thrashing at its 128 MiB cap …"). */
  readonly reason: string;
  readonly at: string;
}

export interface SandboxView {
  readonly sandboxId: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly scope: string | null;
  readonly profile: string | null;
  readonly lease: string | null;
  readonly running: boolean;
  readonly request: { readonly memoryBytes: number; readonly cpus: number };
  /** How this start went (A3.18): only on an `ensureSandbox` answer from a runner with warm starts. */
  readonly warm?: WarmStart;
}

export interface RunnerDeps {
  readonly engine: EngineClient;
  readonly capabilities: RunnerCapabilities;
  /** The configured project root, already realpath'd (./paths.ts › resolveRoot). */
  readonly realRoot: string;
  readonly emit: (event: RunnerEvent) => void;
  /** Terminal output and exits (./terminals.ts); dropped without one. */
  readonly emitStream?: (frame: RunnerStream) => void;
  /** Milliseconds; tests move it. */
  readonly now?: () => number;
  /** Egress mode (A4b.3, ./egress/manager.ts); absent: every sandbox is NetworkMode none, egress is refused. */
  readonly egress?: EgressManager;
  /** Warm starts (A3.18, ./warm/warm.ts); absent: every sandbox starts from its profile's image. */
  readonly warm?: WarmStarts;
  /** Run networks (A4.2, ./run-network/manager.ts); absent: a sandbox asking for one is refused. */
  readonly runNetwork?: RunNetworkManager;
}

interface Activity {
  lastActivity: number;
  inFlight: number;
}

const MAX_OUTPUT_BYTES = 1024 * 1024;

export class Runner {
  readonly config: RunnerConfig;
  protected readonly engine: EngineClient;
  readonly capabilities: RunnerCapabilities;
  readonly #realRoot: string;
  readonly #emit: (event: RunnerEvent) => void;
  readonly #now: () => number;
  readonly #egress: EgressManager | undefined;
  readonly #warm: WarmStarts | undefined;
  readonly #runNetwork: RunNetworkManager | undefined;
  readonly #activity = new Map<string, Activity>();
  readonly #detectors = new Map<string, ThrashDetector>();
  /** Containers the runner itself ended (watchdog, timeout): their exit is not reported again as an OOM kill. */
  readonly #endedByRunner = new Set<string>();
  readonly #reportedExits = new Set<string>();
  readonly #lastMemory = new Map<string, number>();
  #noGpu = false;
  readonly terminals: RunnerTerminals;
  /** Port forwards into sandboxes (previews and game servers, ./preview/forward.ts). */
  readonly ports: PortForwards;
  #timers: ReturnType<typeof setInterval>[] = [];

  constructor(config: RunnerConfig, deps: RunnerDeps) {
    this.config = config;
    this.engine = deps.engine;
    this.capabilities = deps.capabilities;
    this.#realRoot = deps.realRoot;
    this.#emit = deps.emit;
    this.#now = deps.now ?? Date.now;
    this.#egress = deps.egress;
    this.#warm = deps.warm;
    this.#runNetwork = deps.runNetwork;
    const emitStream = deps.emitStream ?? (() => undefined);
    this.terminals = new RunnerTerminals({
      engine: deps.engine,
      owned: (sandboxId) => this.owned(sandboxId),
      touch: (containerId) => {
        this.touch(containerId);
      },
      user: `${String(config.sandboxUid)}:${String(config.sandboxGid)}`,
      emit: emitStream,
    });
    this.ports = new PortForwards({
      engine: deps.engine,
      owned: (sandboxId) => this.owned(sandboxId),
      hold: (containerId) => this.hold(containerId),
      user: `${String(config.sandboxUid)}:${String(config.sandboxGid)}`,
      emit: emitStream,
    });
  }

  /** Starts the idle/exit tick and the watchdog. */
  start(): void {
    this.stopTimers();
    // A pass still running when its next one is due is not overlapped (two ticks would race on one stop).
    const guard = (work: () => Promise<void>) => {
      let busy = false;
      return () => {
        if (busy) return;
        busy = true;
        work()
          .catch(() => undefined)
          .finally(() => {
            busy = false;
          });
      };
    };
    this.#timers = [
      setInterval(
        guard(() => this.tick()),
        this.config.tickSeconds * 1000,
      ),
      setInterval(
        guard(() => this.watch()),
        this.config.watchdog.sampleSeconds * 1000,
      ),
    ];
  }

  stopTimers(): void {
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
  }

  async handle(request: RunnerRequest): Promise<unknown> {
    switch (request.op) {
      case 'info':
        return { runnerId: this.config.runnerId, capabilities: this.capabilities, profiles: this.profileSummary() };
      case 'hostStats':
        return { ...(await readHostStats()), gpus: await this.gpus() };
      case 'list':
        return { sandboxes: await this.list() };
      case 'ensureSandbox':
        return this.ensureSandbox(request.project, request.profile, request.lease, request.egress, request.run);
      case 'egressPolicy':
        return this.setEgressPolicy(request.sandboxId, request.egress);
      case 'install':
        return this.install(request.sandboxId, request.step);
      case 'warmStatus':
        return this.warmStatus(request.projectId, request.wait);
      case 'runPeer':
        return this.#runNetworks().peer(request.runId, request.alias, request.port, request.target);
      case 'runClose':
        return this.closeRun(request.runId);
      case 'exec':
        return this.exec(request.sandboxId, request.argv, request.cwd, request.timeoutSeconds, request.env);
      case 'stop':
        await this.stop(request.sandboxId);
        return { stopped: true };
      case 'pause':
        await this.engine.pause((await this.owned(request.sandboxId)).Id);
        return { paused: true };
      case 'unpause':
        await this.engine.unpause((await this.owned(request.sandboxId)).Id);
        return { paused: false };
      case 'remove':
        await this.remove(request.sandboxId);
        return { removed: true };
      case 'stats':
        return this.stats(request.sandboxId);
      case 'ptyOpen':
        return this.terminals.open(request.sandboxId, request.cwd, request.cols, request.rows);
      case 'ptyInput':
        this.terminals.input(request.ptyId, request.data);
        return { sent: true };
      case 'ptyResize':
        await this.terminals.resize(request.ptyId, request.cols, request.rows);
        return { resized: true };
      case 'ptyClose':
        return this.terminals.close(request.ptyId);
      case 'portOpen':
        return this.ports.open(request.sandboxId, request.port);
      case 'portWrite':
        await this.ports.write(request.connId, request.data);
        return { written: true };
      case 'portEnd':
        this.ports.endInput(request.connId);
        return { ended: true };
      case 'portClose':
        this.ports.close(request.connId);
        return { closed: true };
    }
  }

  profileSummary(): Readonly<Record<string, { readonly memoryBytes: number; readonly cpus: number }>> {
    return Object.fromEntries(
      Object.entries(this.config.profiles).map(([name, profile]) => [
        name,
        { memoryBytes: profile.memoryBytes, cpus: profile.cpus },
      ]),
    );
  }

  sandboxName(projectId: string): string {
    return `${NAME_PREFIX}${this.config.runnerId}-${projectId}`;
  }

  async ensureSandbox(
    project: ProjectRef,
    profileName: string,
    lease: string,
    egress?: EgressPolicy,
    run?: RunNetworkRef,
  ): Promise<SandboxView> {
    const profile = this.config.profiles[profileName];
    if (profile === undefined) throw new RequestError('invalid', `No profile '${profileName}' on this runner.`);
    const egressManager = egress === undefined ? undefined : this.#egress;
    if (egress !== undefined && egressManager === undefined) {
      throw new RequestError('refused', 'This runner has no egress proxy: its sandboxes have no network.');
    }
    const runNetworks = run === undefined ? undefined : this.#runNetworks();
    const mode = run !== undefined ? 'run' : egress === undefined ? 'none' : 'egress';
    const name = this.sandboxName(project.projectId);
    const startedAt = Date.now();
    let existing = await this.engine.inspect(name);
    // A change of network mode is a new sandbox (the folder stays): the old one's network cannot be swapped live.
    if (
      existing !== null &&
      this.ownsContainer(existing) &&
      ((existing.Config.Labels?.[LABELS.network] ?? 'none') !== mode ||
        (run !== undefined && existing.Config.Labels?.[LABELS.run] !== run.runId))
    ) {
      await this.remove(existing.Id);
      existing = null;
    }
    if (existing !== null) {
      if (!this.ownsContainer(existing)) {
        throw new RequestError('refused', 'A container with this sandbox’s name exists and is not this runner’s.');
      }
      const labels = existing.Config.Labels ?? {};
      if (labels[LABELS.profile] !== profileName || labels[LABELS.project] !== project.projectId) {
        throw new RequestError('refused', 'The project’s sandbox exists with another profile; remove it first.');
      }
      // The folder is re-checked on every start: a project folder replaced by a symlink since is refused.
      const dir = await this.projectDir(project);
      // A3.18: a stopped sandbox whose warm image is out of date is remade from the current one (the folder stays).
      const base = this.config.images[profile.image] ?? '';
      const stale =
        this.#warm !== undefined &&
        (await this.#warm.remakeFor({
          projectId: project.projectId,
          projectDir: dir,
          profileBase: base,
          memoryBytes: profile.memoryBytes,
          pids: profile.pids,
          policy: egress ?? null,
          running: existing.State.Running,
          sandboxKey: labels[SANDBOX_WARM_LABEL],
        }));
      if (stale) {
        await this.remove(existing.Id);
      } else {
        if (egress !== undefined) await egressManager?.attach(existing.Id, project.projectId, egress);
        this.#warm?.policyChanged(project.projectId, egress ?? null);
        if (!existing.State.Running) await this.engine.start(existing.Id);
        this.touch(existing.Id);
        const warm = this.#warm?.resumed(project.projectId, labels[SANDBOX_WARM_LABEL], startedAt);
        return { ...this.view(existing.Id, labels, true, lease), ...(warm === undefined ? {} : { warm }) };
      }
    }
    const projectDir = await this.projectDir(project);
    const labels: Record<string, string> = {
      [LABELS.runner]: this.config.runnerId,
      [LABELS.scope]: project.scope,
      [LABELS.owner]: project.ownerId,
      [LABELS.project]: project.projectId,
      [LABELS.lease]: lease,
      [LABELS.profile]: profileName,
      [LABELS.memory]: String(profile.memoryBytes),
      [LABELS.cpus]: String(profile.cpus),
      [LABELS.network]: mode,
      ...(run === undefined ? {} : { [LABELS.run]: run.runId }),
    };
    const baseRef = this.config.images[profile.image];
    if (baseRef === undefined) throw new RequestError('unavailable', 'The profile’s image is not configured.');
    // A3.18: the project's warm image when there is one for its current key (or an older one while it rebuilds).
    const choice: WarmChoice | undefined = await this.#warm?.choose({
      projectId: project.projectId,
      projectDir,
      profileBase: baseRef,
      memoryBytes: profile.memoryBytes,
      pids: profile.pids,
      policy: egress ?? null,
    });
    if (choice !== undefined) labels[SANDBOX_WARM_LABEL] = choice.key;
    const imageRef = choice?.imageRef ?? baseRef;
    const body = this.createBody({
      name,
      imageRef,
      profile,
      profileName,
      projectDir,
      uid: this.config.sandboxUid,
      gid: this.config.sandboxGid,
      labels,
      cpuCap: this.capabilities.cpuCap,
      runtime: this.capabilities.gvisor ? 'runsc' : null,
      network:
        run !== undefined && runNetworks !== undefined
          ? { kind: 'run', name: await runNetworks.prepare(run.runId), alias: run.alias }
          : egressManager === undefined
            ? 'none'
            : { kind: 'egress', name: await egressManager.prepare(project.projectId), env: proxyEnv() },
    });
    const id = await this.engine.create(name, body);
    if (egress !== undefined) await egressManager?.attach(id, project.projectId, egress);
    await this.engine.start(id);
    this.touch(id);
    const warm = choice === undefined ? undefined : this.#warm?.started(choice);
    return { ...this.view(id, labels, true, lease), ...(warm === undefined ? {} : { warm }) };
  }

  /**
   * A2.8: a package install in a running egress sandbox, remembered into the project's warm image (./warm/warm.ts).
   * Refused for a sandbox without a network, or on a runner without warm starts.
   */
  async install(sandboxId: string, step: SetupStep): Promise<InstallResult> {
    const target = await this.owned(sandboxId);
    const labels = target.Config.Labels ?? {};
    const projectId = labels[LABELS.project];
    const profileName = labels[LABELS.profile];
    const profile = profileName === undefined ? undefined : this.config.profiles[profileName];
    if (this.#warm === undefined || projectId === undefined || profile === undefined) {
      throw new RequestError('refused', 'This runner does not keep warm images; nothing can be installed.');
    }
    if (labels[LABELS.network] !== 'egress' || this.#egress === undefined) {
      throw new RequestError('refused', 'This sandbox has no network: turn on the project’s package registries first.');
    }
    if (!target.State.Running) throw new RequestError('refused', 'The sandbox is stopped; ensure it first.');
    const scope = labels[LABELS.scope];
    const owner = labels[LABELS.owner];
    if (scope === undefined || owner === undefined)
      throw new RequestError('refused', 'The sandbox has no project labels.');
    const projectDir = await this.projectDir({ scope: scope as ProjectRef['scope'], ownerId: owner, projectId });
    return this.#warm.install(
      { exec: (id, argv, cwd, seconds) => this.exec(id, argv, cwd, seconds) },
      {
        sandboxId,
        projectId,
        projectDir,
        profileBase: this.config.images[profile.image] ?? '',
        memoryBytes: profile.memoryBytes,
        pids: profile.pids,
        step,
      },
    );
  }

  /** A3.18: the project's warm state (with `wait`, once a build in flight ends). */
  async warmStatus(projectId: string, wait: boolean): Promise<WarmStatus> {
    if (this.#warm === undefined) throw new RequestError('refused', 'This runner does not keep warm images.');
    return this.#warm.status(projectId, wait);
  }

  async exec(
    sandboxId: string,
    argv: readonly string[],
    cwd: string,
    timeoutSeconds: number | null,
    env: readonly string[] = [],
  ): Promise<ExecResult & { readonly timedOut: boolean }> {
    const target = await this.owned(sandboxId);
    if (!target.State.Running) throw new RequestError('refused', 'The sandbox is stopped; ensure it first.');
    const activity = this.touch(target.Id);
    activity.inFlight += 1;
    const seconds = timeoutSeconds ?? this.config.execTimeoutSeconds;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, seconds * 1000);
    try {
      const result = await this.engine.exec(
        target.Id,
        { argv, cwd, user: `${String(this.config.sandboxUid)}:${String(this.config.sandboxGid)}`, env },
        { signal: controller.signal, maxOutputBytes: MAX_OUTPUT_BYTES },
      );
      return { ...result, timedOut: false };
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      // The engine has no way to kill one exec: the sandbox stops (it starts again on the next ensure).
      this.#endedByRunner.add(target.Id);
      await this.engine.kill(target.Id);
      this.report(
        target,
        { kind: 'exec-timeout', limitSeconds: seconds },
        `Stopped: a command ran past its ${String(seconds)} s limit.`,
      );
      return { exitCode: -1, stdout: '', stderr: '', truncated: false, timedOut: true };
    } finally {
      clearTimeout(timer);
      activity.inFlight -= 1;
      activity.lastActivity = this.#now();
    }
  }

  /** The machine's GPUs for the board (./gpu.ts); a machine without `nvidia-smi` is asked once and answers none. */
  async gpus(): Promise<readonly { index: number; name: string; totalBytes: number; usedBytes: number }[]> {
    if (this.#noGpu) return [];
    const gpus = await readGpus();
    if (gpus.length === 0) this.#noGpu = true;
    return gpus.map(({ index, name, totalBytes, usedBytes }) => ({ index, name, totalBytes, usedBytes }));
  }

  async stop(sandboxId: string): Promise<void> {
    const target = await this.owned(sandboxId);
    await this.engine.stop(target.Id, 5);
  }

  async remove(sandboxId: string): Promise<void> {
    const target = await this.owned(sandboxId);
    await this.engine.remove(target.Id);
    this.forget(target.Id);
    const labels = target.Config.Labels ?? {};
    const projectId = labels[LABELS.project];
    if (labels[LABELS.network] === 'egress' && projectId !== undefined) await this.#egress?.teardown(projectId);
  }

  #runNetworks(): RunNetworkManager {
    if (this.#runNetwork === undefined)
      throw new RequestError('refused', 'This runner has no run networks: its sandboxes have no network.');
    return this.#runNetwork;
  }

  /** A run's end (A4.2): its sandboxes on this runner first (through remove), then its relays and network. */
  async closeRun(runId: string): Promise<{ readonly removed: number }> {
    let removed = 0;
    for (const sandbox of await this.engine.list(`${LABELS.run}=${runId}`)) {
      if (sandbox.Labels[LABELS.runner] !== this.config.runnerId || sandbox.Labels[LABELS.network] !== 'run') continue;
      await this.remove(sandbox.Id).catch(() => undefined);
      removed += 1;
    }
    const rest = this.#runNetwork === undefined ? { removed: 0 } : await this.#runNetwork.close(runId);
    return { removed: removed + rest.removed };
  }

  /** A running egress sandbox's new policy (A4b.3): the proxy applies it to its next request. */
  async setEgressPolicy(sandboxId: string, policy: EgressPolicy): Promise<{ readonly applied: true }> {
    const target = await this.owned(sandboxId);
    const labels = target.Config.Labels ?? {};
    const projectId = labels[LABELS.project];
    if (labels[LABELS.network] !== 'egress' || projectId === undefined || this.#egress === undefined) {
      throw new RequestError('refused', 'That sandbox has no network; its egress policy cannot be set.');
    }
    if (!this.#egress.setPolicy(projectId, policy)) await this.#egress.attach(target.Id, projectId, policy);
    this.#warm?.policyChanged(projectId, policy);
    return { applied: true };
  }

  async stats(sandboxId: string): Promise<{
    readonly running: boolean;
    readonly memoryBytes: number | null;
    readonly memoryMaxBytes: number | null;
    readonly fullPressureAvg10: number | null;
  }> {
    const target = await this.owned(sandboxId);
    if (!target.State.Running || target.State.Pid <= 0) {
      return { running: false, memoryBytes: null, memoryMaxBytes: null, fullPressureAvg10: null };
    }
    const dir = await cgroupDirOf(target.State.Pid);
    if (dir === null) return { running: true, memoryBytes: null, memoryMaxBytes: null, fullPressureAvg10: null };
    const sample = await readSample(dir, this.#now());
    return {
      running: true,
      memoryBytes: sample.memoryCurrent,
      memoryMaxBytes: sample.memoryMax,
      fullPressureAvg10: sample.fullAvg10,
    };
  }

  async list(): Promise<readonly SandboxView[]> {
    const containers = await this.ownedSummaries();
    return containers.map((container) =>
      this.view(container.Id, container.Labels, container.State === 'running', null),
    );
  }

  /** Idle stop, and reports of sandboxes that ended without the runner (the kernel's OOM kill). */
  async tick(): Promise<void> {
    const now = this.#now();
    for (const container of await this.ownedSummaries()) {
      if (container.State === 'running') {
        const activity = this.touchIfUnknown(container.Id);
        if (activity.inFlight === 0 && now - activity.lastActivity >= this.config.idleStopSeconds * 1000) {
          await this.engine.stop(container.Id, 5);
          this.#endedByRunner.add(container.Id);
          const minutes = this.config.idleStopSeconds / 60;
          const idle = minutes >= 1 ? `${String(Math.round(minutes))} min` : `${String(this.config.idleStopSeconds)} s`;
          this.reportSummary(
            container,
            { kind: 'idle-stopped', idleSeconds: this.config.idleStopSeconds },
            `Stopped: idle for ${idle}.`,
          );
          this.#activity.delete(container.Id);
        }
        continue;
      }
      if (container.State !== 'exited') continue;
      const inspect = await this.engine.inspect(container.Id);
      if (inspect === null) continue;
      const key = `${inspect.Id}:${inspect.State.FinishedAt ?? ''}`;
      if (this.#reportedExits.has(key)) continue;
      this.#reportedExits.add(key);
      this.#activity.delete(inspect.Id);
      if (this.#endedByRunner.delete(inspect.Id) || !inspect.State.OOMKilled) continue;
      const cap = inspect.HostConfig.Memory;
      const used = this.#lastMemory.get(inspect.Id);
      const reason =
        used === undefined
          ? `Killed: it reached its ${formatMiB(cap)} memory cap.`
          : `Killed: used ${formatMiB(used)} of its ${formatMiB(cap)} memory cap.`;
      this.report(inspect, { kind: 'oom-killed', capBytes: cap, usedBytes: used ?? null }, reason);
    }
  }

  /** One watchdog pass over every running sandbox. */
  async watch(): Promise<void> {
    for (const container of await this.ownedSummaries()) {
      if (container.State !== 'running') {
        this.#detectors.delete(container.Id);
        continue;
      }
      const inspect = await this.engine.inspect(container.Id);
      if (inspect === null || !inspect.State.Running || inspect.State.Pid <= 0) continue;
      let dir: string | null;
      try {
        dir = await cgroupDirOf(inspect.State.Pid);
      } catch {
        continue; // It ended between the inspect and the read.
      }
      if (dir === null) continue;
      let detector = this.#detectors.get(inspect.Id);
      if (detector === undefined) {
        detector = new ThrashDetector(this.config.watchdog);
        this.#detectors.set(inspect.Id, detector);
      }
      const sample = await readSample(dir, this.#now());
      this.#lastMemory.set(inspect.Id, sample.memoryCurrent);
      const verdict = detector.observe(sample);
      if (verdict === null) continue;
      this.#endedByRunner.add(inspect.Id);
      this.#detectors.delete(inspect.Id);
      await this.engine.kill(inspect.Id);
      this.report(
        inspect,
        {
          kind: 'thrash-killed',
          capBytes: inspect.HostConfig.Memory > 0 ? inspect.HostConfig.Memory : null,
          stalledPercent: Math.round(verdict.stalledPercent),
          windowSeconds: verdict.windowSeconds,
        },
        verdict.reason,
      );
    }
  }

  // ── The checks a mutant in scripts/verify/sandbox.ts weakens, one at a time ─────────────────────────────────

  /** True only for a container this runner made: its label AND its name prefix. */
  protected ownsContainer(container: Pick<ContainerInspect, 'Name' | 'Config'>): boolean {
    const labels = container.Config.Labels ?? {};
    return labels[LABELS.runner] === this.config.runnerId && container.Name.startsWith(`/${NAME_PREFIX}`);
  }

  protected projectDir(project: ProjectRef): Promise<string> {
    return resolveProjectDir(this.#realRoot, project, this.config.sandboxUid);
  }

  protected createBody(input: TemplateInput): CreateBody {
    return buildCreateBody(input);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────

  private async owned(sandboxId: string): Promise<ContainerInspect> {
    let target: ContainerInspect | null;
    try {
      target = await this.engine.inspect(sandboxId);
    } catch (error) {
      if (error instanceof EngineError) throw new RequestError('unavailable', error.message);
      throw error;
    }
    // A container that exists but is not ours answers exactly like one that does not exist.
    if (target === null || !this.ownsContainer(target))
      throw new RequestError('not_found', 'No such sandbox on this runner.');
    return target;
  }

  private async ownedSummaries(): Promise<readonly ContainerSummary[]> {
    const containers = await this.engine.list(`${LABELS.runner}=${this.config.runnerId}`);
    return containers.filter((container) =>
      this.ownsContainer({ Name: container.Names[0] ?? '', Config: { Labels: container.Labels, Image: '' } }),
    );
  }

  private touch(id: string): Activity {
    const activity = this.touchIfUnknown(id);
    activity.lastActivity = this.#now();
    return activity;
  }

  /** Counts as a command in flight until released (an open port forward): no idle stop meanwhile. */
  private hold(id: string): () => void {
    const activity = this.touch(id);
    activity.inFlight += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activity.inFlight -= 1;
      activity.lastActivity = this.#now();
    };
  }

  private touchIfUnknown(id: string): Activity {
    let activity = this.#activity.get(id);
    if (activity === undefined) {
      activity = { lastActivity: this.#now(), inFlight: 0 };
      this.#activity.set(id, activity);
    }
    return activity;
  }

  private forget(id: string): void {
    this.#activity.delete(id);
    this.#detectors.delete(id);
    this.#lastMemory.delete(id);
  }

  private view(
    id: string,
    labels: Readonly<Record<string, string>>,
    running: boolean,
    lease: string | null,
  ): SandboxView {
    return {
      sandboxId: id,
      name: this.sandboxName(labels[LABELS.project] ?? 'unknown'),
      projectId: labels[LABELS.project] ?? null,
      scope: labels[LABELS.scope] ?? null,
      profile: labels[LABELS.profile] ?? null,
      lease: lease ?? labels[LABELS.lease] ?? null,
      running,
      request: { memoryBytes: Number(labels[LABELS.memory] ?? 0), cpus: Number(labels[LABELS.cpus] ?? 0) },
    };
  }

  private report(container: Pick<ContainerInspect, 'Id' | 'Config'>, detail: RunnerEventDetail, reason: string): void {
    const labels = container.Config.Labels ?? {};
    this.#emit({
      kind: detail.kind,
      detail,
      sandboxId: container.Id,
      projectId: labels[LABELS.project] ?? null,
      lease: labels[LABELS.lease] ?? null,
      reason,
      at: new Date().toISOString(),
    });
  }

  private reportSummary(container: ContainerSummary, detail: RunnerEventDetail, reason: string): void {
    this.report({ Id: container.Id, Config: { Labels: container.Labels, Image: '' } }, detail, reason);
  }
}
