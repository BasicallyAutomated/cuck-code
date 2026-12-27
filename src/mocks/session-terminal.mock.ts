/**
 * Stub data for terminal mode (src/api/contract/session-terminal.ts): ALL of its mock data, keyed by endpoint id. The
 * populated answer is the sample session that can open in Claude Code's terminal (none open yet: the chat shows); empty
 * is a session that cannot here (no switch is offered). Opening answers the terminal; the mock runs no program.
 * Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { CodeSessionTerminal, CodeTerminal } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_SESSION_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

/** The terminal's key in the code module's live work (the server's `session-terminal.<sessionId>`). */
export const sessionTerminalKey = (sessionId: string): string => `session-terminal.${sessionId}`;

export const SAMPLE_SESSION_TERMINAL: CodeTerminal = {
  id: 'session-term-1',
  projectId: sessionTerminalKey(SAMPLE_SESSION_ID),
  shell: 'claude',
  cols: 100,
  rows: 30,
  status: 'open',
  exitCode: null,
  createdAt: new Date(MOCK_EPOCH_MS - 60_000).toISOString(),
};

export const SESSION_TERMINAL_OPEN: CodeSessionTerminal = {
  sessionId: SAMPLE_SESSION_ID,
  harness: 'claude-code',
  available: true,
  terminal: SAMPLE_SESSION_TERMINAL,
};

export const SESSION_TERMINAL_CLOSED: CodeSessionTerminal = { ...SESSION_TERMINAL_OPEN, terminal: null };

export const SESSION_TERMINAL_UNAVAILABLE: CodeSessionTerminal = { ...SESSION_TERMINAL_CLOSED, available: false };

export function createSessionTerminalMocks() {
  return {
    getCodeSessionTerminal: {
      populated: SESSION_TERMINAL_CLOSED,
      empty: SESSION_TERMINAL_UNAVAILABLE,
      error: apiError('unavailable', 'The session’s terminal is temporarily unavailable.', 'mock-req-st-get', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<CodeSessionTerminal>,
    openCodeSessionTerminal: {
      success: SESSION_TERMINAL_OPEN,
      error: apiError('conflict', 'A reply is running in this session: wait for it to end.', 'mock-req-st-open', false),
    } satisfies MockMutationVariants<CodeSessionTerminal>,
    closeCodeSessionTerminal: {
      success: SESSION_TERMINAL_CLOSED,
      error: apiError('unavailable', 'The terminal could not be ended.', 'mock-req-st-close', true),
    } satisfies MockMutationVariants<CodeSessionTerminal>,
    // @gen:mock-variants
  };
}
