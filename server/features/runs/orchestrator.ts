/**
 * One run, start to teardown (DESIGN.md § Multi-machine test runs):
 *
 *   for each start group (lowest order first):
 *     hold each role's request on its machine (the fleet's placement), open its host, hand it the addresses of the
 *     roles started before it, start its command; then wait until every role of the group is READY
 *   watch: every `exit` role must finish with 0; a failure, a `teardown` role ending early, stop or the timeout end it
 *   teardown (always, whatever ended it): kill every process, read back the artifacts, close every host (its
 *   sandbox, its lease, its folder), finish the run's shared hosts, release every placement
 *
 * The steps are protected methods so verify-runs' mutants (server/features/runs/verify/mutants.ts) can weaken exactly one.
 */
import { addressesFor, relayPeers, shownAddress, type PlacedRole } from './addresses.ts';
import type { RunNetworkMode } from '../../../src/api/contract/runs.ts';
import { collectArtifacts } from './collect.ts';
import { addEvent, appendOutput, type RoleRecord, type RunRecord } from './record.ts';
import { networkOf, readinessSecondsOf, startGroups } from './spec.ts';
import { RoleLost, type RoleHostProvider } from './types.ts';

/** Holds a role's request on its machine while the run lives. null: the fleet does not know that machine. */
export interface RunPlacementPort {
  hold(run: RunRecord, role: RoleRecord, signal: AbortSignal): Promise<string | null>;
  release(ticketId: string): Promise<void>;
}

export interface OrchestratorDeps {
  readonly hosts: RoleHostProvider;
  readonly placement: RunPlacementPort | null;
  readonly now: () => number;
  /** Between reads of the roles' output and state. */
  readonly pollMs: number;
  /** A readiness command is run at most this often. */
  readonly probeMs?: number;
  readonly onChange?: (run: RunRecord) => void;
}

class RunEnded extends Error {}

/** Read through a call, so a check after an `await` is not narrowed away by one before it. */
const aborted = (signal: AbortSignal): boolean => signal.aborted;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export class RunOrchestrator {
  protected readonly deps: OrchestratorDeps;
  #failure = new WeakMap<RunRecord, string>();

  constructor(deps: OrchestratorDeps) {
    this.deps = deps;
  }

  /** Runs `run` to its end; never throws (the run's state says how it ended). */
  async execute(run: RunRecord): Promise<void> {
    const signal = run.abort.signal;
    const timer = setTimeout(() => {
      run.endCause ??= 'timed_out';
      addEvent(run, this.deps.now(), 'timeout', null, `Timed out after ${String(run.request.timeoutSeconds)} s.`);
      run.abort.abort();
    }, run.request.timeoutSeconds * 1000);
    try {
      for (const group of this.groups(run)) {
        // Settled, never raced: a role still opening its host when another fails must be closed by the teardown too.
        const started = await Promise.allSettled(group.map((role) => this.start(run, role, signal)));
        if (started.some((result) => result.status === 'rejected')) throw new RunEnded();
        await this.waitReady(run, group, signal);
      }
      run.state = 'running';
      this.changed(run);
      await this.watch(run, signal);
    } catch (error) {
      if (!(error instanceof RunEnded) && !signal.aborted)
        this.fail(run, null, error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(timer);
      await this.teardown(run);
      run.state = run.endCause ?? (this.#failure.has(run) ? 'failed' : 'passed');
      run.endedAt = this.deps.now();
      this.changed(run);
    }
  }

  protected groups(run: RunRecord): readonly (readonly RoleRecord[])[] {
    return startGroups(run.request.roles).map((group) =>
      group.map((spec) => run.roles.get(spec.name)).filter((role): role is RoleRecord => role !== undefined),
    );
  }

  /** The roles already started, as the address book sees them. */
  protected earlier(run: RunRecord, role: RoleRecord): PlacedRole[] {
    return [...run.roles.values()]
      .filter((other) => other.host !== null && other.spec.order < role.spec.order)
      .map((other) => placed(other));
  }

  protected async start(run: RunRecord, role: RoleRecord, signal: AbortSignal): Promise<void> {
    role.state = 'placing';
    this.changed(run);
    role.ticketId = (await this.deps.placement?.hold(run, role, signal)) ?? null;
    if (aborted(signal)) throw new RunEnded();
    let host;
    try {
      host = await this.deps.hosts.open(
        {
          runId: run.id,
          projectId: run.projectId,
          userId: run.userId,
          serverAdmin: run.serverAdmin,
          sourceDir: run.sourceDir,
          role: role.spec,
          network: networkOf(run.request),
          sessionId: run.sessionId,
        },
        signal,
      );
    } catch (error) {
      if (!aborted(signal)) this.fail(run, role, error instanceof Error ? error.message : String(error));
      throw new RunEnded();
    }
    role.host = host;
    role.placement = host.placement;
    role.machineId = host.machineId;
    role.machineName = host.machineName;
    addEvent(run, this.deps.now(), 'placed', role.spec.name, `On ${host.machineName} (${host.placement}).`);
    if (aborted(signal)) throw new RunEnded();
    const mode = networkOf(run.request);
    const self = placed(role);
    role.address = shownAddress(self, mode);
    try {
      await this.bridge(run, role, signal);
    } catch (error) {
      if (!aborted(signal)) this.fail(run, role, error instanceof Error ? error.message : String(error));
      throw new RunEnded();
    }
    const { env, edges } = this.handOut(self, this.earlier(run, role), mode);
    run.edges.push(...edges);
    for (const edge of edges.filter((candidate) => !candidate.reachable)) {
      addEvent(
        run,
        this.deps.now(),
        'unreachable',
        role.spec.name,
        `${edge.provider} cannot be reached from here: ${edge.why ?? 'no route'} ${edge.variable} is not set.`,
      );
    }
    role.state = 'starting';
    try {
      role.procId = await host.spawn(role.spec.command, { RUN_ID: run.id, RUN_ROLE: role.spec.name, ...env }, signal);
    } catch (error) {
      if (!aborted(signal)) this.fail(run, role, error instanceof Error ? error.message : String(error));
      throw new RunEnded();
    }
    role.startedAt = this.deps.now();
    addEvent(run, role.startedAt, 'started', role.spec.name, role.spec.command.slice(0, 200));
    this.changed(run);
  }

  /** The addresses a role starts with, by the run's mode (./addresses.ts decides; verify's `wide-addresses` widens). */
  protected handOut(
    self: PlacedRole,
    earlier: readonly PlacedRole[],
    mode: RunNetworkMode,
  ): ReturnType<typeof addressesFor> {
    return addressesFor(self, earlier, mode);
  }

  /**
   * A Direct role on a worker joins the run network (`run` mode) through a peer relay, so the server host's sandbox
   * roles reach it as `<role>:<port>` (./addresses.ts › relayPeers). Only when the run has a sandbox role there.
   */
  protected async bridge(run: RunRecord, role: RoleRecord, signal: AbortSignal): Promise<void> {
    const peer = relayPeers(networkOf(run.request), [placed(role)])[0];
    if (peer?.port === undefined || peer.port === null || peer.lanHost === null) return;
    if (!run.request.roles.some((spec) => spec.machineId === null)) return;
    if (this.deps.hosts.bridge === undefined) throw new Error('This server has no run network for its sandboxes.');
    await this.deps.hosts.bridge(
      { runId: run.id, projectId: run.projectId, alias: peer.name, port: peer.port, host: peer.lanHost },
      signal,
    );
    addEvent(
      run,
      this.deps.now(),
      'placed',
      role.spec.name,
      `Joined the run network through a relay to ${peer.lanHost}.`,
    );
  }

  /** Waits until every role of `group` is ready (an `exit` role that already finished with 0 counts). */
  protected async waitReady(run: RunRecord, group: readonly RoleRecord[], signal: AbortSignal): Promise<void> {
    const limitMs = readinessSecondsOf(run.request) * 1000;
    const lastProbe = new Map<string, number>();
    for (;;) {
      await this.pump(run, signal);
      let pending = 0;
      for (const role of group) {
        if (role.readyAt !== null || role.state === 'exited' || role.state === 'failed') continue;
        if (await this.isReady(role, lastProbe, signal)) {
          role.readyAt = this.deps.now();
          role.state = 'ready';
          addEvent(run, role.readyAt, 'ready', role.spec.name, 'Ready.');
          this.changed(run);
          continue;
        }
        if (role.startedAt !== null && this.deps.now() - role.startedAt > limitMs) {
          this.fail(run, role, `Not ready within ${String(limitMs / 1000)} s.`);
        }
        pending += 1;
      }
      this.check(run, signal);
      if (pending === 0) return;
      await sleep(this.deps.pollMs, signal);
    }
  }

  protected async isReady(role: RoleRecord, lastProbe: Map<string, number>, signal: AbortSignal): Promise<boolean> {
    const readiness = role.spec.readiness;
    if (readiness.kind === 'none') return true;
    if (readiness.kind === 'output') return new RegExp(readiness.pattern, 'm').test(role.output);
    const now = this.deps.now();
    if (now - (lastProbe.get(role.spec.name) ?? 0) < (this.deps.probeMs ?? 1000)) return false;
    lastProbe.set(role.spec.name, now);
    return role.host?.probe(readiness.command, { RUN_ROLE: role.spec.name }, signal) ?? false;
  }

  /** Until every `exit` role finished with 0 (passed), or something ended the run. */
  protected async watch(run: RunRecord, signal: AbortSignal): Promise<void> {
    for (;;) {
      await this.pump(run, signal);
      this.check(run, signal);
      const open = [...run.roles.values()].filter((role) => role.spec.until === 'exit' && role.state !== 'exited');
      if (open.length === 0) return;
      await sleep(this.deps.pollMs, signal);
    }
  }

  /** Reads every running role's new output and notes the ones that ended. */
  protected async pump(run: RunRecord, signal: AbortSignal): Promise<void> {
    await Promise.all(
      [...run.roles.values()].map(async (role) => {
        if (role.host === null || role.procId === null || role.endedAt !== null) return;
        const read = await role.host.read(role.procId, role.offset, signal).catch((error: unknown) => {
          // Its machine is gone (A4.6): the role failed; any other read error is tried again next tick.
          if (error instanceof RoleLost && role.endedAt === null) this.fail(run, role, error.message);
          return null;
        });
        if (read === null) return;
        appendOutput(role, read.data);
        role.offset = read.nextOffset;
        if (read.state === 'running') return;
        role.endedAt = this.deps.now();
        role.exitCode = read.exitCode;
        if (role.spec.until === 'exit' && read.exitCode === 0) {
          role.state = 'exited';
          addEvent(run, role.endedAt, 'exited', role.spec.name, 'Exited with 0.');
        } else if (role.spec.until === 'exit') {
          this.fail(run, role, `Exited with ${read.exitCode === null ? 'a signal' : String(read.exitCode)}.`);
        } else {
          this.fail(run, role, 'Ended before the run did.');
        }
        this.changed(run);
      }),
    );
  }

  protected check(run: RunRecord, signal: AbortSignal): void {
    if (signal.aborted || this.#failure.has(run)) throw new RunEnded();
  }

  protected fail(run: RunRecord, role: RoleRecord | null, reason: string): void {
    if (role !== null) {
      role.state = 'failed';
      role.reason = reason;
      role.endedAt ??= this.deps.now();
    }
    if (!this.#failure.has(run)) this.#failure.set(run, reason);
    addEvent(run, this.deps.now(), 'failed', role?.spec.name ?? null, reason);
    this.changed(run);
  }

  /** Kill every process, read the artifacts back, close every host, finish the run, release every placement. */
  protected async teardown(run: RunRecord): Promise<void> {
    run.state = 'collecting';
    this.changed(run);
    const roles = [...run.roles.values()];
    await Promise.all(
      roles.map(async (role) => {
        if (role.host === null || role.procId === null) return;
        if (role.endedAt === null) {
          await role.host.kill(role.procId).catch(() => undefined);
          const last = await role.host.read(role.procId, role.offset, AbortSignal.timeout(5_000)).catch(() => null);
          if (last !== null) appendOutput(role, last.data);
          role.endedAt = this.deps.now();
          if (role.state !== 'failed') {
            role.state = 'stopped';
            role.reason = run.endCause === 'timed_out' ? 'Torn down at the timeout.' : 'Torn down when the run ended.';
          }
        }
      }),
    );
    await this.collect(run, roles);
    let closed = 0;
    for (const role of roles) {
      if (role.host !== null) {
        await role.host.close();
        closed += 1;
      }
      if (role.state === 'waiting' || role.state === 'placing') role.state = 'stopped';
      if (role.ticketId !== null) await this.deps.placement?.release(role.ticketId).catch(() => undefined);
    }
    await this.deps.hosts.finish(run.id).catch(() => undefined);
    addEvent(run, this.deps.now(), 'teardown', null, `Torn down: ${String(closed)} role hosts closed.`);
  }

  protected async collect(run: RunRecord, roles: readonly RoleRecord[]): Promise<void> {
    await collectArtifacts(run, roles, this.deps.now);
  }

  protected changed(run: RunRecord): void {
    this.deps.onChange?.(run);
  }
}

function placed(role: RoleRecord): PlacedRole {
  return {
    name: role.spec.name,
    placement: role.placement,
    unit: role.host?.unit ?? `none:${role.spec.name}`,
    lanHost: role.host?.lanHost ?? null,
    port: role.spec.port,
  };
}
