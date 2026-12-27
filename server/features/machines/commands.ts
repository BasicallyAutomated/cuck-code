/**
 * One command on a machine (L.20, `POST /v1/machines/:machineId/commands`), on the road its job needs:
 *
 *  - `tool`: a tool call (`cmd.run`) in a lease opened for it (./service.ts `startLease`), at the level asked (Sandbox
 *    by default). On an AutoHUB agent the hub decides that lease and the road: the agent's tool-host on the LAN when
 *    the hub offers it and this app's worker gateway serves (the agent dials the gateway with the app's own code),
 *    else relayed through the hub. On a machine paired here, its own connection.
 *  - `shell`: a command over an AutoHUB agent's own reverse-tunnel SSH (shells, files, services, machine settings),
 *    in a Full lease the hub grants for it (./service.ts `startShellLease`, ./hub-agents.ts `ssh`). A machine paired
 *    here has no SSH road (it runs commands as tool calls).
 *
 * Either way the lease ends with the command and is audited like every lease call (its tool and the program's name,
 * never the command line). The kill switch, a revoke or the hub closing the lease ends it mid-command.
 *
 * Nothing here waits without end (./call-deadline.ts): the person's Stop (`signal`) answers `cancelled_by_person`
 * at once, the lease ending under the command `lease_ended`, and a machine that does not answer (no hello within its
 * deadline, no result within the command's own timeout and a grace, no connection for the grace)
 * `machine_not_answering`. Every one of them ends the lease.
 *
 * `openTerminal` (cc232) is the interactive counterpart of a shell: a PTY over the agent's SSH in a Full lease of its
 * own (`lease.term.*`), shaped as the code module's terminal (`OpenedWorkerTerminal`, ./terminal.ts), so a terminal
 * panel streams it like any other; the lease ends with the terminal, audited `ssh.terminal`.
 */
import { randomUUID } from 'node:crypto';
import type {
  MachineCommandRoad,
  RunMachineCommandRequest,
  RunMachineCommandResult,
} from '../../../src/api/contract/index.ts';
import type { CmdRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { HubAgents } from './hub-agents.ts';
import type { OpenedWorkerTerminal, WorkerTerminalSink } from './terminal.ts';
import { DEFAULT_LIMITS } from '../../../packages/tool-host/src/protocol/limits.ts';
import { callEndedMessage, machineCallSeams, untilAnswered } from './call-deadline.ts';
import { auditTarget, heartbeatLease, type LeaseEnd, type LeasedHost } from './leases.ts';
import type { MachinesDb } from './repo.ts';
import {
  MachineCallEnded,
  MachineRefusal,
  NoToolHostRefusal,
  TOOL_HOST_CLOSED,
  type Actor,
  type MachinesService,
} from './service.ts';

/** What a command's caller may pass besides the command: the person's Stop, and where its output goes live. */
export interface RunCommandOptions {
  readonly signal?: AbortSignal;
  /** The command's output as it arrives (the tool road; the shell road too, when the hub agreed `sshOutputStream`). */
  readonly onOutput?: (data: string) => void;
  /**
   * What actually runs, when it differs from `request.command` (the swarm's SSH set-up wraps it: ./swarm-ssh/). The
   * audit and the lease's purpose still name `request.command`'s program.
   */
  readonly wrapped?: string;
  /** stdin for the command (the tool road only: the swarm's SSH bundle). */
  readonly stdin?: string;
  /** Hears that the command waits for a free slot on the machine (an AutoHUB agent's; said once, before it runs). */
  readonly onWaiting?: (note: string) => void;
}

/**
 * A shell command with no `timeoutMs` of its own is stopped after this long. AutoHUB answers a shell only at its end
 * (no output arrives before), so this is also how long one that prints nothing may sit silent; stopped silent, it
 * answers `still_running_no_output` (apphost, 2026-11-25: two silent steps sat for the full 120 s).
 */
export const SHELL_QUIET_DEADLINE_MS = 60_000;

/** How long a tool call's result may take: the command's own timeout (as the tool host caps it), plus the grace. */
export function commandDeadlineMs(timeoutMs: number | undefined): number {
  const own = Math.min(timeoutMs ?? DEFAULT_LIMITS.defaultCommandTimeoutMs, DEFAULT_LIMITS.maxCommandTimeoutMs);
  return own + machineCallSeams.graceMs();
}

/** How often a held shell lease beats (./leases.ts LEASE_HEARTBEAT_TTL_MS is three missed beats). */
export const HELD_SHELL_BEAT_MS = 10_000;

/** A Full lease over an AutoHUB agent's SSH held for a run of commands (`MachineCommands.openShell`). */
export interface HeldShell {
  run(
    command: string,
    options: { readonly signal?: AbortSignal; readonly timeoutMs?: number },
  ): Promise<{ readonly exitCode: number | null; readonly output: string; readonly truncated: boolean }>;
  close(): Promise<void>;
}

/** The tool the audit names for a command over an agent's SSH. */
export const SSH_AUDIT_TOOL = 'ssh.run';
/** The tool the audit names for an interactive terminal over an agent's SSH (cc232). */
export const SSH_TERMINAL_AUDIT_TOOL = 'ssh.terminal';

export class MachineCommands {
  readonly #machines: MachinesService;
  readonly #hub: HubAgents | null;
  readonly #db: MachinesDb;

  constructor(options: {
    readonly machines: MachinesService;
    readonly hub: HubAgents | null;
    readonly db: MachinesDb;
  }) {
    this.#machines = options.machines;
    this.#hub = options.hub;
    this.#db = options.db;
  }

  /** An interactive terminal over an AutoHUB agent's SSH (cc232; `openAgentTerminal` below). */
  openTerminal(
    actor: Actor,
    machineId: string,
    size: { readonly cols: number; readonly rows: number; readonly command?: string },
    sink: WorkerTerminalSink,
  ): Promise<OpenedWorkerTerminal> {
    return this.#sshTerminal(actor, machineId, size, sink).then(
      (opened) =>
        opened ??
        openAgentTerminal({ machines: this.#machines, hub: this.#hub, db: this.#db }, actor, machineId, size, sink),
    );
  }

  /** An SSH machine's terminal (./service.ts `openSshTerminal`), audited `ssh.terminal`; null for any other machine. */
  async #sshTerminal(
    actor: Actor,
    machineId: string,
    size: { readonly cols: number; readonly rows: number },
    sink: WorkerTerminalSink,
  ): Promise<OpenedWorkerTerminal | null> {
    const ssh = await this.#machines.ssh?.record(machineId);
    if (ssh === undefined || ssh === null) return null;
    const terminal = await this.#machines.openSshTerminal(actor, machineId, size, sink);
    await this.#db
      .insertInto('machine_tool_audit')
      .values({ lease_id: terminal.leaseId, tool: SSH_TERMINAL_AUDIT_TOOL, target: 'shell', ok: true })
      .execute();
    return {
      shell: '',
      terminalId: terminal.ptyId,
      input: (data) => terminal.input(data),
      resize: (cols, rows) => terminal.resize(cols, rows),
      close: () => terminal.close(),
    };
  }

  /**
   * A lease held open for a run of tool calls (`copy_files`' FileHost, ./files/remote.ts; the swarm's SSH set-up,
   * ./swarm-ssh/): at `level` in `root`, every call audited like any lease call, ended by `close`. Stop while it opens
   * answers at once; a machine that closed before its tool host said hello is said as such (NoToolHostRefusal).
   */
  async openHost(
    actor: Actor,
    machineId: string,
    request: { readonly level: 'sandbox' | 'direct'; readonly root: string; readonly purpose: string },
    signal?: AbortSignal,
  ): Promise<{ readonly host: LeasedHost; readonly road: MachineCommandRoad; close(): Promise<void> }> {
    const name = await this.#nameOf(machineId);
    const starting = this.#machines.startLease(actor, {
      machineId,
      level: request.level,
      purpose: request.purpose,
      root: request.root,
      mode: 'acceptEdits',
      // The call it serves was decided by the session's gate already.
      onPermission: () => Promise.resolve('allow_once'),
      ...(signal === undefined ? {} : { signal }),
    });
    const host: LeasedHost = await untilAnswered(starting, {
      machineName: name,
      signal,
      deadlineMs: null,
      shellRoad: this.#shellRoad(machineId),
      onGiveUp: () => {
        void starting.then(
          (late) => this.#machines.endLease(late.lease.id, actor, 'done'),
          () => undefined,
        );
      },
    }).catch((error: unknown) => {
      if (error instanceof Error && error.message === TOOL_HOST_CLOSED) {
        if (this.#hub === null)
          throw new MachineRefusal(
            'unavailable',
            'The machine closed the connection before it could take a tool call.',
          );
        throw new NoToolHostRefusal();
      }
      throw error;
    });
    const leaseId = host.lease.id;
    const ssh = await this.#machines.ssh?.record(machineId);
    const road: MachineCommandRoad =
      ssh !== undefined && ssh !== null ? 'ssh' : (this.#machines.roadOfLease(leaseId) ?? 'worker');
    let closed = false;
    return {
      host,
      road,
      close: async () => {
        if (closed) return;
        closed = true;
        await this.#machines.endLease(leaseId, actor, 'done').catch(() => undefined);
      },
    };
  }

  /**
   * A Full lease over an AutoHUB agent's SSH held for a run of commands (copy_files' shell road, ./files/remote.ts):
   * the lease is taken ONCE (here and at the hub), every command runs on it (each audited `ssh.run`), its heartbeat
   * beats while it is held, and `close` ends it. The hub ending it (a revoke, its kill switch) fails what runs and
   * what follows; it is never taken again behind the person's back.
   */
  async openShell(actor: Actor, machineId: string, purpose: string): Promise<HeldShell> {
    const hub = this.#shellHub(machineId);
    const shell = await this.#machines.startShellLease(actor, { machineId, purpose });
    const leaseId = shell.lease.id;
    const held = await hub.sshLease({ leaseId, machineId }).catch(async (error: unknown) => {
      await shell.finish(true);
      throw error;
    });
    const name = await this.#nameOf(machineId);
    const beat = (): Promise<boolean> => heartbeatLease(this.#db, leaseId, new Date()).catch(() => false);
    const timer = setInterval(() => void beat(), HELD_SHELL_BEAT_MS);
    timer.unref();
    let failed = false;
    let closed = false;
    return {
      run: async (command, options) => {
        if (closed || shell.signal.aborted)
          throw new MachineRefusal('unavailable', `The lease on ${name} ended; ask for the same thing again.`);
        const done = await this.#auditShell(leaseId, command);
        let ok = false;
        try {
          const stop = options.signal === undefined ? shell.signal : AbortSignal.any([shell.signal, options.signal]);
          const outcome = await untilAnswered(
            held.run({
              command,
              signal: stop,
              ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
            }),
            { machineName: name, signal: options.signal, lease: shell.signal, deadlineMs: null },
          );
          ok = true;
          await beat();
          return { exitCode: outcome.exitCode, output: outcome.output, truncated: outcome.truncated };
        } finally {
          if (!ok) failed = true;
          await done(ok);
        }
      },
      close: async () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        held.close();
        await shell.finish(failed);
      },
    };
  }

  /** The hub, when it offers this agent's SSH. */
  #shellHub(machineId: string): HubAgents {
    const hub = this.#hub;
    const entry = hub?.entry(machineId);
    if (hub === null || entry === undefined)
      throw new MachineRefusal('unsupported', 'SSH is the AutoHUB agents’ road; run it as a tool call here.');
    if (!entry.routes.includes('ssh'))
      throw new MachineRefusal('unsupported', 'AutoHUB offers no SSH road to this agent; run it as a tool call.');
    return hub;
  }

  /** A command over an agent's SSH, audited before it is sent; `done` marks it ok or failed. */
  async #auditShell(leaseId: string, command: string): Promise<(ok: boolean) => Promise<void>> {
    const audit = await this.#db
      .insertInto('machine_tool_audit')
      .values({ lease_id: leaseId, tool: SSH_AUDIT_TOOL, target: auditTarget('cmd.run', { command }), ok: null })
      .returning('id')
      .executeTakeFirstOrThrow();
    return async (ok) => {
      await this.#db.updateTable('machine_tool_audit').set({ ok }).where('id', '=', audit.id).execute();
    };
  }

  /** One command over an AutoHUB agent's SSH (the shell road), for callers that only need its answer. */
  shellCommand(
    actor: Actor,
    machineId: string,
    command: string,
    options: RunCommandOptions & { readonly timeoutMs?: number } = {},
  ): Promise<RunMachineCommandResult> {
    return this.#shell(
      actor,
      machineId,
      { command, job: 'shell', ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }) },
      options,
    );
  }

  async run(
    actor: Actor,
    machineId: string,
    request: RunMachineCommandRequest,
    options: RunCommandOptions = {},
  ): Promise<RunMachineCommandResult> {
    // An SSH machine (./ssh/): both jobs are a `cmd.run` over its SSH from here; a shell is one at Full, in its folder.
    const ssh = await this.#machines.ssh?.record(machineId);
    if (ssh !== undefined && ssh !== null) {
      if (request.job === 'shell')
        return this.#tool(actor, machineId, { ...request, level: 'full', root: ssh.folder }, options, 'ssh');
      return this.#tool(
        actor,
        machineId,
        { ...request, root: request.root ?? ssh.folder, level: request.level ?? 'direct' },
        options,
        'ssh',
      );
    }
    return request.job === 'shell'
      ? this.#shell(actor, machineId, request, options)
      : this.#tool(actor, machineId, request, options);
  }

  /** The machine's name for a sentence the model reads (its id when it cannot be read). */
  async #nameOf(machineId: string): Promise<string> {
    return this.#machines.machine(machineId).then(
      (machine) => machine.name,
      () => machineId,
    );
  }

  /** Whether a shell road reaches the machine (said when it does not answer a tool call). */
  #shellRoad(machineId: string): boolean {
    return this.#hub?.entry(machineId)?.routes.includes('ssh') === true;
  }

  /**
   * The level a tool call runs at when none is asked: the machine's sandbox, or Direct where it places no sandboxes
   * (a built-in AutoHUB worker until A5.36) and its level allows Direct; a Sandbox lease there would only be refused.
   */
  async #defaultLevel(actor: Actor, machineId: string): Promise<'sandbox' | 'direct'> {
    if ((await this.#machines.machine(machineId)).sandboxes) return 'sandbox';
    const level = (await this.#machines.levelOf(machineId, actor)).level;
    return level === 'direct' || level === 'full' ? 'direct' : 'sandbox';
  }

  async #tool(
    actor: Actor,
    machineId: string,
    request: RunMachineCommandRequest,
    options: RunCommandOptions,
    over?: 'ssh',
  ): Promise<RunMachineCommandResult> {
    if (request.root === undefined)
      throw new MachineRefusal(
        'unsupported',
        this.#hub?.entry(machineId)?.routes.includes('ssh') === true
          ? 'A tool call needs the folder it runs in: give `root` (run_on_machine’s `folder`), a path on the machine, or send the command as a shell.'
          : 'A tool call needs the folder it runs in: give `root` (run_on_machine’s `folder`), a path on the machine.',
      );
    if (request.level === 'full' && over !== 'ssh')
      throw new MachineRefusal('unsupported', 'Full runs over the agent’s SSH: send the command as a shell.');
    const signal = options.signal;
    const name = await this.#nameOf(machineId);
    const shellRoad = this.#shellRoad(machineId);
    const starting = this.#machines.startLease(actor, {
      machineId,
      level: request.level ?? (await this.#defaultLevel(actor, machineId)),
      purpose: `command: ${auditTarget('cmd.run', { command: request.command }) ?? 'command'}`,
      root: request.root,
      mode: 'acceptEdits',
      // The person sent this very command: it is their decision, not a model's to be asked about.
      onPermission: () => Promise.resolve('allow_once'),
      ...(signal === undefined ? {} : { signal }),
      ...(options.onWaiting === undefined ? {} : { onWaiting: options.onWaiting }),
    });
    // Stop while the lease opens answers at once; a lease that opens after that is ended, never used.
    const host: LeasedHost = await untilAnswered(starting, {
      machineName: name,
      signal,
      deadlineMs: null,
      shellRoad,
      onGiveUp: () => {
        void starting.then(
          (late) => this.#machines.endLease(late.lease.id, actor, 'done'),
          () => undefined,
        );
      },
    }).catch((error: unknown) => {
      // The machine took the lease and then closed it before its tool host said hello: an AutoHUB agent without
      // the tool-host worker does that (./service.ts says so as NoToolHostRefusal on the hub's road). Said as such,
      // not a bare 500 (overnight 2026-11-19).
      if (error instanceof Error && error.message === TOOL_HOST_CLOSED) {
        if (this.#hub === null)
          throw new MachineRefusal(
            'unavailable',
            'The machine closed the connection before it could take a tool call.',
          );
        throw new NoToolHostRefusal();
      }
      throw error;
    });
    const leaseId = host.lease.id;
    const road: MachineCommandRoad = over ?? this.#machines.roadOfLease(leaseId) ?? 'worker';
    let end: LeaseEnd = 'done';
    try {
      const result = await untilAnswered(
        host.call(
          {
            id: randomUUID(),
            tool: 'cmd.run',
            input: {
              command: options.wrapped ?? request.command,
              ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
              ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
            },
          },
          // Stop also tells the worker to stop the command (`cancel`), beside ending the lease below. Its output goes
          // to the caller as it arrives (the turn's live card).
          {
            ...(signal === undefined ? {} : { signal }),
            onEvent: (event) => {
              if (event.kind === 'output') options.onOutput?.(event.data);
            },
          },
        ),
        {
          machineName: name,
          signal,
          lease: this.#machines.leaseSignal(leaseId),
          deadlineMs: commandDeadlineMs(request.timeoutMs),
          // A worker that reconnects keeps the call (its journal resumes it); one gone for the grace has not answered.
          connected: () => this.#machines.liveLease(leaseId)?.link.connected !== false,
          shellRoad,
          onGiveUp: (reason) => {
            if (reason === 'machine_not_answering') end = 'error';
          },
        },
      );
      if (!result.ok) return failed(road, leaseId, result.error.message);
      // The host answered the call it was sent: `cmd.run`'s output.
      const output = result.output as CmdRunOutput;
      return {
        road,
        leaseId,
        ran: true,
        exitCode: output.exitCode,
        output: output.stdout + output.stderr,
        truncated: output.truncated,
        ms: output.durationMs,
        error: null,
      };
    } finally {
      await this.#machines.endLease(leaseId, actor, end).catch(() => undefined);
    }
  }

  async #shell(
    actor: Actor,
    machineId: string,
    request: RunMachineCommandRequest,
    options: RunCommandOptions,
  ): Promise<RunMachineCommandResult> {
    const hub = this.#shellHub(machineId);
    const shell = await this.#machines.startShellLease(actor, {
      machineId,
      purpose: `shell: ${auditTarget('cmd.run', { command: request.command }) ?? 'command'}`,
    });
    const leaseId = shell.lease.id;
    const done = await this.#auditShell(leaseId, request.command);
    let ok = false;
    // The person's Stop ends it as the lease's end does (closing the lease stops the command at the hub).
    const stop = options.signal === undefined ? shell.signal : AbortSignal.any([shell.signal, options.signal]);
    const name = await this.#nameOf(machineId);
    try {
      const outcome = await untilAnswered(
        hub.ssh({
          leaseId,
          machineId,
          command: options.wrapped ?? request.command,
          signal: stop,
          timeoutMs: request.timeoutMs ?? SHELL_QUIET_DEADLINE_MS,
          ...(options.onOutput === undefined ? {} : { onOutput: options.onOutput }),
          ...(options.onWaiting === undefined ? {} : { onWaiting: options.onWaiting }),
        }),
        // The hub's own deadline bounds the command (its timeout and 15 s); these answer Stop and the lease's end.
        { machineName: name, signal: options.signal, lease: shell.signal, deadlineMs: null },
      );
      // Stopped at the default deadline having printed nothing: said as what it is, with what to do instead.
      if (
        request.timeoutMs === undefined &&
        outcome.killedBy === 'timeout' &&
        outcome.exitCode === null &&
        outcome.output.trim() === ''
      ) {
        ok = true;
        throw new MachineCallEnded(
          'still_running_no_output',
          callEndedMessage('still_running_no_output', name, { quietMs: SHELL_QUIET_DEADLINE_MS }),
        );
      }
      ok = true;
      return {
        road: 'ssh',
        leaseId,
        ran: true,
        exitCode: outcome.exitCode,
        output: outcome.output,
        truncated: outcome.truncated,
        ms: outcome.ms,
        error: outcome.killedBy === null ? null : `stopped (${outcome.killedBy})`,
      };
    } finally {
      await done(ok);
      await shell.finish(!ok);
    }
  }
}

/**
 * An interactive terminal over an AutoHUB agent's SSH (cc232): a Full lease of its own the hub grants, audited
 * `ssh.terminal`, ended with the terminal (its shell exiting, a close here, or the hub closing the lease).
 */
export async function openAgentTerminal(
  options: { readonly machines: MachinesService; readonly hub: HubAgents | null; readonly db: MachinesDb },
  actor: Actor,
  machineId: string,
  size: { readonly cols: number; readonly rows: number; readonly command?: string },
  sink: WorkerTerminalSink,
): Promise<OpenedWorkerTerminal> {
  const hub = options.hub;
  const entry = hub?.entry(machineId);
  if (hub === null || entry === undefined)
    throw new MachineRefusal('unsupported', 'An SSH terminal is the AutoHUB agents’ road.');
  if (!entry.routes.includes('ssh'))
    throw new MachineRefusal('unsupported', 'AutoHUB offers no SSH road to this agent.');
  const shell = await options.machines.startShellLease(actor, { machineId, purpose: 'terminal' });
  const leaseId = shell.lease.id;
  const audit = await options.db
    .insertInto('machine_tool_audit')
    .values({
      lease_id: leaseId,
      tool: SSH_TERMINAL_AUDIT_TOOL,
      target: size.command === undefined ? 'shell' : auditTarget('cmd.run', { command: size.command }),
      ok: null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const settle = async (ok: boolean): Promise<void> => {
    await options.db.updateTable('machine_tool_audit').set({ ok }).where('id', '=', audit.id).execute();
    await shell.finish(!ok);
  };
  let terminal;
  try {
    terminal = await hub.terminal({
      leaseId,
      machineId,
      cols: size.cols,
      rows: size.rows,
      ...(size.command === undefined ? {} : { command: size.command }),
    });
  } catch (error) {
    await settle(false);
    throw error;
  }
  const decoder = new TextDecoder();
  terminal.onOutput((bytes) => {
    const text = decoder.decode(bytes, { stream: true });
    if (text !== '') sink.data(text);
  });
  // The kill switch (or a revoke) ends the lease here: the terminal goes with it.
  shell.signal.addEventListener('abort', () => void terminal.close(), { once: true });
  void terminal.exited.then(async (exit) => {
    sink.exit(exit.exitCode);
    await settle(exit.reason === 'exited' || exit.reason === 'closed').catch(() => undefined);
  });
  return {
    shell: '',
    terminalId: terminal.termId,
    input: (data) => terminal.input(data),
    resize: (cols, rows) => terminal.resize(cols, rows),
    close: async () => (await terminal.close()).exitCode,
  };
}

function failed(road: MachineCommandRoad, leaseId: string, error: string): RunMachineCommandResult {
  return { road, leaseId, ran: false, exitCode: null, output: '', truncated: false, ms: 0, error };
}
