/**
 * `ssh` (2026-11-25): one command on one of the person's machines, named the way a person names it (its name,
 * hostname, address or id; an unknown name answers "did you mean …?"). It is run_on_machine's shell road under the
 * name every model already knows: a shell as the machine's account (an SSH machine over SSH from this app, an
 * AutoHUB agent over its own SSH, both at Full), or, on a paired worker (which has no SSH), the same command as a
 * Direct tool call in `cwd`. `tty: true` runs it in a terminal (a PTY) for a program that wants one.
 *
 * Inside the command the swarm's SSH is set up (server/features/machines/swarm-ssh/): `ssh <machine>`, `scp` and
 * `rsync` to another of the person's machines work by name, under a key this app made for that one command.
 */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema } from '../../ports.ts';
import { SCHEMA_VENDOR } from '../../types.ts';
import { defineTool } from '../types.ts';
import { liveCommand } from '../shared/live-command.ts';
import type { MachinesPort, RunOnMachineAnswer, RunOnMachineInput, RunOnMachineOutput } from './index.ts';
import { findMachine } from './resolve.ts';
import { MACHINE_WAIT_ADVICE } from './waiting.ts';

export interface SshInput {
  readonly machine: string;
  readonly command: string;
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly tty?: boolean;
  /** Set by `prepare`, never by the model (the schema refuses it): the machine the name resolved to. */
  readonly machineId?: string;
}

const KEYS = ['machine', 'command', 'cwd', 'timeoutMs', 'tty'];

const input: StandardSchemaV1<SshInput> = {
  '~standard': {
    version: 1,
    vendor: SCHEMA_VENDOR,
    validate(value: unknown): StandardResult<SshInput> {
      if (typeof value !== 'object' || value === null) return { issues: [{ message: 'expected an object' }] };
      const record = value as Readonly<Record<string, unknown>>;
      const extra = Object.keys(record).filter((key) => !KEYS.includes(key));
      if (extra.length > 0) return { issues: [{ message: `unknown field ${extra[0] ?? ''}` }] };
      const { machine, command, cwd, timeoutMs, tty } = record;
      if (typeof machine !== 'string' || machine.trim() === '' || machine.length > 120)
        return { issues: [{ message: 'machine: its name, hostname or id', path: ['machine'] }] };
      if (typeof command !== 'string' || command.trim() === '' || command.length > 8000)
        return { issues: [{ message: 'command: 1 to 8000 characters', path: ['command'] }] };
      if (cwd !== undefined && (typeof cwd !== 'string' || cwd === '' || cwd.length > 1000 || cwd.includes('\n')))
        return { issues: [{ message: 'cwd: a path', path: ['cwd'] }] };
      if (
        timeoutMs !== undefined &&
        (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000)
      )
        return { issues: [{ message: 'timeoutMs: 1 to 600000', path: ['timeoutMs'] }] };
      if (tty !== undefined && typeof tty !== 'boolean')
        return { issues: [{ message: 'tty: a boolean', path: ['tty'] }] };
      return {
        value: {
          machine,
          command,
          ...(cwd === undefined ? {} : { cwd }),
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
          ...(tty === undefined ? {} : { tty }),
        },
      };
    },
  },
};

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    machine: {
      type: 'string',
      minLength: 1,
      maxLength: 120,
      description: 'The machine: its name, hostname, IP or id (list_machines lists them).',
    },
    command: { type: 'string', minLength: 1, maxLength: 8000, description: 'A shell command line.' },
    cwd: {
      type: 'string',
      maxLength: 1000,
      description: 'The folder it runs in (default: where the machine starts a shell; an SSH machine its folder).',
    },
    timeoutMs: { type: 'integer', minimum: 1, maximum: 600000 },
    tty: { type: 'boolean', description: 'Run it in a terminal (a PTY), for a program that needs one.' },
  },
  required: ['machine', 'command'],
  additionalProperties: false,
};

export const SSH_DESCRIPTION =
  'ssh into one of the person’s machines (paired workers, SSH machines, AutoHUB agents, LAN swarm peers) and run one ' +
  'command; answers its exit code and output. Name the machine as you would to ssh: its name, hostname, IP or id from ' +
  'list_machines (an unknown name answers "did you mean …?"). It runs as the machine’s account, in `cwd`, at the ' +
  'level the machine allows (a shell needs Full there; a paired worker runs it as a Direct tool call, ' +
  'where `cwd` is needed). Inside the command, `ssh <other machine>`, `scp` and `rsync` to the person’s other ' +
  'machines work by name. `tty: true` runs it in a terminal for a program that wants one. Without `timeoutMs` a ' +
  'command that prints nothing for 60 s is stopped ("still_running_no_output"). ' +
  MACHINE_WAIT_ADVICE +
  ' To move files between machines use copy_files.';

const quote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

export function sshTarget(value: SshInput): string {
  return `ssh ${value.machineId ?? value.machine}: ${value.command}${value.cwd === undefined ? '' : ` (in ${value.cwd})`}`;
}

export function sshTool(port: MachinesPort & Required<Pick<MachinesPort, 'run'>>) {
  return defineTool<typeof input, RunOnMachineOutput>({
    name: 'ssh',
    description: SSH_DESCRIPTION,
    input,
    inputJsonSchema: SCHEMA,
    readOnly: false,
    effect: 'execute',
    tier: 3,
    async prepare(context, value) {
      const { visible } = await port.list(context.session);
      const found = findMachine(visible, value.machine);
      return found.ok ? { ...value, machineId: found.machine.machineId } : value;
    },
    target: sshTarget,
    machineOf: (value) => value.machineId ?? null,
    async execute(run, value) {
      const { visible } = await port.list(run.session);
      const found = findMachine(visible, value.machineId ?? value.machine);
      if (!found.ok) return { ok: false, reason: 'invalid', message: found.message };
      const machine = found.machine;
      const live = liveCommand(run, value.command, value.cwd ?? '~');
      const onOutput = (data: string): void => {
        live.output(data);
      };
      let answer: RunOnMachineAnswer;
      if (value.tty === true) {
        if (port.terminal === undefined) {
          live.finish('failed', null);
          return { ok: false, reason: 'refused', message: 'This app opens no terminals on machines here.' };
        }
        const command = value.cwd === undefined ? value.command : `cd ${quote(value.cwd)} && ${value.command}`;
        answer = await port.terminal(
          run.session,
          { machineId: machine.machineId, command, timeoutMs: value.timeoutMs ?? 120_000 },
          { signal: run.signal, onOutput },
        );
      } else {
        // A shell where the machine has one and the person holds Full on it; otherwise a Direct tool call in `cwd`.
        const shell = machine.modes.includes('shell') && (machine.level === 'full' || !machine.modes.includes('tools'));
        if (!shell && value.cwd === undefined && machine.toolsNeedFolder) {
          live.finish('failed', null);
          return {
            ok: false,
            reason: 'invalid',
            message: `${machine.displayName ?? machine.name} has no shell road (a paired worker runs commands as tool calls): give \`cwd\`, a folder on it the worker serves.`,
          };
        }
        const request: RunOnMachineInput = shell
          ? {
              machineId: machine.machineId,
              command: value.cwd === undefined ? value.command : `cd ${quote(value.cwd)} && ${value.command}`,
              shell: true,
              ...(value.timeoutMs === undefined ? {} : { timeoutMs: value.timeoutMs }),
            }
          : {
              machineId: machine.machineId,
              command: value.command,
              direct: true,
              ...(value.cwd === undefined
                ? machine.folder === null
                  ? {}
                  : { folder: machine.folder }
                : { folder: value.cwd }),
              ...(value.timeoutMs === undefined ? {} : { timeoutMs: value.timeoutMs }),
            };
        answer = await port.run(run.session, request, { signal: run.signal, onOutput });
      }
      if (answer.ok) {
        if (answer.value.output !== '' && live.soFar === '') live.output(answer.value.output);
        live.finish(answer.value.exitCode === 0 ? 'succeeded' : 'failed', answer.value.exitCode);
        return { ok: true, value: answer.value };
      }
      live.finish(run.signal.aborted || answer.reason === 'cancelled_by_person' ? 'cancelled' : 'failed', null);
      return { ok: false, reason: answer.reason === 'no_tools' ? 'refused' : answer.reason, message: answer.message };
    },
  });
}
