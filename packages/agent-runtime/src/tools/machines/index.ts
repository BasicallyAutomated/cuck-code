/**
 * The `machines` folder (A3.7): `list_machines`, a read, and `run_on_machine`, one command. `list_machines` answers the machines the session's person may see (their
 * own, and any shared with them by a rule), each with the level they hold on it, whether it is online and whether
 * its owner has opted it in, plus how many machines exist that they may NOT see (a count, never names). Asked about
 * one machine id they may not see, it answers `withheld` — never an empty list, which a model reads as "there is
 * no such machine".
 *
 * `run_on_machine` (docs/architecture/ssh-machines.md) runs one command on a machine, in a lease of its own opened for
 * it and ended with it, audited like every lease call; the machine's ceiling decides how far it may go, and the
 * session's own gate asks first, as for any command. On an SSH machine it runs over SSH from the app: in its projects
 * folder (or `folder`, inside it) at Direct, or as a shell at Full.
 *
 * Each machine says what it can run (`modes`): `tools` (a tool call, Sandbox or Direct, in a folder) and/or `shell` (a
 * shell at Full). A machine that takes no tool calls (an AutoHUB agent without the tool-host worker, before agent
 * 0.1.70) runs the command AS A SHELL: decided before the gate when it is known (`prepare`: the approval card says
 * "as a shell" and why), or, when the tool call is what finds out, put through the gate again as a shell
 * (`gateAgain`) before it runs. Either way the shell's own rule holds (Full on the machine), and the result says so.
 *
 * The data comes from the host's machines port (server: server/features/machines/tool-port.ts). That port is not in
 * `RuntimePorts` yet (the contract lane owns ports.ts; requested as an additive bump), so the folder reads an
 * optional `machines` member and offers no tool where there is none.
 */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema, RuntimePorts } from '../../ports.ts';
import { SCHEMA_VENDOR, type AgentSession, type MachineCallReason } from '../../types.ts';
import { defineTool, defineToolSet } from '../types.ts';
import { liveCommand, type LiveCommand } from '../shared/live-command.ts';
import type { FileHost } from './copy.ts';
import { copyFilesTool } from './copy-tool.ts';
import { sshTool } from './ssh-tool.ts';
import { MACHINE_WAIT_ADVICE } from './waiting.ts';

export type MachineLevelView = 'none' | 'sandbox' | 'direct' | 'full';

export interface MachineView {
  readonly machineId: string;
  readonly name: string;
  readonly os: string;
  readonly arch: string;
  /** The session's person paired it. */
  readonly mine: boolean;
  readonly connected: boolean;
  /** Why it is not connected, where the host knows (an SSH machine: what its test found). Absent: not said. */
  readonly notConnectedBecause?: string;
  /** Its owner has opted it in (off: nobody may use it). */
  readonly workerEnabled: boolean;
  /** The highest level the session's person may use it at now. */
  readonly level: MachineLevelView;
  readonly gpu: boolean;
  readonly lastSeenAt: string;
  /** How the app reaches it: a paired worker's own connection, AutoHUB, or plain SSH from the app. */
  readonly reachedBy: 'worker' | 'autohub' | 'ssh';
  /** An SSH machine's projects folder (commands run in it or a folder inside it); null for the others. */
  readonly folder: string | null;
  /** What it can run: `tools` (a tool call, Sandbox or Direct, in a folder), `shell` (a shell at Full). */
  readonly modes: readonly MachineRunMode[];
  /** A tool call on it needs `folder` (a path on the machine): it has no folder of its own. */
  readonly toolsNeedFolder: boolean;
  /** Why it takes no tool calls (null when it does). */
  readonly noToolsBecause: string | null;
  /** It places sandbox sessions (false: a tool call there runs Direct or not at all). Absent: not said. */
  readonly sandboxes?: boolean;
  /** What shared memory knows about this machine (its profile: what it is, how to reach it, its quirks), if any. */
  readonly memory?: string;
  /** The hostname it reports, when the app knows it. */
  readonly hostname?: string;
  /** Its IP addresses, when the app knows them (empty: not known). */
  readonly addresses?: readonly string[];
  /** The name a model should use: `name`, or "<hostname> (<ip>)" when the name says nothing ("localhost", empty). */
  readonly displayName?: string;
  /**
   * The machine this connection reaches (2026-11-28): one computer can be reached several ways (SSH, an AutoHUB
   * agent, a paired worker), each its own entry here with the same `device.id`; what it is, what it runs on and its
   * hardware. Absent: the host does not say.
   */
  readonly device?: MachineDeviceView;
  /**
   * One machine reached two ways, listed once (2026-12-02: an SSH machine and an AutoHUB agent on the same host):
   * every road to it, the one tried first leading. `run_on_machine` on any of these ids uses SSH first and falls back to
   * the hub when SSH cannot reach it. Absent: one road.
   */
  readonly routes?: readonly MachineRouteView[];
}

/** One road to a machine listed once (`MachineView.routes`). */
export interface MachineRouteView {
  readonly machineId: string;
  readonly reachedBy: 'worker' | 'autohub' | 'ssh';
  readonly connected: boolean;
}

/** What `MachineView.device` says of the machine itself. */
export interface MachineDeviceView {
  readonly id: string;
  readonly name: string;
  /** physical, vm, container, cloud or unknown. */
  readonly kind: string;
  /** How many connections reach it (entries with this same `id`). */
  readonly connections: number;
  /** The machine it runs on (a VM's or container's host), by name. */
  readonly runsOn?: string;
  /** Its id on that host ("VM 104"). */
  readonly guestId?: string;
  /** What it is for. */
  readonly role?: string;
  /** One line of hardware (CPU, cores, RAM, GPUs, disks). */
  readonly hardware?: string;
}

const VAGUE_NAMES = new Set(['', 'localhost', 'localhost.localdomain', 'local', 'this machine', 'unknown']);

/** `name` when it tells machines apart; otherwise "<hostname or label> (<ip>)" so "localhost" never stands alone. */
export function machineDisplayName(machine: {
  readonly name: string;
  readonly hostname?: string;
  readonly addresses?: readonly string[];
  readonly machineId?: string;
}): string {
  const name = machine.name.trim();
  if (!VAGUE_NAMES.has(name.toLowerCase())) return name;
  const host = machine.hostname?.trim();
  const base =
    host !== undefined && host !== '' && !VAGUE_NAMES.has(host.toLowerCase())
      ? host
      : (machine.machineId ?? 'unnamed machine');
  const ip = machine.addresses?.[0];
  return ip === undefined ? `${base} (named "${name === '' ? 'empty' : name}")` : `${base} (${ip})`;
}

/** Each machine with its `displayName` filled in (what the model sees). */
export const withDisplayName = (machine: MachineView): MachineView => ({
  ...machine,
  displayName: machineDisplayName(machine),
});

/** Shared memory about the machine a call targets (the host's notes), attached to the call's answer. */
export interface MachineMemoryView {
  /** Its profile: what it is, how it is reached, its quirks (null: none written yet). */
  readonly profile: string | null;
  /** Its notes that best match the call, each with an id to cite (empty: none matched). */
  readonly notes: string;
}

/** One way a machine runs a command. */
export type MachineRunMode = 'tools' | 'shell';

export interface RunOnMachineInput {
  readonly machineId: string;
  readonly command: string;
  /** The folder it runs in: on an SSH machine, its projects folder by default (or one inside it). */
  readonly folder?: string;
  /** Run it as a shell at Full (an SSH machine, or an AutoHUB agent's SSH), not as a tool call. */
  readonly shell?: boolean;
  /** A tool call at Direct instead of Sandbox (a paired worker). An SSH machine is always Direct or Full. */
  readonly direct?: boolean;
  readonly timeoutMs?: number;
  /**
   * Set by the tool, never by the model (the schema refuses it): the command runs as a shell because the machine
   * takes no tool calls, and this is why.
   */
  readonly asShellBecause?: string;
}

export interface RunOnMachineOutput {
  readonly machineName: string;
  /** The hostname it reports, and its IPs, when known: so a result names WHERE it ran. */
  readonly hostname?: string;
  readonly addresses?: readonly string[];
  readonly reachedBy: MachineView['reachedBy'];
  readonly exitCode: number | null;
  /** stdout then stderr. */
  readonly output: string;
  readonly truncated: boolean;
  readonly ms: number;
  /** What shared memory knows about this machine (on the first call to it in a turn), when the host keeps notes. */
  readonly memory?: MachineMemoryView;
  /** How it ran: a tool call, or a shell. */
  readonly ranAs?: MachineRunMode;
  /** Said when it ran as a shell though the call did not ask for one ("ran as a shell: …"). */
  readonly note?: string;
  /** Machines the command named after ssh/scp/rsync that could not be set up for it, and why. */
  readonly sshNotes?: readonly string[];
}

export type RunOnMachineAnswer =
  | { readonly ok: true; readonly value: RunOnMachineOutput }
  | {
      readonly ok: false;
      /** `MachineCallReason`: it stopped before the machine answered (Stop, the lease ended, no answer in time). */
      readonly reason: 'withheld' | 'refused' | 'failed' | MachineCallReason;
      readonly message: string;
    }
  /** The machine took no tool call; it can run the command as a shell (`shellReason`: why). */
  | { readonly ok: false; readonly reason: 'no_tools'; readonly message: string; readonly shellReason: string };

/** One side of a `copy_files` (./copy-tool.ts): the session's project, or a path on a machine. */
export type FileTarget =
  | { readonly kind: 'project'; readonly path: string }
  | {
      readonly kind: 'machine';
      readonly machineId: string;
      /** An absolute path on the machine (an SSH machine: relative to its folder too). */
      readonly path: string;
      /** The copy writes here (the lease is opened for writing). */
      readonly write: boolean;
    };

export type OpenFilesAnswer =
  | {
      readonly ok: true;
      readonly host: FileHost;
      /** `target.path` as the host names it (relative to the root its lease was opened in). */
      readonly path: string;
    }
  | { readonly ok: false; readonly reason: 'withheld' | 'refused' | 'failed'; readonly message: string };

/** A copy straight from one machine to another over the swarm's SSH (the source runs rsync or scp to the target). */
export interface DirectCopyRequest {
  readonly fromMachineId: string;
  readonly fromPath: string;
  readonly toMachineId: string;
  readonly toPath: string;
  readonly excludes: readonly string[];
}

export type DirectCopyAnswer =
  | { readonly ok: true; readonly how: string; readonly ms: number }
  /** It could not go direct (no route between them, no rsync or scp): the copy streams through this app instead. */
  | { readonly ok: false; readonly message: string };

/** One command in a terminal (a PTY) on a machine, for `ssh` with `tty` (./ssh-tool.ts). */
export interface TerminalRunInput {
  readonly machineId: string;
  readonly command: string;
  readonly timeoutMs: number;
}

export interface MachinesPort {
  /** The machines the session's person may see, and how many others exist. */
  list(session: AgentSession): Promise<{
    readonly visible: readonly MachineView[];
    readonly notVisible: number;
    /** Machines the person turned off for this session (absent: none, or a host without the setting). */
    readonly offForSession?: readonly MachineOffView[];
    /** The network as a tree: each machine with what runs on it under it, how it is reached, its hardware. */
    readonly layout?: string;
  }>;
  /** Opens one side of a copy (absent: `copy_files` is not offered). The host's `close` ends its lease. */
  files?(
    session: AgentSession,
    target: FileTarget,
    context: { readonly signal: AbortSignal },
  ): Promise<OpenFilesAnswer>;
  /** A copy straight between two machines, when they reach each other (absent: copies stream through this app). */
  copyDirect?(
    session: AgentSession,
    request: DirectCopyRequest,
    context: { readonly signal: AbortSignal },
  ): Promise<DirectCopyAnswer>;
  /** One command in a terminal on a machine (absent: `ssh` offers no `tty`). */
  terminal?(
    session: AgentSession,
    input: TerminalRunInput,
    context: { readonly signal: AbortSignal; readonly onOutput?: (data: string) => void },
  ): Promise<RunOnMachineAnswer>;
  /** One command on a machine, in a lease of its own (absent: `run_on_machine` is not offered). */
  run?(
    session: AgentSession,
    input: RunOnMachineInput,
    context?: {
      readonly signal?: AbortSignal;
      /** The command's output as it arrives (the tool road), for the turn's live card. */
      readonly onOutput?: (data: string) => void;
      /** The command waits for a free slot on the machine ("waiting for a free slot on buildbox"), said once. */
      readonly onWaiting?: (note: string) => void;
    },
  ): Promise<RunOnMachineAnswer>;
}

export interface ListMachinesInput {
  readonly machineId?: string;
}

/** A machine the person turned off for this session: named, so the model can say why it does not use it. */
export interface MachineOffView {
  readonly machineId: string;
  readonly name: string;
}

export interface ListMachinesOutput {
  readonly machines: readonly MachineView[];
  /** Machines on this server the person may not see (not named). */
  readonly notVisible: number;
  /** Machines the person turned off for this session: never use them (absent: none). */
  readonly offForThisSession?: readonly MachineOffView[];
  /** The network's layout: each machine with what runs on it indented under it (absent: the host does not say). */
  readonly layout?: string;
}

const input: StandardSchemaV1<ListMachinesInput> = {
  '~standard': {
    version: 1,
    vendor: SCHEMA_VENDOR,
    validate(value: unknown): StandardResult<ListMachinesInput> {
      if (value === undefined) return { value: {} };
      if (typeof value !== 'object' || value === null) return { issues: [{ message: 'expected an object' }] };
      const record = value as Readonly<Record<string, unknown>>;
      const extra = Object.keys(record).filter((key) => key !== 'machineId');
      if (extra.length > 0) return { issues: [{ message: `unknown field ${extra[0] ?? ''}` }] };
      const machineId = record['machineId'];
      if (machineId === undefined) return { value: {} };
      if (typeof machineId !== 'string' || machineId.length < 3 || machineId.length > 60)
        return { issues: [{ message: 'machineId: 3 to 60 characters', path: ['machineId'] }] };
      return { value: { machineId } };
    },
  },
};

const INPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    machineId: { type: 'string', minLength: 3, maxLength: 60, description: 'Only this machine (its id, m_…).' },
  },
  additionalProperties: false,
};

const isPort = (value: unknown): value is MachinesPort =>
  typeof value === 'object' && value !== null && typeof (value as { list?: unknown }).list === 'function';

/** The host's machines port, when it gave one (an optional member until RuntimePorts names it). */
export function machinesPortOf(ports: RuntimePorts): MachinesPort | null {
  const candidate: unknown = Reflect.get(ports, 'machines');
  return isPort(candidate) ? candidate : null;
}

export const LIST_MACHINES_DESCRIPTION =
  'List the machines you may use: paired workers, AutoHUB agents and SSH machines (servers, VPSs and droplets the ' +
  'app reaches over SSH, reachedBy "ssh": run_on_machine or ssh runs on them; they are not list_ssh_targets), with ' +
  'the level you hold on each: sandbox (containers), direct ' +
  '(tools as its login user in a synced folder) or full (a shell); whether it is online (an SSH machine is tested ' +
  'again first when its last test is old; one that is not says why in `notConnectedBecause`); and whether its owner has ' +
  'opted it in (off: nobody may use it). Each says what it can run (`modes`: "tools" for a tool call, "shell" for a ' +
  'shell at Full), whether a tool call needs `folder` (`toolsNeedFolder`), and why it takes no tool calls ' +
  '(`noToolsBecause`). Also says how many other machines exist that you may not see, and names the ones the person ' +
  'turned off for this session (`offForThisSession`): never use those, nor reach them another way. Give ' +
  'machineId to ask about one: a machine you may not see answers "withheld", which means you have no access, not ' +
  'that it does not exist. One computer can be reached several ways (SSH, an AutoHUB agent, a paired worker): each ' +
  'way is its own entry, and entries of the same computer share `device.id`; `device` also says what it is, what it ' +
  'runs on (a VM on its host), its role and hardware, and `layout` draws the whole network as a tree. Read the ' +
  "machine's notes before working there. Reads only; it starts nothing and changes no rule.";

export function listMachinesTool(port: MachinesPort) {
  return defineTool<typeof input, ListMachinesOutput>({
    name: 'list_machines',
    description: LIST_MACHINES_DESCRIPTION,
    input,
    inputJsonSchema: INPUT_SCHEMA,
    readOnly: true,
    // Ignored for a read; named because the shape requires one.
    effect: 'execute',
    tier: 1,
    target: (value) => value.machineId ?? 'machines',
    async execute(run, value) {
      const { visible, notVisible, offForSession = [], layout } = await port.list(run.session);
      const offPart = offForSession.length === 0 ? {} : { offForThisSession: offForSession };
      const layoutPart = layout === undefined || layout === '' ? {} : { layout };
      if (value.machineId === undefined)
        return { ok: true, value: { machines: visible.map(withDisplayName), notVisible, ...offPart, ...layoutPart } };
      const off = offForSession.find((machine) => machine.machineId === value.machineId);
      if (off !== undefined)
        return {
          ok: false,
          reason: 'refused',
          message: `${off.name} is turned off for this session: the person unticked it in the session's settings.`,
        };
      const one = visible.find((machine) => machine.machineId === value.machineId);
      if (one === undefined)
        return { ok: false, reason: 'withheld', message: `machine ${value.machineId} is not one you may see` };
      return { ok: true, value: { machines: [withDisplayName(one)], notVisible } };
    },
  });
}

const RUN_KEYS = ['machineId', 'command', 'folder', 'shell', 'direct', 'timeoutMs'] as const;

const runInput: StandardSchemaV1<RunOnMachineInput> = {
  '~standard': {
    version: 1,
    vendor: SCHEMA_VENDOR,
    validate(value: unknown): StandardResult<RunOnMachineInput> {
      if (typeof value !== 'object' || value === null) return { issues: [{ message: 'expected an object' }] };
      const record = value as Readonly<Record<string, unknown>>;
      const extra = Object.keys(record).filter((key) => !(RUN_KEYS as readonly string[]).includes(key));
      if (extra.length > 0) return { issues: [{ message: `unknown field ${extra[0] ?? ''}` }] };
      const { machineId, command, folder, shell, direct, timeoutMs } = record;
      if (typeof machineId !== 'string' || machineId.length < 3 || machineId.length > 60)
        return { issues: [{ message: 'machineId: 3 to 60 characters', path: ['machineId'] }] };
      if (typeof command !== 'string' || command.trim() === '' || command.length > 8000)
        return { issues: [{ message: 'command: 1 to 8000 characters', path: ['command'] }] };
      if (folder !== undefined && (typeof folder !== 'string' || folder === '' || folder.length > 1000))
        return { issues: [{ message: 'folder: a path', path: ['folder'] }] };
      if (shell !== undefined && typeof shell !== 'boolean')
        return { issues: [{ message: 'shell: a boolean', path: ['shell'] }] };
      if (direct !== undefined && typeof direct !== 'boolean')
        return { issues: [{ message: 'direct: a boolean', path: ['direct'] }] };
      if (
        timeoutMs !== undefined &&
        (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000)
      )
        return { issues: [{ message: 'timeoutMs: 1 to 600000', path: ['timeoutMs'] }] };
      return {
        value: {
          machineId,
          command,
          ...(folder === undefined ? {} : { folder }),
          ...(shell === undefined ? {} : { shell }),
          ...(direct === undefined ? {} : { direct }),
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
        },
      };
    },
  },
};

const RUN_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    machineId: { type: 'string', minLength: 3, maxLength: 60, description: 'The machine (its id from list_machines).' },
    command: {
      type: 'string',
      minLength: 1,
      maxLength: 8000,
      description: 'A shell command line, at most 8,000 characters.',
    },
    folder: {
      type: 'string',
      maxLength: 1000,
      description: 'Where it runs. An SSH machine: its folder from list_machines (the default) or one inside it.',
    },
    shell: {
      type: 'boolean',
      description: 'Run it as a shell at Full (no folder confinement), when the machine allows Full.',
    },
    direct: { type: 'boolean', description: 'A paired worker: run as its user (Direct) instead of in its sandbox.' },
    timeoutMs: { type: 'integer', minimum: 1, maximum: 600000 },
  },
  required: ['machineId', 'command'],
  additionalProperties: false,
};

export const RUN_ON_MACHINE_DESCRIPTION =
  'Runs one shell command on a machine from list_machines, in a lease opened for it and ended with it, and answers ' +
  'its exit code and output. The machine’s ceiling decides how far it may go. An SSH machine (reachedBy "ssh") is ' +
  'reached over SSH from the app: the command runs as its account in its folder (or `folder`, inside it), or with ' +
  '`shell: true` as a shell at Full when the machine allows Full. A paired worker or an AutoHUB agent runs it as a ' +
  'tool call in `folder` (a path on the machine; needed where list_machines says `toolsNeedFolder`), in its sandbox ' +
  'unless `direct: true` (directly where it places no sandboxes and its level allows Direct). A machine whose `modes` has no "tools" (an AutoHUB agent without the tool-host worker) runs ' +
  'it as a shell instead, by itself, and the result says "ran as a shell"; a shell needs level full there and is ' +
  'asked about as a shell. Every command is in the machine’s audit. A machine you may not see answers "withheld". ' +
  'A tool call’s output shows live on the turn while it runs. A shell command without `timeoutMs` is stopped after ' +
  '60 s, and one that printed nothing by then answers "still_running_no_output": give each step its own timeout ' +
  '(timeout 10 …) and set `timeoutMs`. ' +
  MACHINE_WAIT_ADVICE +
  ' A call ' +
  'that stopped before the machine answered says why: "cancelled_by_person" (the person stopped it: do not retry ' +
  'unasked), "lease_ended" (its lease ended under it), "machine_not_answering" (its worker did not answer in time: ' +
  'retry, or send it as a shell). `command` is at most 8,000 characters: put anything longer in a script written in ' +
  'parts on the machine, or move files with copy_files, never by re-splitting one long command. A machine that ' +
  'list_machines names "localhost" is a DIFFERENT box from the one run_command runs on ("localhost" is only its own ' +
  'name for itself).';

/**
 * The gate's line for a run: the command, the machine, and how it runs when that is not its sandbox: "as a shell"
 * (with why), or "directly (no sandbox)".
 */
export function runTarget(value: RunOnMachineInput): string {
  const how =
    value.shell === true
      ? value.asShellBecause === undefined
        ? ', as a shell'
        : `, as a shell: ${value.asShellBecause}`
      : value.direct === true
        ? ', directly (no sandbox)'
        : '';
  return `${value.command} (on ${value.machineId}${how})`;
}

const asShell = (value: RunOnMachineInput, because: string): RunOnMachineInput => ({
  ...value,
  shell: true,
  asShellBecause: because,
});

const ran = (output: RunOnMachineOutput, value: RunOnMachineInput): RunOnMachineOutput => ({
  ...output,
  ranAs: value.shell === true ? 'shell' : 'tools',
  ...(value.asShellBecause === undefined ? {} : { note: `ran as a shell: ${value.asShellBecause}` }),
});

export function runOnMachineTool(port: MachinesPort & Required<Pick<MachinesPort, 'run'>>) {
  return defineTool<typeof runInput, RunOnMachineOutput>({
    name: 'run_on_machine',
    description: RUN_ON_MACHINE_DESCRIPTION,
    input: runInput,
    inputJsonSchema: RUN_SCHEMA,
    readOnly: false,
    effect: 'execute',
    tier: 3,
    // Known before the gate: a machine that runs only a shell gets the shell, and one that places no sandboxes runs
    // the call Direct where its level allows (the host's default); either way its card says so.
    async prepare(context, value) {
      if (value.shell === true) return value;
      const { visible } = await port.list(context.session);
      const machine = visible.find((entry) => entry.machineId === value.machineId);
      if (machine === undefined) return value;
      if (!machine.modes.includes('tools'))
        return machine.modes.includes('shell')
          ? asShell(value, machine.noToolsBecause ?? 'this machine takes no tool calls')
          : value;
      // A command with no folder, on a machine whose tool calls need one it does not have (an AutoHUB agent), would
      // only be refused: at Full it is a shell, which needs no folder (seen 2026-11-28: a Claude Code session sent
      // `hostname` to two agents and was refused twice). Below Full the refusal stays and says what to give.
      if (
        value.folder === undefined &&
        machine.toolsNeedFolder &&
        machine.folder === null &&
        machine.modes.includes('shell') &&
        machine.level === 'full'
      )
        return asShell(value, 'no folder was given, and this machine has none for a tool call');
      if (
        value.direct !== true &&
        machine.sandboxes === false &&
        (machine.level === 'direct' || machine.level === 'full')
      )
        return { ...value, direct: true };
      return value;
    },
    target: runTarget,
    // Its output is the machine's words: acting on another machine after it is checked (../../gate/cross-machine.ts).
    machineOf: (value) => value.machineId,
    async execute(run, value) {
      // The turn's signal: Stop ends the command at once (`cancelled_by_person`), never a wait on the machine. Its
      // output streams onto the turn as it arrives (../shared/live-command.ts).
      const live = liveCommand(run, value.command, value.folder ?? '.');
      let streamed = false;
      const answer = await port.run(run.session, value, {
        signal: run.signal,
        onOutput: (data) => {
          if (data !== '') streamed = true;
          live.output(data);
        },
        // A busy machine queues the command: the card says why it has not started.
        onWaiting: (note) => {
          live.output(`${note}\n`);
        },
      });
      finishLive(live, answer, run.signal, streamed);
      if (answer.ok) return { ok: true, value: ran(answer.value, value) };
      if (answer.reason !== 'no_tools') return { ok: false, reason: answer.reason, message: answer.message };
      // Found out by the tool call itself: the shell is a different action, so the gate decides on it first.
      const shell = asShell(value, answer.shellReason);
      if (run.gateAgain === undefined || !(await run.gateAgain(runTarget(shell))))
        return {
          ok: false,
          reason: 'refused',
          message: `${answer.message} Running it as a shell was not allowed here.`,
        };
      const again = liveCommand(run, shell.command, shell.folder ?? '.');
      let streamedAgain = false;
      const second = await port.run(run.session, shell, {
        signal: run.signal,
        onOutput: (data) => {
          if (data !== '') streamedAgain = true;
          again.output(data);
        },
        onWaiting: (note) => {
          again.output(`${note}\n`);
        },
      });
      finishLive(again, second, run.signal, streamedAgain);
      if (second.ok) return { ok: true, value: ran(second.value, shell) };
      return { ok: false, reason: second.reason === 'no_tools' ? 'failed' : second.reason, message: second.message };
    },
  });
}

/** The live card's last send for a machine's answer. */
function finishLive(live: LiveCommand, answer: RunOnMachineAnswer, signal: AbortSignal, streamed: boolean): void {
  if (answer.ok) {
    // Output that did not stream (a shell on a hub without 2.9) goes on the card at its end, after any waiting note.
    if (answer.value.output !== '' && !streamed) live.output(answer.value.output);
    live.finish(answer.value.exitCode === 0 ? 'succeeded' : 'failed', answer.value.exitCode);
  } else live.finish(signal.aborted || answer.reason === 'cancelled_by_person' ? 'cancelled' : 'failed', null);
}

const canRun = (port: MachinesPort): port is MachinesPort & Required<Pick<MachinesPort, 'run'>> =>
  typeof port.run === 'function';

export const toolset = defineToolSet('machines', (context) => {
  const port = machinesPortOf(context.ports);
  if (port === null) return [];
  if (!canRun(port)) return [listMachinesTool(port)];
  return [
    listMachinesTool(port),
    runOnMachineTool(port),
    sshTool(port),
    ...(typeof port.files === 'function'
      ? [copyFilesTool(port as MachinesPort & Required<Pick<MachinesPort, 'files'>>)]
      : []),
  ];
});
