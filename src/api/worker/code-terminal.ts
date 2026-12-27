/**
 * A terminal's offset log (packages/tool-host/src/wire/terminal.ts, `TerminalLogs`) as realtime events (A1.12): the
 * one mapping the server (server/features/code/terminal-logs.ts) and the mock API (./mock/code-workspace.ts) both use,
 * so the app sees the same `code.terminal.*` events from either.
 */
import type { TerminalServerFrame } from '../../../packages/tool-host/src/wire/terminal.ts';
import type { CodeRealtimeEvent } from '../contract/index.ts';

export function terminalEvent(frame: TerminalServerFrame): CodeRealtimeEvent {
  switch (frame.type) {
    case 'term.output':
      return { type: 'code.terminal.output', terminalId: frame.ptyId, offset: frame.offset, data: frame.data };
    case 'term.reset':
      return { type: 'code.terminal.reset', terminalId: frame.ptyId, offset: frame.offset };
    case 'term.exit':
      return { type: 'code.terminal.exit', terminalId: frame.ptyId, offset: frame.offset, exitCode: frame.exitCode };
    case 'term.error':
      return { type: 'code.terminal.gone', terminalId: frame.ptyId };
  }
}

/** A valid `fromOffset` of `code.terminal.attach` (null, or a whole number of characters), else undefined. */
export function attachOffset(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
