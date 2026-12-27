/**
 * The write guard (A4g.9): while a file is shared, a direct write or commit of it is REFUSED; its shared copy is the
 * only way it reaches the disk (`SharedFile.write`) or git (`SharedFile.commit`). `guardToolHost` wraps an agent's
 * tool host: `fs.write`, `fs.edit`, `fs.move` and `fs.delete` of a shared path answer `protected_path` with
 * `details.reason: 'shared_copy'`, and so does a `git.commit` that would stage one (no `paths` stages everything).
 * Everything else passes through untouched.
 *
 * The guard asks about the tree the host writes in (`spaceOf`: the session's lane worktree, else the project's
 * folder), so a file in a lane's worktree is never refused for the project folder's copy. Before it answers, the
 * agents that have gone are let go and a copy nobody is on ends (`sweep`), so a file nobody live shares is writable.
 *
 * The hooks: the session host wraps each turn's tool host with it (../sessions/co-edit-wiring.ts › `guardedTurnHost`),
 * and the Code tab's `writeCodeFile` route asks `sharedPathRefusal` first (../code/module.ts).
 */
import type { ToolHostPort } from '@cuckcode/agent-runtime';
import type { CallContext, IncomingCall, ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import type { ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';

export interface SharedPathCheck {
  isShared(projectId: string, path: string, space?: string): boolean;
  sharedPaths(projectId: string, space?: string): readonly string[];
  /** Lets go of the agents that have gone and ends the copies nobody is on (./service.ts › `sweep`). */
  sweep?(projectId: string, space?: string): Promise<void>;
}

/** The tree a host writes in, as a co-editing space (./service.ts › MAIN_SPACE: the project's own folder). */
export type SpaceOf = () => Promise<string>;

const MAIN: SpaceOf = () => Promise.resolve('');

const clean = (path: string): string => path.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');

const field = (input: unknown, key: string): unknown =>
  typeof input === 'object' && input !== null ? (input as Readonly<Record<string, unknown>>)[key] : undefined;

/** The paths a call would write, or null when it writes none (reads, commands, everything else). */
export function writtenPaths(call: Pick<IncomingCall, 'tool' | 'input'>): readonly string[] | 'everything' | null {
  switch (call.tool) {
    case 'fs.write':
    case 'fs.edit':
    case 'fs.delete': {
      const path = field(call.input, 'path');
      return typeof path === 'string' ? [clean(path)] : null;
    }
    case 'fs.move': {
      const from = field(call.input, 'from');
      const to = field(call.input, 'to');
      return [from, to].filter((p): p is string => typeof p === 'string').map(clean);
    }
    case 'git.commit': {
      const paths = field(call.input, 'paths');
      return Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string').map(clean) : 'everything';
    }
    default:
      return null;
  }
}

/** The shared path `call` would write directly in the tree `space`, or null when it may run. */
export function sharedPathRefusal(
  guard: SharedPathCheck,
  projectId: string,
  call: Pick<IncomingCall, 'tool' | 'input'>,
  space = '',
): string | null {
  const paths = writtenPaths(call);
  if (paths === null) return null;
  if (paths === 'everything') return guard.sharedPaths(projectId, space)[0] ?? null;
  return paths.find((path) => guard.isShared(projectId, path, space)) ?? null;
}

/** The refusal a guarded host answers for a direct write or commit of `path`. */
export function sharedCopyRefusal(path: string): ToolResult {
  return {
    ok: false,
    error: {
      code: 'protected_path',
      message: `${path} is shared: write and commit it through its shared copy (edit_shared, then release_shared with write or commit)`,
      details: { reason: 'shared_copy', path },
    },
  };
}

/** The shared path a write `call` in the host's tree must not touch, once the agents that have gone are let go. */
async function refusalNow(
  guard: SharedPathCheck,
  projectId: string,
  spaceOf: SpaceOf,
  call: Pick<IncomingCall, 'tool' | 'input'>,
): Promise<string | null> {
  if (writtenPaths(call) === null) return null;
  const space = await spaceOf();
  await guard.sweep?.(projectId, space);
  return sharedPathRefusal(guard, projectId, call, space);
}

export function guardToolHost(
  host: ToolHost,
  guard: SharedPathCheck,
  projectId: string,
  spaceOf: SpaceOf = MAIN,
): ToolHost {
  return {
    hello: () => host.hello(),
    subscribe: (listener) => host.subscribe(listener),
    permissions: host.permissions,
    audit: host.audit,
    dispose: () => host.dispose(),
    async call(call: IncomingCall, context?: CallContext): Promise<ToolResult> {
      const refused = await refusalNow(guard, projectId, spaceOf, call);
      if (refused === null) return host.call(call, context);
      return sharedCopyRefusal(refused);
    },
  };
}

/**
 * The same guard over a runtime port (a session's turn host once it is a port: a worker lease's, or the project
 * folder gate's). Mode and permission prompts pass through.
 */
export function guardToolHostPort(
  port: ToolHostPort,
  guard: SharedPathCheck,
  projectId: string,
  spaceOf: SpaceOf = MAIN,
): ToolHostPort {
  return {
    hello: () => port.hello(),
    setMode: (mode) => port.setMode(mode),
    onPermissionRequest: (handler) => port.onPermissionRequest(handler),
    async call(call, options) {
      const refused = await refusalNow(guard, projectId, spaceOf, call);
      if (refused === null) return port.call(call, options);
      return sharedCopyRefusal(refused);
    },
  };
}
