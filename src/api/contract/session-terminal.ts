/**
 * Terminal mode (2026-11-29): a code session opened in its harness's own terminal on the server's machine. The server is
 * server/features/sessions/terminal.
 *
 *  - A Claude Code session runs the real interactive `claude`, resumed on that session's own Claude Code session as
 *    its current Claude account, in the project's folder; a Cuck Code session runs this app's CLI resumed on the same
 *    session. What the terminal does comes back into the chat (Claude Code's turns are read from its transcript).
 *  - ONE WRITER: while the terminal is open, a message sent in the chat is refused (`session_in_terminal`), and so is a
 *    change of harness; opening it is refused (`conflict`) while a reply runs. It ends when its program exits (the
 *    person types `/exit`) or on `closeCodeSessionTerminal`.
 *  - The terminal is the code module's (its realtime channel `terminal:<terminal.projectId>:<terminal.id>`, and the
 *    `code.terminal.*` input, resize and attach actions); `terminal.projectId` is the terminal's own key there.
 */
import type { CodeTerminal } from './code.ts';
import type { Id } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/**
 * The header a Cuck Code terminal's CLI sends its messages with: the session's one writer while it runs is that
 * terminal, and this names it (a per-terminal secret the server hands the CLI in its environment, never stored).
 */
export const SESSION_WRITER_HEADER = 'x-session-writer';
/** The variable (after the CLI's prefix, `<PREFIX>_SESSION_WRITER`) that carries it to the CLI. */
export const SESSION_WRITER_VARIABLE = 'SESSION_WRITER';

/** What runs in a session's terminal: the real Claude Code, or this app's own CLI. */
export const CODE_SESSION_TERMINAL_HARNESSES = ['claude-code', 'cuck'] as const;
export type CodeSessionTerminalHarness = (typeof CODE_SESSION_TERMINAL_HARNESSES)[number];

export interface CodeSessionTerminal {
  readonly sessionId: Id;
  /** What runs (or would run) in it, by the session's harness now. */
  readonly harness: CodeSessionTerminalHarness;
  /** Whether it can be opened on this server (the harness is installed here; the session runs here). */
  readonly available: boolean;
  /** The open terminal; null when the session is open in none. */
  readonly terminal: CodeTerminal | null;
}

export interface OpenCodeSessionTerminalRequest {
  readonly cols: number;
  readonly rows: number;
}

export const sessionTerminalApi = defineApi({
  endpoints: {
    getCodeSessionTerminal: endpoint.get('/v1/code/sessions/:sessionId/terminal').returns<CodeSessionTerminal>(),
    openCodeSessionTerminal: endpoint
      .post('/v1/code/sessions/:sessionId/terminal')
      .body<OpenCodeSessionTerminalRequest>()
      .returns<CodeSessionTerminal>(),
    closeCodeSessionTerminal: endpoint.delete('/v1/code/sessions/:sessionId/terminal').returns<CodeSessionTerminal>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The session's terminal: open or not, and which harness runs in it. */
    getCodeSessionTerminal: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionTerminal', { path: { sessionId } }, options),
    /** Opens the session in its terminal, or answers the one already open; `conflict` while a reply runs. */
    openCodeSessionTerminal: (sessionId: Id, body: OpenCodeSessionTerminalRequest, options?: RequestOptions) =>
      request('openCodeSessionTerminal', { path: { sessionId }, body }, options),
    /** Ends the session's terminal (its turns are read into the chat first); nothing when none is open. */
    closeCodeSessionTerminal: (sessionId: Id, options?: RequestOptions) =>
      request('closeCodeSessionTerminal', { path: { sessionId } }, options),
    // @gen:client
  }),
});
