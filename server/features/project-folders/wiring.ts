/**
 * A session's project folder, wired (A1.21–A1.23): the folder gate over its tool-host port with this server's records
 * as the sinks, the `project-layout` tools, the layout in its instructions, and what happens when it ends.
 *
 * The session hosting wraps the port it gives the runtime (beside the secrets' redacting decorator):
 *
 *   const folders = await sessionFolders(services, { userId, projectId, sessionId, projectDir: project.dir });
 *   createRuntime({ tools: folders.wrap(port), extraToolSets: [folders.toolSet], instructions: folders.instruct(src) })
 *   … and when the session ends: endSessionFolders(services, project.dir, sessionId)
 *
 * On this server's own disk (`onHubDisk`, the default: local mode, a host the server runs) the gate decides by real
 * path and watches the home and temp folders for strays. A host elsewhere (a worker, a sandbox) passes its own `host`
 * paths; the gate then decides through the host's `fs.stat` and no watch runs here.
 */
import type { AgentSession, ToolHostPort } from '@cuckcode/agent-runtime';
import {
  OutsideWriteDeclarations,
  createProjectLayoutToolSet,
  projectFolderGate,
  projectLayout,
  withLayoutInstructions,
  type AnyAgentTool,
  type InstructionSource,
  type ProjectLayout,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import type { AppServices } from '../../core/module.ts';
import { projectsRoot } from '../storage/module.ts';
import { HUB_MACHINE, layoutOf, mayWriteOutside, recordOutsideWrite, recordStray } from './service.ts';
import {
  homeAndTempFolders,
  nodeStrayWatch,
  realOrNearest,
  removeSessionScratch,
  type WatchedFolder,
} from '../../../packages/cli/src/local/project-folder-node.ts';

export interface SessionFolderOptions {
  /** Who runs the session (whose permission to write outside is asked). */
  readonly userId: string;
  readonly projectId: string;
  readonly sessionId: string;
  /** The project's folder on this server's disk. */
  readonly projectDir: string;
  /** The tool host's view, when it is not this disk's (a worker, a sandbox): its root and the project folder in it. */
  readonly host?: { readonly root: string; readonly projectFolder: string; readonly windows?: boolean };
  /** Whether that host's files are on this server's disk (real paths, the stray watch); default: no `host` given. */
  readonly onHubDisk?: boolean;
  /** Folders to watch for strays on this disk (default: home and temp); none when `host` is given. */
  readonly watch?: readonly WatchedFolder[];
  /** Where the host's files are, for the strays it records (`hub`, or a worker lease's machine id). */
  readonly machine?: string;
}

export interface SessionFolders {
  readonly layout: ProjectLayout;
  readonly declarations: OutsideWriteDeclarations;
  /** The session's port, gated. */
  wrap(port: ToolHostPort): ToolHostPort;
  readonly toolSet: ToolSet;
  /** The session's instructions with the layout added. */
  instruct(source: InstructionSource): InstructionSource;
}

export async function sessionFolders(services: AppServices, options: SessionFolderOptions): Promise<SessionFolders> {
  const own = layoutOf(services);
  const layout: ProjectLayout =
    folderSeams.mutant === 'scratchOutside'
      ? { ...own, folders: { ...own.folders, scratch: `../../${own.folders.scratch}` } }
      : own;
  const onHubDisk = options.onHubDisk ?? options.host === undefined;
  const host = options.host ?? { root: options.projectDir, projectFolder: options.projectDir };
  const declarations = new OutsideWriteDeclarations({ root: host.root, windows: host.windows ?? false });
  const who = { projectId: options.projectId, userId: options.userId };
  const root = await projectsRoot(services);
  const watch = onHubDisk ? nodeStrayWatch(options.watch ?? homeAndTempFolders(), [root]) : null;
  return {
    layout,
    declarations,
    wrap: (port) =>
      folderSeams.mutant === 'gateSkipped'
        ? port
        : projectFolderGate(port, {
            root: host.root,
            windows: host.windows ?? false,
            sessionId: options.sessionId,
            layout,
            projectFolder: host.projectFolder,
            declarations,
            mayWriteOutside: () => mayWriteOutside(services.db, options.projectId, options.userId),
            onOutsideWrite: (entry) => recordOutsideWrite(services, who, entry),
            ...(onHubDisk ? { realPath: realOrNearest } : {}),
            strays: {
              // Off this disk nothing is watched (`scan` answers none); a write outside with a reason is still recorded,
              // with the machine it is on.
              watch: watch ?? { scan: () => Promise.resolve([]) },
              onStray: (sighting) => recordStray(services, who, sighting, options.machine ?? HUB_MACHINE),
            },
            now: services.now,
          }),
    toolSet: createProjectLayoutToolSet({ layout, projectFolder: host.projectFolder, declarations, now: services.now }),
    instruct: (source) => withLayoutInstructions(source, layout, host.projectFolder),
  };
}

/** When a session ends: its own scratch folder goes (nothing of any other session's), and its folder state. */
export async function endSessionFolders(
  services: AppServices,
  projectDir: string,
  sessionId: string,
): Promise<boolean> {
  if (folderSeams.mutant === 'keepScratch') return false;
  forgetSessionFolders(services, sessionId);
  return removeSessionScratch(projectDir, layoutOf(services), sessionId);
}

/**
 * A verifier's mutants (never set by the app): `gateSkipped` hands the session the port with no folder gate;
 * `keepScratch` leaves a closed session's scratch where it is; `scratchOutside` puts the session's scratch folder
 * (its TMPDIR) outside the project folder.
 */
export type FolderMutant = 'gateSkipped' | 'keepScratch' | 'scratchOutside';
export const folderSeams: { mutant: FolderMutant | undefined } = { mutant: undefined };

/**
 * One session's folder state for the whole session, across its turns (its declared reasons outlive a turn), per host
 * it runs on: the hosting asks for it at each turn (../sessions/hosting.ts).
 */
const registries = new WeakMap<AppServices, Map<string, Promise<SessionFolders>>>();

const registryOf = (services: AppServices): Map<string, Promise<SessionFolders>> => {
  let registry = registries.get(services);
  if (registry === undefined) {
    registry = new Map();
    registries.set(services, registry);
  }
  return registry;
};

export function foldersOfSession(services: AppServices, options: SessionFolderOptions): Promise<SessionFolders> {
  const key = `${options.sessionId}\u0000${options.machine ?? HUB_MACHINE}`;
  const registry = registryOf(services);
  let folders = registry.get(key);
  if (folders === undefined) {
    folders = sessionFolders(services, options);
    folders.catch(() => registry.delete(key));
    registry.set(key, folders);
  }
  return folders;
}

/** The folders a session already has on this hub's disk (null before its first turn opened a host). */
export function knownSessionFolders(services: AppServices, sessionId: string): Promise<SessionFolders> | null {
  return registryOf(services).get(`${sessionId}\u0000${HUB_MACHINE}`) ?? null;
}

function forgetSessionFolders(services: AppServices, sessionId: string): void {
  const registry = registryOf(services);
  for (const key of [...registry.keys()]) if (key.startsWith(`${sessionId}\u0000`)) registry.delete(key);
}

/**
 * The `project-layout` tools for every session of an app: each call is answered from the calling session's own
 * folder state (`resolve`), so one tool set serves all of them. A session whose folders cannot be had answers a gap.
 */
export function sessionLayoutToolSet(resolve: (session: AgentSession) => Promise<SessionFolders | null>): ToolSet {
  const shape = createProjectLayoutToolSet({
    layout: projectLayout('.app'),
    projectFolder: '/',
    declarations: new OutsideWriteDeclarations({ root: '/' }),
  });
  return {
    folder: shape.folder,
    create: (context) =>
      shape.create(context).map((tool): AnyAgentTool => ({
        ...tool,
        async execute(toolContext, input) {
          const folders = await resolve(toolContext.session).catch(() => null);
          if (folders === null)
            return { ok: false, reason: 'gap', message: "this session's project folder is not open" };
          const own = folders.toolSet.create(context).find((each) => each.name === tool.name);
          if (own === undefined) return { ok: false, reason: 'gap', message: `no ${tool.name} here` };
          return own.execute(toolContext, input);
        },
      })),
  };
}
