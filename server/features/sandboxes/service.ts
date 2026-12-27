/**
 * Sandboxes on the hub's side: the connected runners, and the one way in for every other module (the `code` module's
 * files/terminal/tests, A1.13): `ensure` admits the sandbox through the fleet (its machine's reservation and pressure
 * checks, ./../fleet/admission.ts), then asks the runner for it; `exec` runs a command in it. A sandbox holds its
 * request on the machine while it runs; when the runner reports it ended (stopped when idle, killed for memory, a
 * command past its limit) the request is released and the card lists the end.
 *
 * Machines: the runner named FLEET_HUB_RUNNER_ID counts against the hub host; any other runner is its own machine.
 */
import { randomUUID } from 'node:crypto';
import type { FleetEndReason } from '../../../src/api/contract/index.ts';
import { HttpError } from '../../core/errors.ts';
import type { RunnerCapabilities } from '../../../runner/src/capabilities.ts';
import type { HostStats } from '../../../runner/src/host.ts';
import type { RunnerEvent, SandboxView } from '../../../runner/src/runner.ts';
import type { PortStream } from '../../../runner/src/preview/forward.ts';
import type { PtyStream, RunnerStream } from '../../../runner/src/terminals.ts';
import type { EgressLogEntry } from '../../../runner/src/egress/log.ts';
import { MAX_CANARIES, type EgressPolicyInput } from '../../../runner/src/egress/policy.ts';
import type { SetupStep } from '../../../runner/src/warm/setup.ts';
import type { InstallResult, WarmStart, WarmStatus } from '../../../runner/src/warm/warm.ts';
import type { ProjectRef } from '../../../runner/src/vocabulary.ts';
import type { EgressFrame } from './egress-frame.ts';
import type { Priority } from '../fleet/admission.ts';
import { HUB_MACHINE_ID, type FleetService } from '../fleet/service.ts';
import { engineOf, runnerJobControl } from './fleet-link.ts';
import { RunnerCallError, type RunnerConnection } from './link.ts';

interface RunnerInfo {
  readonly runnerId: string;
  readonly capabilities: RunnerCapabilities;
  readonly profiles: Readonly<Record<string, { readonly memoryBytes: number; readonly cpus: number }>>;
}

interface Tracked {
  readonly runnerId: string;
  readonly machineId: string;
  readonly jobId: string;
  readonly label: string;
}

export interface EnsureSandbox {
  readonly runnerId: string;
  readonly project: ProjectRef;
  readonly profile: string;
  readonly label: string;
  readonly priority: Priority;
  /**
   * The project's egress policy (A4b.3): absent, the sandbox has no network at all; present, its only way out is
   * the runner's egress proxy with these hosts. A running sandbox gets a new policy live; one of the other mode is
   * remade (its folder stays).
   */
  readonly egress?: EgressPolicyInput;
}

/** Where egress log lines go (one listener: the sandbox-egress module). */
export type EgressListener = (runnerId: string, frame: EgressFrame) => void;

/**
 * Canary secrets (A3.19; server/features/project-secrets/canary): the values planted in a project's sandboxes join
 * its egress policy, a request the proxy refused for one is a trip, and a tripped project's sandbox is not made again
 * until the trip is cleared.
 */
export interface CanaryPort {
  canaries(projectId: string): readonly string[];
  blocked(projectId: string): Promise<boolean>;
  tripped(runnerId: string, entry: EgressLogEntry): void;
}

export interface ExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly timedOut: boolean;
}

/** A terminal's output and exit, as the code module receives them. */
export type TerminalListener = (frame: PtyStream) => void;

/** Preview port-forward frames (the previews module); `null` when that runner's link dropped (its forwards are gone). */
export type PortListener = (runnerId: string, frame: PortStream | null) => void;

/** The compute-quota gate (server/features/quotas): asked before every new sandbox; its lease ends with the sandbox. */
export interface ComputeGatePort {
  acquire(start: { orgId: string | null; projectId: string; jobId: string; label: string }): Promise<{ id: string }>;
  end(leaseId: string): Promise<void>;
}

/** Frames for a terminal whose open has not answered yet (its shell printed first) wait at most this many. */
const EARLY_FRAMES = 256;

export class SandboxService {
  readonly #fleet: FleetService;
  readonly #hubRunnerId: string | undefined;
  readonly #runners = new Map<string, { readonly connection: RunnerConnection; readonly info: RunnerInfo }>();
  readonly #sandboxes = new Map<string, Tracked>();
  readonly #terminals = new Map<string, { readonly runnerId: string; readonly listener: TerminalListener }>();
  readonly #early = new Map<string, PtyStream[]>();
  #ports: PortListener | null = null;
  #gate: ComputeGatePort | null = null;
  readonly #leases = new Map<string, string>();
  #egress: EgressListener | null = null;
  #canaries: CanaryPort | null = null;
  /** Each project's last start (A3.18): whether it came from its warm image, and how long it took. */
  readonly #warmStarts = new Map<string, WarmStart>();

  constructor(fleet: FleetService, hubRunnerId: string | undefined) {
    this.#fleet = fleet;
    this.#hubRunnerId = hubRunnerId;
    fleet.beforeBoard(() => this.measure());
  }

  useComputeGate(gate: ComputeGatePort | null): void {
    this.#gate = gate;
  }

  #endLease(jobId: string): void {
    const lease = this.#leases.get(jobId);
    this.#leases.delete(jobId);
    if (lease !== undefined) void this.#gate?.end(lease).catch(() => undefined);
  }

  machineFor(runnerId: string): string {
    return runnerId === this.#hubRunnerId ? HUB_MACHINE_ID : runnerId;
  }

  /** A runner authenticated: learn what it can do, put its machine on the board, count what already runs there. */
  async connected(connection: RunnerConnection): Promise<void> {
    const info = (await connection.call({ op: 'info' })) as RunnerInfo;
    this.#runners.set(connection.runnerId, { connection, info });
    const machineId = this.machineFor(connection.runnerId);
    await this.#fleet.attach(machineId, connection.runnerId, engineOf(info.capabilities), async () => {
      return (await connection.call({ op: 'hostStats' })) as HostStats;
    });
    // The pressure ladder and the board's Stop act on this runner's sandboxes (./fleet-link.ts).
    this.#fleet.setControl(machineId, runnerJobControl(connection, this.#sandboxes));
    const { sandboxes } = (await connection.call({ op: 'list' })) as { readonly sandboxes: readonly SandboxView[] };
    for (const sandbox of sandboxes) {
      if (!sandbox.running || sandbox.projectId === null) continue;
      const tracked = this.track(connection.runnerId, sandbox, `Sandbox · ${sandbox.projectId}`);
      this.#fleet.adopt(machineId, {
        id: tracked.jobId,
        label: tracked.label,
        request: { memoryBytes: sandbox.request.memoryBytes, cores: sandbox.request.cpus },
        priority: 'interactive',
        projectId: sandbox.projectId,
      });
    }
  }

  disconnected(connection: RunnerConnection): void {
    if (this.#runners.get(connection.runnerId)?.connection !== connection) return;
    this.#runners.delete(connection.runnerId);
    // Its sandboxes may still run: they stay counted until the runner reports them ended.
    this.#fleet.detach(this.machineFor(connection.runnerId));
    // Its terminals cannot outlive the link (their output has no way back): they end now.
    for (const [ptyId, terminal] of this.#terminals) {
      if (terminal.runnerId !== connection.runnerId) continue;
      this.#terminals.delete(ptyId);
      terminal.listener({ kind: 'pty.exit', ptyId, exitCode: null });
    }
    this.#early.clear();
    this.#ports?.(connection.runnerId, null);
  }

  /** Where port-forward frames go (one listener: the previews module). */
  onPorts(listener: PortListener | null): void {
    this.#ports = listener;
  }

  /** Where egress log lines go (one listener: the sandbox-egress module). */
  onEgress(listener: EgressListener | null): void {
    this.#egress = listener;
  }

  /** The canary port (one: the project-secrets module's canaries). */
  useCanaries(port: CanaryPort | null): void {
    this.#canaries = port;
  }

  /** Egress log lines from a runner (A4b.3): to the listener, or dropped without one; a canary refusal is a trip. */
  egress(connection: RunnerConnection, frame: EgressFrame): void {
    this.#egress?.(connection.runnerId, frame);
    for (const entry of frame.entries) {
      if (entry.reason === 'canary') this.#canaries?.tripped(connection.runnerId, entry);
    }
  }

  /** Stops the project's sandbox on every runner that holds it (a canary trip). */
  async stopProject(projectId: string): Promise<number> {
    let stopped = 0;
    for (const [sandboxId, tracked] of this.#sandboxes) {
      if (tracked.jobId !== `sandbox-${projectId}`) continue;
      const runner = this.#runners.get(tracked.runnerId);
      if (runner === undefined) continue;
      await runner.connection.call({ op: 'stop', args: { sandboxId } }, 30_000);
      stopped += 1;
    }
    return stopped;
  }

  /** The project's last sandbox start (A3.18), or null before one. */
  lastWarmStart(projectId: string): WarmStart | null {
    return this.#warmStarts.get(projectId) ?? null;
  }

  /** The project's warm image state on a runner (A3.18); `wait`: once a build in flight ends. */
  async warmStatus(runnerId: string, projectId: string, wait = false): Promise<WarmStatus> {
    return (await this.call(runnerId, 'warmStatus', { projectId, wait }, wait ? 30 * 60_000 : 30_000)) as WarmStatus;
  }

  /**
   * A2.8: a package install in the project's running sandbox, through its egress proxy, remembered into the project's
   * warm image (the runner rebuilds it, through the same proxy, before it answers).
   */
  async install(runnerId: string, sandboxId: string, step: SetupStep): Promise<InstallResult> {
    return (await this.call(runnerId, 'install', { sandboxId, step }, 45 * 60_000)) as InstallResult;
  }

  /** One vocabulary request to a connected runner (the previews module's port ops); refusals as HttpErrors. */
  async call(runnerId: string, op: string, args: unknown, timeoutMs?: number): Promise<unknown> {
    try {
      return await this.#connected(runnerId).connection.call({ op, args }, timeoutMs);
    } catch (error) {
      throw toHttp(error);
    }
  }

  /** Terminal output or exit from a runner: to the terminal it opened (frames that beat the open's answer wait). */
  stream(connection: RunnerConnection, frame: RunnerStream): void {
    if (frame.kind === 'port.data' || frame.kind === 'port.end') {
      this.#ports?.(connection.runnerId, frame);
      return;
    }
    const terminal = this.#terminals.get(frame.ptyId);
    if (terminal === undefined) {
      const early = this.#early.get(frame.ptyId) ?? [];
      if (early.length < EARLY_FRAMES) early.push(frame);
      this.#early.set(frame.ptyId, early);
      return;
    }
    if (terminal.runnerId !== connection.runnerId) return;
    if (frame.kind === 'pty.exit') this.#terminals.delete(frame.ptyId);
    terminal.listener(frame);
  }

  /** An interactive shell in the sandbox (its output and exit go to `listener`). */
  async ptyOpen(
    runnerId: string,
    sandboxId: string,
    size: { readonly cols: number; readonly rows: number; readonly cwd?: string },
    listener: TerminalListener,
  ): Promise<{ readonly ptyId: string; readonly shell: string }> {
    const runner = this.#connected(runnerId);
    let opened: { readonly ptyId: string; readonly shell: string };
    try {
      opened = (await runner.connection.call({
        op: 'ptyOpen',
        args: { sandboxId, cols: size.cols, rows: size.rows, ...(size.cwd === undefined ? {} : { cwd: size.cwd }) },
      })) as { readonly ptyId: string; readonly shell: string };
    } catch (error) {
      throw toHttp(error);
    }
    this.#terminals.set(opened.ptyId, { runnerId, listener });
    const early = this.#early.get(opened.ptyId) ?? [];
    this.#early.delete(opened.ptyId);
    for (const frame of early) this.stream(runner.connection, frame);
    return opened;
  }

  async ptyInput(runnerId: string, ptyId: string, data: string): Promise<void> {
    try {
      await this.#connected(runnerId).connection.call({ op: 'ptyInput', args: { ptyId, data } });
    } catch (error) {
      throw toHttp(error);
    }
  }

  async ptyResize(runnerId: string, ptyId: string, cols: number, rows: number): Promise<void> {
    try {
      await this.#connected(runnerId).connection.call({ op: 'ptyResize', args: { ptyId, cols, rows } });
    } catch (error) {
      throw toHttp(error);
    }
  }

  async ptyClose(runnerId: string, ptyId: string): Promise<{ readonly exitCode: number | null }> {
    try {
      return (await this.#connected(runnerId).connection.call({ op: 'ptyClose', args: { ptyId } })) as {
        readonly exitCode: number | null;
      };
    } catch (error) {
      throw toHttp(error);
    }
  }

  /** Whether a runner is connected now. */
  isConnected(runnerId: string): boolean {
    return this.#runners.has(runnerId);
  }

  #connected(runnerId: string): { readonly connection: RunnerConnection; readonly info: RunnerInfo } {
    const runner = this.#runners.get(runnerId);
    if (runner === undefined) throw new HttpError('unavailable', 'That runner is not connected.');
    return runner;
  }

  /** An end the runner reported: release the request, put the reason on the card. */
  event(connection: RunnerConnection, event: RunnerEvent): void {
    const tracked = this.#sandboxes.get(event.sandboxId);
    if (tracked === undefined) return;
    if (tracked.runnerId !== connection.runnerId) return;
    this.#sandboxes.delete(event.sandboxId);
    const end: FleetEndReason = event.detail;
    this.#fleet.ended(tracked.machineId, tracked.jobId, tracked.label, end);
    this.#endLease(tracked.jobId);
  }

  /** The project's sandbox on that runner, admitted through its machine's reservation first (may wait). */
  async ensure(input: EnsureSandbox): Promise<SandboxView> {
    if (this.#canaries !== null && (await this.#canaries.blocked(input.project.projectId))) {
      throw new HttpError(
        'forbidden',
        'This project’s sandbox was stopped after a canary credential tried to leave it; someone who manages the project must clear it first.',
      );
    }
    const runner = this.#runners.get(input.runnerId);
    if (runner === undefined) throw new HttpError('unavailable', 'That runner is not connected.');
    const profile = runner.info.profiles[input.profile];
    if (profile === undefined) throw new HttpError('validation', `No profile '${input.profile}' on that runner.`);
    const machineId = this.machineFor(input.runnerId);
    const jobId = `sandbox-${input.project.projectId}`;
    const already = [...this.#sandboxes.values()].some(
      (entry) => entry.jobId === jobId && entry.runnerId === input.runnerId,
    );
    if (!already && this.#gate !== null) {
      const orgId = input.project.scope === 'org' ? input.project.ownerId : null;
      const lease = await this.#gate.acquire({ orgId, projectId: input.project.projectId, jobId, label: input.label });
      this.#leases.set(jobId, lease.id);
    }
    if (!already) {
      await this.#fleet
        .admit(machineId, {
          id: jobId,
          label: input.label,
          request: { memoryBytes: profile.memoryBytes, cores: profile.cpus },
          priority: input.priority,
          projectId: input.project.projectId,
        })
        .catch((error: unknown) => {
          this.#endLease(jobId);
          throw error;
        });
    }
    try {
      const egress = this.#withCanaries(input.project.projectId, input.egress);
      const view = (await runner.connection.call({
        op: 'ensureSandbox',
        args: {
          project: input.project,
          profile: input.profile,
          lease: randomUUID(),
          ...(egress === undefined ? {} : { egress }),
        },
      })) as SandboxView;
      this.track(input.runnerId, view, input.label);
      if (view.warm !== undefined) this.#warmStarts.set(input.project.projectId, view.warm);
      return view;
    } catch (error) {
      if (!already) {
        this.#fleet.release(machineId, jobId);
        this.#endLease(jobId);
      }
      throw toHttp(error);
    }
  }

  /** The project's egress policy with its canaries added (A3.19; at most the proxy's limit). */
  #withCanaries(projectId: string, egress: EgressPolicyInput | undefined): EgressPolicyInput | undefined {
    if (egress === undefined || this.#canaries === null) return egress;
    const canaries = [...new Set([...(egress.canaries ?? []), ...this.#canaries.canaries(projectId)])];
    return { ...egress, canaries: canaries.slice(0, MAX_CANARIES) };
  }

  async exec(
    runnerId: string,
    sandboxId: string,
    argv: readonly string[],
    cwd = '/work',
    timeoutSeconds?: number,
    /** Variables for the exec's own environment (A3.14's project secrets); never in the argv. */
    env: Readonly<Record<string, string>> = {},
  ): Promise<ExecResult> {
    const runner = this.#runners.get(runnerId);
    if (runner === undefined) throw new HttpError('unavailable', 'That runner is not connected.');
    try {
      return (await runner.connection.call(
        {
          op: 'exec',
          args: {
            sandboxId,
            argv,
            cwd,
            ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
            ...(Object.keys(env).length === 0 ? {} : { env }),
          },
        },
        ((timeoutSeconds ?? 1800) + 30) * 1000,
      )) as ExecResult;
    } catch (error) {
      throw toHttp(error);
    }
  }

  /** Each running sandbox's memory, for the board's bar. */
  async measure(): Promise<void> {
    await Promise.all(
      [...this.#sandboxes.entries()].map(async ([sandboxId, tracked]) => {
        const runner = this.#runners.get(tracked.runnerId);
        if (runner === undefined) return;
        try {
          const stats = (await runner.connection.call({ op: 'stats', args: { sandboxId } }, 5000)) as {
            readonly memoryBytes: number | null;
          };
          this.#fleet.measure(tracked.machineId, tracked.jobId, stats.memoryBytes);
        } catch {
          this.#fleet.measure(tracked.machineId, tracked.jobId, null);
        }
      }),
    );
  }

  private track(runnerId: string, view: SandboxView, label: string): Tracked {
    const tracked: Tracked = {
      runnerId,
      machineId: this.machineFor(runnerId),
      jobId: `sandbox-${view.projectId ?? view.sandboxId}`,
      label,
    };
    // A project's sandbox remade (its network mode changed, A4b.3) keeps its fleet job: the old id is forgotten, or
    // it would count as the job's sandbox forever and the project would never be admitted again after it ends.
    for (const [id, entry] of this.#sandboxes) {
      if (id !== view.sandboxId && entry.runnerId === runnerId && entry.jobId === tracked.jobId)
        this.#sandboxes.delete(id);
    }
    this.#sandboxes.set(view.sandboxId, tracked);
    return tracked;
  }
}

function toHttp(error: unknown): Error {
  if (!(error instanceof RunnerCallError)) return error instanceof Error ? error : new Error(String(error));
  const code =
    error.code === 'invalid'
      ? 'validation'
      : error.code === 'refused'
        ? 'forbidden'
        : error.code === 'not_found'
          ? 'not_found'
          : 'unavailable';
  return new HttpError(code, error.message);
}
