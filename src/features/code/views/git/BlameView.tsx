/**
 * The "Who wrote it" panel of the Code tab (A2.30): ./BlamePanel.tsx over the open editor tab's file and the line its
 * caret is on (../../state/cursor.ts), asking the hub
 * (`getCodeBlame`, read from the `Cuck-Session` trailer of the line's commit) and loading a session's transcript
 * with `listCodeSessionMessages`. Registered by ./panel.ts.
 */
import { useCallback } from 'react';
import type { Id } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { HISTORY_LIMIT } from '../../state/agent.ts';
import { useEditorCursor } from '../../state/cursor.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { BlamePanel } from './BlamePanel.tsx';

export function BlameView() {
  const { api } = useServices();
  const { project, editor } = useWorkspace();
  const cursor = useEditorCursor();
  const path = editor.entries.find((entry) => entry.id === editor.activeId)?.path ?? null;
  const lookUp = useCallback(
    (line: number) => {
      if (path === null) return Promise.reject(new Error('no file is open'));
      return api.getCodeBlame(project.id, { path, line });
    },
    [api, project.id, path],
  );
  const loadTranscript = useCallback(
    async (sessionId: Id) => (await api.listCodeSessionMessages(sessionId, { limit: HISTORY_LIMIT })).data,
    [api],
  );
  // Keyed by the file: another file starts a fresh look-up.
  return (
    <BlamePanel
      key={path ?? ''}
      path={path}
      cursorLine={cursor?.line ?? null}
      lookUp={lookUp}
      loadTranscript={loadTranscript}
    />
  );
}
