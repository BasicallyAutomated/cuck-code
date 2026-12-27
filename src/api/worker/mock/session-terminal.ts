/**
 * Terminal mode's mock fragment: serves src/mocks/session-terminal.mock.ts and keeps each change, so a later read
 * answers it: opening gives the session its terminal (the same one again while it is open), ending it takes it away.
 * The mock runs no program: the terminal's realtime channel has nothing on it.
 */
import type { CodeSessionTerminal, sessionTerminalApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import {
  createSessionTerminalMocks,
  SAMPLE_SESSION_TERMINAL,
  sessionTerminalKey,
} from '../../../mocks/session-terminal.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createSessionTerminalMock: MockFeature<typeof sessionTerminalApi> = (mock) => {
  const data = mock.data.endpoints;
  const changed = new Map<string, CodeSessionTerminal>();
  const closed = (sessionId: string): CodeSessionTerminal => ({ ...data.getCodeSessionTerminal.populated, sessionId });
  const keep = (view: CodeSessionTerminal): CodeSessionTerminal => {
    changed.set(view.sessionId, view);
    return view;
  };
  return {
    getCodeSessionTerminal: ({ path }, ctx) =>
      mock.query('getCodeSessionTerminal', path.sessionId, null, ctx, data.getCodeSessionTerminal, (mode) => {
        mock.code?.session(path.sessionId);
        return (
          changed.get(path.sessionId) ??
          (mode === 'empty'
            ? { ...data.getCodeSessionTerminal.empty, sessionId: path.sessionId }
            : closed(path.sessionId))
        );
      }),
    openCodeSessionTerminal: ({ path, body }, ctx) =>
      mock.mutation('openCodeSessionTerminal', null, ctx, data.openCodeSessionTerminal, () => {
        mock.code?.session(path.sessionId);
        const open = changed.get(path.sessionId);
        if (open?.terminal != null) return open;
        return keep({
          ...data.openCodeSessionTerminal.success,
          sessionId: path.sessionId,
          terminal: {
            ...SAMPLE_SESSION_TERMINAL,
            id: mock.newId(),
            projectId: sessionTerminalKey(path.sessionId),
            cols: body.cols,
            rows: body.rows,
            createdAt: mock.iso(),
          },
        });
      }),
    closeCodeSessionTerminal: ({ path }, ctx) =>
      mock.mutation('closeCodeSessionTerminal', null, ctx, data.closeCodeSessionTerminal, () => {
        mock.code?.session(path.sessionId);
        return keep(closed(path.sessionId));
      }),
    // @gen:handlers
  };
};

/** Terminal mode's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const sessionTerminalMockFragment: MockFragment<typeof sessionTerminalApi> = {
  needs: [codeApi],
  data: createSessionTerminalMocks,
  handlers: createSessionTerminalMock,
};
