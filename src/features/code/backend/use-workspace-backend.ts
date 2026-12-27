/**
 * The workspace backend of the open project, created when the project (or where its tools run) is chosen and
 * disposed when it changes or the tab unmounts — closing its terminals, its runs and, in local mode, the desktop
 * app's host sessions on the folder. The local backend loads in its own chunk, on first use.
 */
import { useEffect, useState } from 'react';
import type { ApiErrorBody } from '../../../api/contract/index.ts';
import type { CodeWorkspaceSwitches } from '../../../app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { createServerWorkspace } from './server-backend.ts';

/** Where a project's tools run: the server's sandbox, or the folder granted on this computer (local mode). */
export type WorkspaceHost = 'server' | 'local';

export type WorkspaceBackendState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly backend: CodeWorkspaceBackend }
  | { readonly status: 'error'; readonly error: ApiErrorBody };

export function useWorkspaceBackend(
  projectId: string,
  host: WorkspaceHost,
  switches: CodeWorkspaceSwitches,
): WorkspaceBackendState {
  const { api, platform } = useServices();
  const tools = platform.localTools ?? null;
  const { languageServer } = switches;
  // Keyed by what it was opened for: a new project or host reads as loading until its backend is there.
  const key = `${projectId}:${host}:${String(languageServer)}`;
  const [stored, setStored] = useState<{ readonly key: string; readonly state: WorkspaceBackendState } | null>(null);

  useEffect(() => {
    let disposed = false;
    let backend: CodeWorkspaceBackend | null = null;
    const opening: Promise<CodeWorkspaceBackend> =
      host === 'local' && tools !== null
        ? // Its own chunk: a build without local mode (or a web visit) never loads it.
          import('../../../app/code/local/local-workspace.ts').then(({ openLocalWorkspace }) =>
            openLocalWorkspace({ api, tools, projectId }),
          )
        : Promise.resolve(createServerWorkspace({ api, projectId, languageServer }));
    opening.then(
      (opened) => {
        if (disposed) {
          void opened.dispose();
          return;
        }
        backend = opened;
        setStored({ key, state: { status: 'ready', backend: opened } });
      },
      (error: unknown) => {
        if (!disposed) setStored({ key, state: { status: 'error', error: toApiErrorBody(error) } });
      },
    );
    return () => {
      disposed = true;
      void backend?.dispose();
    };
  }, [api, tools, projectId, host, languageServer, key]);

  return stored?.key === key ? stored.state : { status: 'loading' };
}
