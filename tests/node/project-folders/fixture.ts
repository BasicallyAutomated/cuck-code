/**
 * Project folders' test fixture: two projects (A and B) on a REAL Node tool host, a home and a temp folder beside
 * them, and the folder gate with recording sinks. The host root is either the whole base folder (a wide host: local
 * mode on a person's machine, where navigation reaches everything) or the project folder itself (the server's).
 */
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inProcessToolHost, type ToolHostPort } from '@cuckcode/agent-runtime';
import {
  OutsideWriteDeclarations,
  createProjectLayoutToolSet,
  projectFolderGate,
  projectLayout,
  type OutsideWriteEntry,
  type StraySighting,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import { createNodeToolHost, type NodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { nodeStrayWatch, realOrNearest } from '../../../packages/cli/src/local/project-folder-node.ts';

/** A data folder made up for the tests (the brand's own name is never spelled in tests). */
export const DATA = '.app';
export const LAYOUT = projectLayout(DATA);

export interface Base {
  readonly base: string;
  readonly projectA: string;
  readonly projectB: string;
  readonly home: string;
  readonly tmp: string;
  cleanup(): Promise<void>;
}

export async function makeBase(): Promise<Base> {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'pf-')));
  const projectA = path.join(base, 'projects', 'org', 'A');
  const projectB = path.join(base, 'projects', 'org', 'B');
  const home = path.join(base, 'home');
  const tmp = path.join(base, 'tmp');
  for (const dir of [projectA, projectB, home, tmp]) await mkdir(dir, { recursive: true });
  return { base, projectA, projectB, home, tmp, cleanup: () => rm(base, { recursive: true, force: true }) };
}

export interface Gated {
  readonly host: NodeToolHost;
  readonly port: ToolHostPort;
  readonly toolSet: ToolSet;
  readonly declarations: OutsideWriteDeclarations;
  readonly writes: OutsideWriteEntry[];
  readonly strays: StraySighting[];
  readonly grant: { allowed: boolean };
}

export async function gated(options: {
  readonly root: string;
  readonly project: string;
  readonly sessionId: string;
  readonly watch?: readonly string[];
  readonly exclude?: readonly string[];
  /** false: decide without real paths (the remote-host walk through `fs.stat`). */
  readonly realPaths?: boolean;
}): Promise<Gated> {
  const host = await createNodeToolHost({
    root: options.root,
    permissions: { mode: 'bypass', allowBypass: true, ask: () => Promise.resolve('allow_once') },
  });
  const declarations = new OutsideWriteDeclarations({ root: options.root });
  const writes: OutsideWriteEntry[] = [];
  const strays: StraySighting[] = [];
  const grant = { allowed: false };
  const watch =
    options.watch === undefined
      ? undefined
      : nodeStrayWatch(
          options.watch.map((dir) => ({ dir, skipHidden: false })),
          options.exclude ?? [],
        );
  const port = projectFolderGate(inProcessToolHost(host), {
    root: options.root,
    projectFolder: options.project,
    sessionId: options.sessionId,
    layout: LAYOUT,
    declarations,
    mayWriteOutside: () => Promise.resolve(grant.allowed),
    onOutsideWrite: (entry) => {
      writes.push(entry);
    },
    ...(options.realPaths === false ? {} : { realPath: realOrNearest }),
    ...(watch === undefined
      ? {}
      : {
          strays: {
            watch,
            onStray: (sighting: StraySighting) => {
              strays.push(sighting);
            },
          },
        }),
  });
  const toolSet = createProjectLayoutToolSet({ layout: LAYOUT, projectFolder: options.project, declarations });
  return { host, port, toolSet, declarations, writes, strays, grant };
}

export const signal = (): AbortSignal => new AbortController().signal;
