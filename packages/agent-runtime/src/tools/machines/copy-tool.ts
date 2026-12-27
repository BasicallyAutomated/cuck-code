/**
 * `copy_files` (2026-11-25): one tool for every direction a file moves between the project and the person's
 * machines: project → machine, machine → project, machine A → machine B. A → B goes straight between them over the
 * swarm's SSH when they reach each other (the port's `copyDirect`: A runs rsync or scp to B, under a key this app
 * provisions for that copy alone), and is then checked file by file; otherwise, or when that fails, the bytes stream
 * through this app (./copy.ts): resumable, SHA-256 verified, with progress on the turn's command card.
 *
 * The gate decides it like a command on the DESTINATION machine (`machineOf`): Auto's reviewer reads that machine as
 * the person's own (`mine:true`) and the copy as the normal work it is; a copy into the project acts on this app's
 * own machine. Reading the source needs a lease at the machine's level (Direct where it places no sandboxes).
 */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema } from '../../ports.ts';
import { SCHEMA_VENDOR } from '../../types.ts';
import { defineTool } from '../types.ts';
import { liveCommand } from '../shared/live-command.ts';
import {
  COPY_MAX_FILES,
  CopyRefusal,
  copyFiles,
  progressLine,
  type CopyProgress,
  type CopyReport,
  type FileHost,
} from './copy.ts';
import type { FileTarget, MachineView, MachinesPort } from './index.ts';
import { findMachine } from './resolve.ts';

export interface CopyEnd {
  /** A machine's name, hostname or id from list_machines; absent or "project": the session's project. */
  readonly machine?: string;
  /** On a machine an absolute path (an SSH machine: relative to its folder too); in the project relative to it. */
  readonly path: string;
}

export interface CopyFilesInput {
  readonly from: CopyEnd;
  readonly to: CopyEnd;
  /** Names left out wherever they are (a file or a folder); `node_modules` always is. */
  readonly exclude?: readonly string[];
  /** Keep `.git` folders (default: left out). */
  readonly includeGit?: boolean;
  /** Between two machines, try the straight road first (default true). */
  readonly direct?: boolean;
  /** Set by `prepare`, never by the model (the schema refuses them): the machines the names resolved to. */
  readonly fromMachineId?: string;
  readonly toMachineId?: string;
}

export interface CopyFilesOutput extends CopyReport {
  readonly from: string;
  readonly to: string;
  /** `direct` (rsync or scp from one machine to the other, then checked here) or `through this app`. */
  readonly road: 'direct' | 'through this app';
  /** Why the straight road was not taken, when it was tried. */
  readonly directSkipped?: string;
  readonly ms: number;
}

const PROJECT_NAMES = new Set(['', 'project', 'the project', 'here']);
const isProject = (end: CopyEnd): boolean =>
  end.machine === undefined || PROJECT_NAMES.has(end.machine.trim().toLowerCase());

function endOf(value: unknown, field: string): { readonly end?: CopyEnd; readonly issue?: string } {
  if (typeof value !== 'object' || value === null) return { issue: `${field}: an object { machine?, path }` };
  const record = value as Readonly<Record<string, unknown>>;
  const extra = Object.keys(record).filter((key) => key !== 'machine' && key !== 'path');
  if (extra.length > 0) return { issue: `${field}: unknown field ${extra[0] ?? ''}` };
  const { machine, path } = record;
  if (typeof path !== 'string' || path.trim() === '' || path.length > 1000) return { issue: `${field}.path: a path` };
  if (machine !== undefined && (typeof machine !== 'string' || machine.length > 120))
    return { issue: `${field}.machine: a machine's name, hostname or id` };
  return { end: { path, ...(machine === undefined ? {} : { machine }) } };
}

const KEYS = ['from', 'to', 'exclude', 'includeGit', 'direct'];

const input: StandardSchemaV1<CopyFilesInput> = {
  '~standard': {
    version: 1,
    vendor: SCHEMA_VENDOR,
    validate(value: unknown): StandardResult<CopyFilesInput> {
      if (typeof value !== 'object' || value === null) return { issues: [{ message: 'expected an object' }] };
      const record = value as Readonly<Record<string, unknown>>;
      const extra = Object.keys(record).filter((key) => !KEYS.includes(key));
      if (extra.length > 0) return { issues: [{ message: `unknown field ${extra[0] ?? ''}` }] };
      const from = endOf(record['from'], 'from');
      const to = endOf(record['to'], 'to');
      for (const issue of [from.issue, to.issue]) if (issue !== undefined) return { issues: [{ message: issue }] };
      const { exclude, includeGit, direct } = record;
      if (
        exclude !== undefined &&
        (!Array.isArray(exclude) ||
          exclude.length > 50 ||
          exclude.some((name) => typeof name !== 'string' || name === '' || name.length > 200 || name.includes('/')))
      )
        return { issues: [{ message: 'exclude: up to 50 names (no "/")', path: ['exclude'] }] };
      if (includeGit !== undefined && typeof includeGit !== 'boolean')
        return { issues: [{ message: 'includeGit: a boolean', path: ['includeGit'] }] };
      if (direct !== undefined && typeof direct !== 'boolean')
        return { issues: [{ message: 'direct: a boolean', path: ['direct'] }] };
      if (from.end === undefined || to.end === undefined) return { issues: [{ message: 'from and to are needed' }] };
      return {
        value: {
          from: from.end,
          to: to.end,
          ...(exclude === undefined ? {} : { exclude: exclude as string[] }),
          ...(includeGit === undefined ? {} : { includeGit }),
          ...(direct === undefined ? {} : { direct }),
        },
      };
    },
  },
};

const END_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    machine: {
      type: 'string',
      maxLength: 120,
      description: 'A machine’s name, hostname or id from list_machines. Leave it out (or "project") for the project.',
    },
    path: {
      type: 'string',
      minLength: 1,
      maxLength: 1000,
      description:
        'On a machine: an absolute path (an SSH machine also takes one relative to its folder). In the project: relative to it.',
    },
  },
  required: ['path'],
  additionalProperties: false,
};

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    from: { ...END_SCHEMA, description: 'What to copy: a file or a folder (copied recursively).' },
    to: {
      ...END_SCHEMA,
      description: 'Where it lands: the path the file or folder gets (a folder’s contents go inside it).',
    },
    exclude: {
      type: 'array',
      items: { type: 'string', minLength: 1, maxLength: 200 },
      maxItems: 50,
      description:
        'Names to leave out wherever they are (files or folders, e.g. "dist", "*.log"). node_modules always is.',
    },
    includeGit: { type: 'boolean', description: 'Keep .git folders (default: left out).' },
    direct: {
      type: 'boolean',
      description:
        'Between two machines, try the straight road first (rsync or scp over the swarm’s SSH; default true).',
    },
  },
  required: ['from', 'to'],
  additionalProperties: false,
};

export const COPY_FILES_DESCRIPTION =
  'Copies (transfers, moves a copy of) files and folders between the project and machines, or between two machines: ' +
  'project → machine, machine → project, machine → machine (also across the LAN swarm). Name each end by `machine` ' +
  '(its name, hostname or id from list_machines; leave it out for the project) and `path`; `to.path` is the path the ' +
  'copied file or folder gets. Folders copy recursively; node_modules is left out, .git too unless `includeGit`, and ' +
  '`exclude` leaves out more names. Every file is checked by SHA-256 on both ends before it takes its name, and a ' +
  'copy cut off (Stop, a machine dropping) resumes where it stopped when you ask for the same copy again; files ' +
  'already there with the same hash are skipped. Between two machines it goes straight from one to the other over ' +
  'SSH when they reach each other (rsync or scp, then checked), otherwise through this app. At most ' +
  `${String(COPY_MAX_FILES)} files and 2 GiB per call: copy a bigger tree in parts. Progress shows on the turn. It ` +
  'copies, never deletes: the source stays as it was, and files already at the destination that the source lacks stay. ' +
  'To move, copy then delete the source with a command. Machines need a POSIX shell (Linux, macOS) to be written to. ' +
  'Each file has its own outcome and deadline (small files go first; a failure says which step stalled and how many ' +
  'bytes got through). Over an AutoHUB agent a big file (tens of MB, a git bundle) is slow: push the branch to the ' +
  'machine’s clone with git instead and check it out there.';

const label = (end: CopyEnd, machine: MachineView | undefined): string =>
  `${machine === undefined ? 'project' : (machine.displayName ?? machine.name)}:${end.path}`;

export function copyTarget(value: CopyFilesInput): string {
  const end = (side: CopyEnd, id: string | undefined): string =>
    `${id ?? (isProject(side) ? 'project' : (side.machine ?? 'project'))}:${side.path}`;
  return `copy ${end(value.from, value.fromMachineId)} → ${end(value.to, value.toMachineId)}`;
}

export function copyFilesTool(port: MachinesPort & Required<Pick<MachinesPort, 'files'>>) {
  return defineTool<typeof input, CopyFilesOutput>({
    name: 'copy_files',
    description: COPY_FILES_DESCRIPTION,
    input,
    inputJsonSchema: SCHEMA,
    readOnly: false,
    effect: 'execute',
    tier: 3,
    // The names resolve before the gate, so the card and the reviewer see which machines it touches.
    async prepare(context, value) {
      const { visible } = await port.list(context.session);
      const idOf = (end: CopyEnd): string | undefined => {
        if (isProject(end)) return undefined;
        const found = findMachine(visible, end.machine ?? '');
        return found.ok ? found.machine.machineId : undefined;
      };
      const fromMachineId = idOf(value.from);
      const toMachineId = idOf(value.to);
      return {
        ...value,
        ...(fromMachineId === undefined ? {} : { fromMachineId }),
        ...(toMachineId === undefined ? {} : { toMachineId }),
      };
    },
    target: copyTarget,
    // It writes on the destination: that machine's (or this app's, for the project) action.
    machineOf: (value) => value.toMachineId ?? null,
    async execute(run, value) {
      const started = Date.now();
      const { visible } = await port.list(run.session);
      const machineOf = (end: CopyEnd): { machine?: MachineView; error?: string } => {
        if (isProject(end)) return {};
        const found = findMachine(visible, end.machine ?? '');
        return found.ok ? { machine: found.machine } : { error: found.message };
      };
      const from = machineOf(value.from);
      const to = machineOf(value.to);
      for (const error of [from.error, to.error])
        if (error !== undefined) return { ok: false, reason: 'invalid', message: error };
      if (from.machine === undefined && to.machine === undefined)
        return { ok: false, reason: 'invalid', message: 'Both ends are the project: name a machine on one of them.' };
      const fromLabel = label(value.from, from.machine);
      const toLabel = label(value.to, to.machine);
      const live = liveCommand(run, `copy ${fromLabel} → ${toLabel}`, '.');
      let lastSent = 0;
      const onProgress = (progress: CopyProgress): void => {
        const now = Date.now();
        if (now - lastSent < 500 && progress.current !== null) return;
        lastSent = now;
        live.output(`${progressLine(progress)}\n`);
      };
      let directSkipped: string | undefined;
      let road: CopyFilesOutput['road'] = 'through this app';
      // A → B: straight between them when they reach each other, then checked (and mended) through this app.
      if (from.machine !== undefined && to.machine !== undefined && value.direct !== false && port.copyDirect) {
        live.output(`Trying the straight road ${fromLabel} → ${toLabel} …\n`);
        const direct = await port
          .copyDirect(
            run.session,
            {
              fromMachineId: from.machine.machineId,
              fromPath: value.from.path,
              toMachineId: to.machine.machineId,
              toPath: value.to.path,
              excludes: excludesOf(value),
            },
            { signal: run.signal },
          )
          .catch((error: unknown) => ({
            ok: false as const,
            message: error instanceof Error ? error.message : String(error),
          }));
        if (direct.ok) {
          road = 'direct';
          live.output(`Copied ${direct.how} in ${String(Math.round(direct.ms / 1000))} s; checking every file …\n`);
        } else {
          directSkipped = direct.message;
          live.output(`Not straight (${direct.message}); streaming through this app.\n`);
        }
      }
      const ends: FileHost[] = [];
      try {
        const open = async (end: CopyEnd, machine: MachineView | undefined, write: boolean) => {
          const target: FileTarget =
            machine === undefined
              ? { kind: 'project', path: end.path }
              : { kind: 'machine', machineId: machine.machineId, path: end.path, write };
          const opened = await port.files(run.session, target, { signal: run.signal });
          if (opened.ok) ends.push(opened.host);
          return opened;
        };
        const source = await open(value.from, from.machine, false);
        if (!source.ok) {
          live.finish('failed', null);
          return { ok: false, reason: source.reason, message: source.message };
        }
        const target = await open(value.to, to.machine, true);
        if (!target.ok) {
          live.finish('failed', null);
          return { ok: false, reason: target.reason, message: target.message };
        }
        const report = await copyFiles(source.host, source.path, target.host, target.path, {
          ...(value.exclude === undefined ? {} : { excludes: value.exclude }),
          ...(value.includeGit === undefined ? {} : { includeGit: value.includeGit }),
          signal: run.signal,
          onProgress,
        });
        live.output(
          `${String(report.files - report.failed.length)} of ${String(report.files)} files at ${toLabel}` +
            (report.failed.length === 0
              ? ', every one checked by SHA-256.\n'
              : `; ${String(report.failed.length)} failed.\n`),
        );
        live.finish(report.failed.length === 0 ? 'succeeded' : 'failed', report.failed.length === 0 ? 0 : 1);
        return {
          ok: true,
          value: {
            ...report,
            from: fromLabel,
            to: toLabel,
            road,
            ...(directSkipped === undefined ? {} : { directSkipped }),
            ms: Date.now() - started,
          },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (run.signal.aborted) {
          live.finish('cancelled', null);
          return {
            ok: false,
            reason: 'cancelled_by_person',
            message: 'The person stopped the copy. Asking for the same copy again resumes it.',
          };
        }
        live.finish('failed', null);
        if (error instanceof CopyRefusal) return { ok: false, reason: 'refused', message };
        return {
          ok: false,
          reason: 'failed',
          message: `${message} What was copied stays; asking for the same copy again resumes it.`,
        };
      } finally {
        await Promise.all(ends.map((end) => end.close().catch(() => undefined)));
      }
    },
  });
}

const excludesOf = (value: CopyFilesInput): readonly string[] => [
  'node_modules',
  ...(value.includeGit === true ? [] : ['.git']),
  ...(value.exclude ?? []),
];
