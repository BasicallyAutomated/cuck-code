/**
 * Project folders in the CLI's local mode (A1.21–A1.23): the same folder gate the server puts on a session's tool
 * host (`projectFolderGate` from the runtime), with the CLI's own records instead of the server's tables: one JSON
 * line per write outside the project and per stray file, in `<state>/project-folders.jsonl` (0600).
 *
 * The local backend runs one runtime for every session, so `routedFolderGate` keeps one gate per session and sends
 * each call through the gate of the session whose reply is running. When a session ends, `endLocalSession` removes
 * its scratch folder (and nothing of any other session's).
 */
import { appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ToolHostPort } from '@cuckcode/agent-runtime';
import {
  OutsideWriteDeclarations,
  createProjectLayoutToolSet,
  projectFolderGate,
  projectLayout,
  type OutsideWriteEntry,
  type ProjectLayout,
  type StraySighting,
  type StrayWatch,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import { removeSessionScratch } from './project-folder-node.ts';

export type LocalFolderRecord =
  ({ readonly type: 'write' } & OutsideWriteEntry) | ({ readonly type: 'stray' } & StraySighting);

export interface LocalFolderOptions {
  /** The project folder (the CLI host's root). */
  readonly projectFolder: string;
  /** The project data folder's name (the brand's). */
  readonly dataFolder: string;
  /** The CLI's state folder, where the record file lives. */
  readonly stateDir: string;
  /** Whether the person allowed writes outside the project for this run (`--allow-outside-writes`). */
  readonly mayWriteOutside: () => Promise<boolean>;
  readonly watch?: StrayWatch;
  readonly now?: () => Date;
}

export const recordFile = (stateDir: string): string => path.join(stateDir, 'project-folders.jsonl');

async function append(stateDir: string, record: LocalFolderRecord): Promise<void> {
  await appendFile(recordFile(stateDir), `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

/** Every record, oldest first (a line that does not parse is skipped). */
export async function readLocalRecords(stateDir: string): Promise<readonly LocalFolderRecord[]> {
  const text = await readFile(recordFile(stateDir), 'utf8').catch(() => '');
  const out: LocalFolderRecord[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      out.push(JSON.parse(line) as LocalFolderRecord);
    } catch {
      // A torn last line (the process stopped mid-write) is not a record.
    }
  }
  return out;
}

export interface LocalSessionFolder {
  readonly port: ToolHostPort;
  readonly toolSet: ToolSet;
  readonly declarations: OutsideWriteDeclarations;
}

export function localSessionFolder(
  port: ToolHostPort,
  sessionId: string,
  options: LocalFolderOptions,
): LocalSessionFolder {
  const layout: ProjectLayout = projectLayout(options.dataFolder);
  const declarations = new OutsideWriteDeclarations({ root: options.projectFolder });
  const now = options.now ?? (() => new Date());
  const gated = projectFolderGate(port, {
    root: options.projectFolder,
    projectFolder: options.projectFolder,
    sessionId,
    layout,
    declarations,
    mayWriteOutside: options.mayWriteOutside,
    onOutsideWrite: (entry) => append(options.stateDir, { type: 'write', ...entry }),
    ...(options.watch === undefined
      ? {}
      : {
          strays: {
            watch: options.watch,
            onStray: (sighting) => append(options.stateDir, { type: 'stray', ...sighting }),
          },
        }),
    now,
  });
  return {
    port: gated,
    declarations,
    toolSet: createProjectLayoutToolSet({ layout, projectFolder: options.projectFolder, declarations, now }),
  };
}

/** One gate per session over a shared port: each call goes through the gate of `currentSession()`. */
export function routedFolderGate(
  port: ToolHostPort,
  currentSession: () => string | null,
  options: LocalFolderOptions,
): ToolHostPort & { readonly folderOf: (sessionId: string) => LocalSessionFolder } {
  const folders = new Map<string, LocalSessionFolder>();
  const folderOf = (sessionId: string): LocalSessionFolder => {
    let folder = folders.get(sessionId);
    if (folder === undefined) {
      folder = localSessionFolder(port, sessionId, options);
      folders.set(sessionId, folder);
    }
    return folder;
  };
  return {
    hello: () => port.hello(),
    setMode: (mode) => port.setMode(mode),
    onPermissionRequest: (handler) => port.onPermissionRequest(handler),
    call(call, callOptions) {
      const sessionId = currentSession();
      return sessionId === null ? port.call(call, callOptions) : folderOf(sessionId).port.call(call, callOptions);
    },
    folderOf,
  };
}

/** Removes exactly the session's scratch folder (never following a symlink); true when there was one. */
export const endLocalSession = (projectFolder: string, dataFolder: string, sessionId: string): Promise<boolean> =>
  removeSessionScratch(projectFolder, projectLayout(dataFolder), sessionId);
