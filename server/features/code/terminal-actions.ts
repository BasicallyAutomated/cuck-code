/**
 * The code module's realtime actions (its `realtimeAction` hook): terminal input, size and attach (A1.12: the replay
 * a reconnecting client asks for, ./terminal-logs.ts), and the language-server proxy, which answers `unavailable`
 * until a language server runs in the sandbox. Every action is checked here: the hub only checks the frame's envelope.
 */
import type { CodeRealtimeAction, RealtimeAction } from '../../../src/api/contract/index.ts';
import { attachOffset } from '../../../src/api/worker/code-terminal.ts';
import type { RealtimeActionContext } from '../../core/events.ts';
import type { LiveWork } from './live.ts';

function isCodeAction(action: RealtimeAction): action is CodeRealtimeAction {
  return action.type.startsWith('code.');
}

export async function codeRealtimeAction(
  action: RealtimeAction,
  context: RealtimeActionContext,
  live: LiveWork,
): Promise<boolean> {
  if (!isCodeAction(action)) return false;
  const userId = context.principal.userId;
  switch (action.type) {
    case 'code.terminal.input':
      if (typeof action.data !== 'string' || action.data === '') return true;
      await live.input(action.projectId, userId, action.terminalId, action.data).catch(() => undefined);
      return true;
    case 'code.terminal.attach': {
      const from = attachOffset(action.fromOffset);
      if (from === undefined || typeof action.terminalId !== 'string' || typeof action.projectId !== 'string') {
        return true;
      }
      live.attachTerminal(action.projectId, userId, action.terminalId, from, (event) => {
        context.reply(event);
      });
      return true;
    }
    case 'code.terminal.resize':
      if (!Number.isInteger(action.cols) || !Number.isInteger(action.rows)) return true;
      if (action.cols < 1 || action.rows < 1 || action.cols > 1000 || action.rows > 1000) return true;
      await live.resize(action.projectId, userId, action.terminalId, action.cols, action.rows).catch(() => undefined);
      return true;
    case 'code.lsp.request':
      context.reply({
        type: 'code.lsp.response',
        requestId: action.requestId,
        result: null,
        error: {
          code: 'unavailable',
          message: 'No language server runs for this project yet.',
          retryable: false,
          requestId: action.requestId,
        },
      });
      return true;
    case 'code.lsp.open':
    case 'code.lsp.change':
    case 'code.lsp.close':
      // No language server keeps documents yet: not handled here (another module may).
      return false;
  }
}
