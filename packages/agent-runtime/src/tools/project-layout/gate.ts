/**
 * The project folder gate (A1.22, A1.23): a decorator on a session's tool-host port, like the secrets' redacting one,
 * so it works the same over every host (local, a worker, a sandbox) and never changes the protocol.
 *
 *  - A WRITE (fs.write, fs.edit, fs.delete, and BOTH ends of fs.move) outside the project folder goes through only
 *    when the person holds the permission to write outside AND the session declared a reason covering the path
 *    (`declare_outside_write`). Otherwise it is refused (`permission_denied`, `details.reason`). Either way it is
 *    reported (`onOutsideWrite`), so it is shown on the session and logged with its path and reason.
 *  - The decision is by REAL path where the host's file system is at hand (`realPath`): a symlink inside the project
 *    that points out counts as outside. Without it, every existing component under the project is `fs.stat`-ed and a
 *    link anywhere on the way counts as outside (it cannot be followed from here).
 *  - Commands (cmd.run, pty.open, proc.spawn) get TMPDIR, TMP and TEMP set to the session's scratch folder, and run in
 *    the project folder unless they name another `cwd`.
 *  - A stray watch (optional): files that appear outside every project folder while one of the session's commands
 *    runs (its home folder, the system temp folder) are reported once each (`onStray`), as are new files it wrote
 *    outside with a declared reason. A command that goes on after its call returns (`proc.spawn`, which run_command
 *    uses; `pty.open`) is looked at when its end is seen: a `proc.read`, `proc.wait` or `proc.kill` saying it ended,
 *    `pty.close` (2026-11-26: looked at right after the spawn returned, a run_command's strays were never seen).
 *
 * Reads and navigation are never gated here: what a session may read is the host's root and its rules.
 */
import type { ToolHostPort } from '../../ports.ts';
import type { ToolError, ToolInput, ToolName, ToolResult } from '@cuckcode/tool-host/protocol';
import type { OutsideWriteDeclarations } from './declarations.ts';
import { sessionScratch, type ProjectLayout } from './layout.ts';
import { isWithin, relativeWithin, toHostAbsolute, type HostPaths } from './paths.ts';

export type OutsideWriteOutcome = 'written' | 'failed' | 'refused_no_permission' | 'refused_no_reason';

export interface OutsideWriteEntry {
  readonly sessionId: string;
  readonly tool: ToolName;
  /** Normalized absolute host path. */
  readonly path: string;
  readonly reason: string | null;
  readonly outcome: OutsideWriteOutcome;
  readonly at: string;
}

export interface StrayFile {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
}

export interface StraySighting extends StrayFile {
  readonly sessionId: string;
  /** `watch`: seen in a watched folder; `declared`: a write outside that went through with its reason. */
  readonly via: 'watch' | 'declared';
  readonly reason: string | null;
  readonly at: string;
}

/** Lists what is in the folders a session should not leave files in (outside every project folder). */
export interface StrayWatch {
  scan(): Promise<readonly StrayFile[]>;
}

export interface FolderGateOptions extends HostPaths {
  readonly sessionId: string;
  readonly layout: ProjectLayout;
  /** The project's folder, absolute in the host's terms (the host root itself, or inside it). */
  readonly projectFolder: string;
  readonly declarations: OutsideWriteDeclarations;
  /** Whether the session's person holds the permission to write outside the project now (asked per write). */
  readonly mayWriteOutside: () => Promise<boolean>;
  readonly onOutsideWrite: (entry: OutsideWriteEntry) => Promise<void> | void;
  /** The real path of an absolute host path (symlinks resolved; a new file through its nearest existing parent). */
  readonly realPath?: (absolute: string) => Promise<string>;
  readonly strays?: { readonly watch: StrayWatch; readonly onStray: (sighting: StraySighting) => Promise<void> | void };
  readonly now?: () => Date;
}

const WRITES = new Set<ToolName>(['fs.write', 'fs.edit', 'fs.delete', 'fs.move']);
const COMMANDS = new Set<ToolName>(['cmd.run', 'pty.open', 'proc.spawn']);
const EXECUTES = new Set<ToolName>(['cmd.run', 'pty.open', 'proc.spawn', 'test.run']);
/** Calls that may show a spawned process or an opened terminal has ended. */
const ENDS = new Set<ToolName>(['proc.read', 'proc.wait', 'proc.kill', 'pty.close']);
/** Processes and terminals whose end is awaited at once, at most (the oldest is forgotten past it). */
const OPEN_MAX = 256;

/** The key of the process or terminal a call started (`proc.spawn`, `pty.open`), or null. */
function startedKey(tool: ToolName, output: unknown): string | null {
  const value = output as { readonly procId?: unknown; readonly ptyId?: unknown };
  if (tool === 'proc.spawn' && typeof value.procId === 'string') return `proc:${value.procId}`;
  if (tool === 'pty.open' && typeof value.ptyId === 'string') return `pty:${value.ptyId}`;
  return null;
}

/** The key of the process or terminal a call saw end (`proc.read`/`proc.wait` not running, `proc.kill`, `pty.close`). */
function endedKey(tool: ToolName, output: unknown): string | null {
  const value = output as { readonly procId?: unknown; readonly ptyId?: unknown; readonly state?: unknown };
  if ((tool === 'proc.read' || tool === 'proc.wait') && value.state !== 'running' && typeof value.procId === 'string')
    return `proc:${value.procId}`;
  if (tool === 'proc.kill' && typeof value.procId === 'string') return `proc:${value.procId}`;
  if (tool === 'pty.close' && typeof value.ptyId === 'string') return `pty:${value.ptyId}`;
  return null;
}

/** The paths a write call touches (both ends of a move), and whether the call leaves a file there. */
function writtenPaths(tool: ToolName, input: unknown): readonly { readonly path: string; readonly creates: boolean }[] {
  const value = input as { readonly path?: unknown; readonly from?: unknown; readonly to?: unknown };
  if (tool === 'fs.move') {
    return [
      ...(typeof value.from === 'string' ? [{ path: value.from, creates: false }] : []),
      ...(typeof value.to === 'string' ? [{ path: value.to, creates: true }] : []),
    ];
  }
  return typeof value.path === 'string' ? [{ path: value.path, creates: tool === 'fs.write' }] : [];
}

function refused(refusal: 'refused_no_permission' | 'refused_no_reason'): {
  readonly ok: false;
  readonly error: ToolError;
} {
  return {
    ok: false,
    error: {
      code: 'permission_denied',
      message:
        refusal === 'refused_no_permission'
          ? 'Writing outside the project folder needs a permission this session does not have. Write it inside the project (get_project_layout says where).'
          : 'Writing outside the project folder needs a reason: call declare_outside_write with this path and why first.',
      details: { reason: refusal === 'refused_no_permission' ? 'outside_project' : 'no_reason' },
    },
  };
}

const scanPaths = async (watch: StrayWatch): Promise<Set<string>> => new Set((await watch.scan()).map((f) => f.path));

export function projectFolderGate(port: ToolHostPort, options: FolderGateOptions): ToolHostPort {
  const windows = options.windows ?? false;
  const now = options.now ?? (() => new Date());
  const root = toHostAbsolute(options, options.root);
  const project = toHostAbsolute(options, options.projectFolder);
  /** What the host is given: root-relative when inside its root (every host takes those), else as it is. */
  const forHost = (absolute: string): string => relativeWithin(root, absolute, windows) ?? absolute;
  const scratchRel = sessionScratch(options.layout, options.sessionId);
  const scratch = toHostAbsolute(options, `${project}/${scratchRel}`);
  let realProject: Promise<string> | null = null;
  let scratchMade: Promise<void> | null = null;
  const reported = new Set<string>();
  /** What the watched folders held when each still-open process or terminal started (its strays are reported at its end). */
  const openBefore = new Map<string, ReadonlySet<string>>();

  const viaStat = async (absolute: string, signal: AbortSignal): Promise<boolean> => {
    // No real paths here: a link anywhere between the project folder and the target counts as outside.
    const rest = relativeWithin(project, absolute, windows);
    if (rest === null) return false;
    if (rest === '.') return true;
    let current = project;
    for (const segment of rest.split('/')) {
      current = `${current}/${segment}`;
      const result = await port.call({ tool: 'fs.stat', input: { path: forHost(current) } }, { signal });
      if (!result.ok) return result.error.code === 'not_found';
      if (result.output.kind === 'symlink') return false;
    }
    return true;
  };

  const inside = async (absolute: string, signal: AbortSignal): Promise<boolean> => {
    if (!isWithin(project, absolute, windows)) return false;
    if (options.realPath === undefined) return viaStat(absolute, signal);
    realProject ??= options.realPath(project);
    return isWithin(await realProject, await options.realPath(absolute), windows);
  };

  const report = async (entry: Omit<OutsideWriteEntry, 'sessionId' | 'at'>): Promise<void> => {
    await options.onOutsideWrite({ ...entry, sessionId: options.sessionId, at: now().toISOString() });
  };

  /** Reports what appeared in the watched folders between `before` and now (outside the project, once each). */
  const sightings = async (before: ReadonlySet<string> | null): Promise<void> => {
    if (options.strays === undefined || before === null) return;
    for (const file of await options.strays.watch.scan()) {
      if (before.has(file.path) || reported.has(file.path)) continue;
      if (isWithin(project, file.path, windows)) continue;
      reported.add(file.path);
      await options.strays.onStray({
        ...file,
        sessionId: options.sessionId,
        via: 'watch',
        reason: null,
        at: now().toISOString(),
      });
    }
  };

  const ensureScratch = (signal: AbortSignal): Promise<void> =>
    (scratchMade ??= port
      .call(
        { tool: 'fs.write', input: { path: forHost(`${scratch}/.keep`), content: '', createDirs: true } },
        { signal },
      )
      .then(() => undefined));

  const withCommandDefaults = <T extends ToolName>(tool: T, input: ToolInput<T>): ToolInput<T> => {
    if (!COMMANDS.has(tool)) return input;
    const value = input as { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> };
    return {
      ...input,
      cwd: value.cwd ?? forHost(project),
      env: { ...value.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch },
    };
  };

  async function gatedCall<T extends ToolName>(
    call: { readonly tool: T; readonly input: ToolInput<T> },
    callOptions: Parameters<ToolHostPort['call']>[1],
  ): Promise<ToolResult<T>> {
    const { signal } = callOptions;
    if (WRITES.has(call.tool)) {
      const outside: { readonly path: string; readonly creates: boolean }[] = [];
      for (const each of writtenPaths(call.tool, call.input)) {
        const absolute = toHostAbsolute(options, each.path);
        if (!(await inside(absolute, signal))) outside.push({ path: absolute, creates: each.creates });
      }
      if (outside.length === 0) return port.call(call, callOptions);
      const permitted = await options.mayWriteOutside();
      const reasons = outside.map((each) => options.declarations.covering(each.path));
      const refusal = !permitted ? 'refused_no_permission' : reasons.includes(null) ? 'refused_no_reason' : null;
      if (refusal !== null) {
        for (const [i, each] of outside.entries()) {
          await report({ tool: call.tool, path: each.path, reason: reasons[i]?.reason ?? null, outcome: refusal });
        }
        return refused(refusal);
      }
      const result = await port.call(call, callOptions);
      for (const [i, each] of outside.entries()) {
        const reason = reasons[i]?.reason ?? null;
        await report({ tool: call.tool, path: each.path, reason, outcome: result.ok ? 'written' : 'failed' });
        if (!result.ok || !each.creates || options.strays === undefined) continue;
        // A write over a file that was already there made no new file: only a new one is a stray.
        if (call.tool === 'fs.write' && (result.output as { readonly created?: boolean }).created === false) continue;
        reported.add(each.path);
        const at = now();
        await options.strays.onStray({
          path: each.path,
          size: 0,
          mtimeMs: at.getTime(),
          sessionId: options.sessionId,
          via: 'declared',
          reason,
          at: at.toISOString(),
        });
      }
      return result;
    }
    if (EXECUTES.has(call.tool)) {
      await ensureScratch(signal);
      // Only what appears while THIS call runs is the session's (other processes write to /tmp too).
      const before = options.strays === undefined ? null : await scanPaths(options.strays.watch);
      const result = await port.call(
        { tool: call.tool, input: withCommandDefaults(call.tool, call.input) },
        callOptions,
      );
      const started = result.ok ? startedKey(call.tool, result.output) : null;
      if (started === null) await sightings(before);
      else if (before !== null) {
        openBefore.set(started, before);
        if (openBefore.size > OPEN_MAX) openBefore.delete(openBefore.keys().next().value ?? started);
      }
      return result;
    }
    if (ENDS.has(call.tool)) {
      const result = await port.call(call, callOptions);
      const ended = result.ok ? endedKey(call.tool, result.output) : null;
      const before = ended === null ? undefined : openBefore.get(ended);
      if (ended !== null && before !== undefined) {
        openBefore.delete(ended);
        await sightings(before);
      }
      return result;
    }
    return port.call(call, callOptions);
  }

  return {
    hello: () => port.hello(),
    setMode: (mode) => port.setMode(mode),
    onPermissionRequest: (handler) => port.onPermissionRequest(handler),
    call: gatedCall,
  };
}
