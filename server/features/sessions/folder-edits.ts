/**
 * Two chats in one folder changing the same file (2026-11-30: chats share the project's folder by default, and
 *). Every file
 * a chat's agent writes is noted here, per project, by its absolute path (so a lane's worktree never meets the
 * folder): this app's agent through its turn host (./hosting.ts › `projectHost`), Claude Code through its
 * `PostToolUse` hook (../engines/tools-bridge.ts, ./service.ts). When a chat writes a file another chat wrote in the
 * last `OVERLAP_WINDOW_MS`, the later chat is told at its next step boundary (the lanes' inbox, an event like the
 * merge queue's): who, which file, how long ago, and to read it again before going on. Once per file and pair of
 * chats; nothing is refused, nothing is forked.
 *
 * Each write also carries the model the chat ran on, when the caller knows it (`session.modelId`): `writerOf` answers
 * which chat and model last wrote a file. In memory, per app: a restart forgets who wrote what (the room and the claims
 * still say who works where).
 */
import path from 'node:path';
import type { ToolHostPort } from '@cuckcode/agent-runtime';
import type { CallContext, IncomingCall, ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import type { ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { AppServices } from '../../core/module.ts';
import { writtenPaths } from '../co-editing/guard.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { quotedTitle } from './peers-brief.ts';

/** How long a chat's write of a file counts as "at the same time". */
export const OVERLAP_WINDOW_MS = 30 * 60 * 1000;
/** The most files remembered per project (the oldest go first). */
const MAX_FILES = 2000;

interface Wrote {
  readonly sessionId: string;
  readonly title: string;
  readonly modelId: string | null;
  readonly at: number;
}

/** The chat that last wrote a file, and the model it ran on (null: the caller did not know it). */
export interface Writer {
  readonly sessionId: string;
  readonly title: string;
  readonly modelId: string | null;
  readonly at: number;
}

interface Ledger {
  readonly files: Map<string, Map<string, Wrote>>;
  readonly told: Set<string>;
}

const ledgers = new WeakMap<AppServices, Ledger>();

function ledgerOf(services: AppServices): Ledger {
  let found = ledgers.get(services);
  if (found === undefined) {
    found = { files: new Map(), told: new Set() };
    ledgers.set(services, found);
  }
  return found;
}

/** One write: a file of the project, by its absolute path, and how the chat is told it (relative to its root). */
export interface FolderEdit {
  readonly absolute: string;
  readonly shown: string;
}

/** The edits of `paths` (relative to `root`, or absolute), as `noteFolderEdits` takes them. */
export const editsUnder = (root: string, paths: readonly string[]): readonly FolderEdit[] =>
  paths.map((file) => {
    const absolute = path.resolve(root, file);
    const relative = path.relative(root, absolute);
    return { absolute, shown: relative.startsWith('..') || relative === '' ? absolute : relative };
  });

/**
 * `session` wrote `edits` in `projectId`: each file another chat wrote in the last `OVERLAP_WINDOW_MS` is told to
 * `session` (once per file and pair). Answers what it was told (none: nothing overlapped).
 */
export function noteFolderEdits(
  services: AppServices,
  projectId: string,
  session: { readonly id: string; readonly title: string; readonly modelId?: string | null },
  edits: readonly FolderEdit[],
): readonly string[] {
  if (edits.length === 0) return [];
  const ledger = ledgerOf(services);
  let files = ledger.files.get(projectId);
  if (files === undefined) {
    files = new Map();
    ledger.files.set(projectId, files);
  }
  const now = services.now().getTime();
  const told: string[] = [];
  for (const edit of edits) {
    const before = files.get(edit.absolute);
    if (before !== undefined && before.sessionId !== session.id && now - before.at <= OVERLAP_WINDOW_MS) {
      const key = `${projectId}\n${edit.absolute}\n${before.sessionId}\n${session.id}`;
      if (!ledger.told.has(key)) {
        ledger.told.add(key);
        const minutes = Math.max(1, Math.round((now - before.at) / 60_000));
        told.push(
          `${edit.shown} was also changed by the chat ${quotedTitle(before.title)} ${String(minutes)} minute${minutes === 1 ? '' : 's'} ago: you both work in the project's folder. Read the file again before you change it further, keep the other chat's changes, and say in the room (post_to_room) what you are doing with it.`,
        );
      }
    }
    files.delete(edit.absolute);
    files.set(edit.absolute, {
      sessionId: session.id,
      title: session.title,
      modelId: session.modelId ?? null,
      at: now,
    });
    if (files.size > MAX_FILES) {
      const oldest = files.keys().next().value;
      if (oldest !== undefined) files.delete(oldest);
    }
  }
  if (told.length > 0) {
    const { coordination } = laneWorkspacesOf(services);
    for (const text of told) coordination.deliverEvent(session.id, { source: 'lanes', laneId: null, text });
  }
  return told;
}

/** Who last wrote `absolute` in `projectId` (this app's memory: a restart forgets it), or none. */
export function writerOf(services: AppServices, projectId: string, absolute: string): Writer | undefined {
  const wrote = ledgers.get(services)?.files.get(projectId)?.get(absolute);
  return wrote === undefined ? undefined : { ...wrote };
}

/** A tool host that notes each file its successful writes change (`fs.write`, `edit`, `move`, `delete`). */
export function notingToolHost(host: ToolHost, note: (paths: readonly string[]) => void): ToolHost {
  return {
    hello: () => host.hello(),
    subscribe: (listener) => host.subscribe(listener),
    permissions: host.permissions,
    audit: host.audit,
    dispose: () => host.dispose(),
    async call(call: IncomingCall, context?: CallContext): Promise<ToolResult> {
      const result = await host.call(call, context);
      const paths = call.tool.startsWith('fs.') ? writtenPaths(call) : null;
      if (result.ok && Array.isArray(paths)) note(paths);
      return result;
    },
  };
}

/** The same over a runtime port. */
export function notingToolHostPort(port: ToolHostPort, note: (paths: readonly string[]) => void): ToolHostPort {
  return {
    hello: () => port.hello(),
    setMode: (mode) => port.setMode(mode),
    onPermissionRequest: (handler) => port.onPermissionRequest(handler),
    async call(call, options) {
      const result = await port.call(call, options);
      const paths = call.tool.startsWith('fs.') ? writtenPaths(call) : null;
      if (result.ok && Array.isArray(paths)) note(paths);
      return result;
    },
  };
}
