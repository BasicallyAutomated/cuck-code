/**
 * The `ssh` folder (A6.1, A6.2; DESIGN § Phases 6, Network hardware without agents): routers, NAS and hypervisors
 * that run no agent, reached over SSH through a paired worker.
 *
 *   list_ssh_targets   read   the project's targets the person may use, their level and the session's lease
 *   open_ssh_lease     action a lease for this session at `read` or `write` (the gate decides; a write lease always
 *                             goes to a person in `auto`, ./screen.ts)
 *   ssh_read           read   one of the target's READ commands: runs without asking, in every mode
 *   ssh_run            action any command (a write): through the gate, and in `auto` always to a person
 *
 * The credential is a project secret named on the target; the hub opens it at the moment the command goes to the
 * worker, so the agent never sees it (output that contained it shows `[secret:NAME]`). The hub, not this folder,
 * decides what a read is and refuses a read that is not one. Like `secrets`, the tools exist only where a host passes
 * `createSshToolSet(access)` in `extraToolSets`; the registered `toolset` is the folder's empty default.
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

export { networkWriteScreen, NETWORK_WRITE_REASON, SSH_LEASE_TOOL, SSH_WRITE_TOOL } from './screen.ts';

export type SshLevelView = 'none' | 'read' | 'write';

export interface SshTargetView {
  readonly targetId: string;
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly level: SshLevelView;
  /** Command starts that count as reads on this target (anything else is a write). */
  readonly readCommands: readonly string[];
  /** The worker it is reached through, and whether that worker is online. */
  readonly via: { readonly machineId: string; readonly connected: boolean };
  readonly hostKey: string;
  /** This session's open lease, if any. */
  readonly lease: { readonly level: 'read' | 'write'; readonly expiresAt: string } | null;
}

export type SshRefusalCode =
  | 'not_found'
  | 'forbidden'
  | 'invalid'
  | 'level'
  | 'no_lease'
  | 'not_a_read'
  | 'offline'
  | 'credential'
  | 'host_key'
  | 'unavailable';

export type SshAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: SshRefusalCode;
      readonly message: string;
    };

export interface SshCommandView {
  readonly class: 'read' | 'write';
  readonly exitCode: number | null;
  readonly termination: string;
  readonly output: string;
  readonly truncated: boolean;
}

interface Ctx {
  readonly sessionId: string;
  readonly signal: AbortSignal;
}

/** What a host gives the folder (server: server/features/ssh-targets/tool-port.ts), for one person. */
export interface SshAccess {
  list(
    projectId: string,
    ctx: Ctx,
  ): Promise<SshAnswer<{ readonly targets: readonly SshTargetView[]; readonly notVisible: number }>>;
  openLease(
    projectId: string,
    request: {
      readonly targetId: string;
      readonly level: 'read' | 'write';
      readonly purpose: string;
      readonly minutes?: number;
    },
    ctx: Ctx,
  ): Promise<SshAnswer<{ readonly level: 'read' | 'write'; readonly expiresAt: string }>>;
  run(
    projectId: string,
    request: {
      readonly targetId: string;
      readonly command: string;
      readonly as: 'read' | 'write';
      readonly timeoutMs?: number;
    },
    ctx: Ctx,
  ): Promise<SshAnswer<SshCommandView>>;
}

const REASON: Readonly<Record<SshRefusalCode, 'withheld' | 'gap' | 'refused' | 'invalid' | 'failed'>> = {
  not_found: 'withheld',
  forbidden: 'withheld',
  invalid: 'invalid',
  level: 'refused',
  no_lease: 'refused',
  not_a_read: 'refused',
  offline: 'failed',
  credential: 'refused',
  host_key: 'refused',
  unavailable: 'failed',
};

const answer = <T>(result: SshAnswer<T>): AgentToolResult<T> =>
  result.ok ? { ok: true, value: result.value } : { ok: false, reason: REASON[result.code], message: result.message };

const listInput = object({});
const leaseInput = object({
  targetId: f.string('The target (its id from list_ssh_targets).', { min: 3, max: 60 }),
  level: f.enum('read: only its read commands; write: any command.', ['read', 'write'] as const),
  purpose: f.string('Why, in a few words (shown to the people who see the lease).', { min: 1, max: 200 }),
  minutes: f.integer('How long the lease lasts (default 60, at most 480).', { min: 1, max: 480 }).optional(),
});
const runInput = object({
  targetId: f.string('The target (its id from list_ssh_targets).', { min: 3, max: 60 }),
  command: f.string('The command the device runs, as you would type it in its shell.', { min: 1, max: 4000 }),
  timeoutSeconds: f
    .integer('Stop it after this many seconds (default 60, at most 600).', { min: 1, max: 600 })
    .optional(),
});

const runWith =
  (access: SshAccess, as: 'read' | 'write') =>
  async (
    context: { readonly session: { readonly id: string; readonly projectId: string }; readonly signal: AbortSignal },
    value: { readonly targetId: string; readonly command: string; readonly timeoutSeconds?: number },
  ): Promise<AgentToolResult<SshCommandView>> =>
    answer(
      await access.run(
        context.session.projectId,
        {
          targetId: value.targetId,
          command: value.command,
          as,
          ...(value.timeoutSeconds === undefined ? {} : { timeoutMs: value.timeoutSeconds * 1000 }),
        },
        { sessionId: context.session.id, signal: context.signal },
      ),
    );

/** An SSH target as the cross-machine check names it (a router or NAS is a machine of its own). */
export const sshMachine = (targetId: string): string => `ssh:${targetId}`;

export function createSshToolSet(access: SshAccess): ToolSet {
  return defineToolSet('ssh', () => [
    defineTool({
      name: 'list_ssh_targets',
      description:
        'Lists the SSH targets of this project you may use (routers, NAS, hypervisors reached through a paired ' +
        'worker), with your level on each (read: only its listed read commands; write: any command), the commands ' +
        "that count as reads there, whether its worker is online, its pinned host key, and this session's lease. " +
        'Also says how many targets you may not see (not named). Reads only. A server, VPS or droplet the person ' +
        'added under Machines is not a target here: list_machines lists it, and run_on_machine or ssh runs on it.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'network',
      tier: 1,
      target: () => 'ssh targets',
      async execute(context) {
        return answer(
          await access.list(context.session.projectId, { sessionId: context.session.id, signal: context.signal }),
        );
      },
    }),
    defineTool({
      name: 'open_ssh_lease',
      description:
        'Opens a lease on an SSH target for this session, needed before ssh_read or ssh_run. A read lease runs only ' +
        "the target's read commands; a write lease runs anything, and asking for one always goes to a person in " +
        'auto mode. Refused above the level you hold. The lease ends at its time, or when a person ends it or uses ' +
        'the kill switch.',
      input: leaseInput.schema,
      inputJsonSchema: leaseInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 2,
      target: (value) => `${value.level} lease on ${value.targetId}: ${value.purpose}`,
      async execute(context, value) {
        return answer(
          await access.openLease(
            context.session.projectId,
            {
              targetId: value.targetId,
              level: value.level,
              purpose: value.purpose,
              ...(value.minutes === undefined ? {} : { minutes: value.minutes }),
            },
            { sessionId: context.session.id, signal: context.signal },
          ),
        );
      },
    }),
    defineTool({
      name: 'ssh_read',
      description:
        'Runs one of an SSH target\'s READ commands (list_ssh_targets names them, e.g. "show", "uptime") through ' +
        "this session's lease, without asking. A command that is not one of them, or that uses shell syntax " +
        "(; | & > $ quotes), is refused: use ssh_run for it. Output is the device's terminal output; a credential in it " +
        'shows as [secret:NAME]. You never need the credential: the server supplies it.',
      input: runInput.schema,
      inputJsonSchema: runInput.json,
      readOnly: true,
      effect: 'network',
      tier: 1,
      target: (value) => `${value.targetId}: ${value.command}`,
      // The device's output is its words in the session (../../gate/cross-machine.ts).
      machineOf: (value) => sshMachine(value.targetId),
      execute: runWith(access, 'read'),
    }),
    defineTool({
      name: 'ssh_run',
      description:
        "Runs any command on an SSH target through this session's WRITE lease (a router, NAS or hypervisor: a " +
        'change there can cut the network off). It always needs a decision: in auto mode a person is asked every ' +
        "time. Prefer ssh_read for anything that only looks. Output is the device's terminal output; the " +
        'credential is supplied by the server and never shown.',
      input: runInput.schema,
      inputJsonSchema: runInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 2,
      target: (value) => `${value.targetId}: ${value.command}`,
      // A change on a device after another machine's output goes past the cross-machine check.
      machineOf: (value) => sshMachine(value.targetId),
      execute: runWith(access, 'write'),
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet('ssh', () => []);
