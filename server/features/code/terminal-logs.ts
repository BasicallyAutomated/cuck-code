/**
 * Terminal output with offsets over the server's realtime (A1.12). Each terminal the code module opens has a log
 * (`TerminalLogs`, packages/tool-host/src/wire/terminal.ts): every chunk is numbered by the characters before it and
 * the last TERMINAL_LOG_CHARS are kept.
 *
 *  - Live output goes to the terminal's owner as `code.terminal.output` (ephemeral: the NOTIFY payload, so every hub
 *    sends it to the owner's connections), then `code.terminal.exit` when the shell ends.
 *  - `code.terminal.attach` (a client reconnected, or opened the terminal in a new tab) is answered on THAT connection
 *    only (`reply`): the output after its offset, `code.terminal.reset` first when the log no longer reaches back
 *    that far, the exit when the shell has ended, or `code.terminal.gone`.
 *
 * Live and replayed chunks can arrive in either order and twice; the client applies a chunk only where it continues
 * what it holds (packages/ui/src/transport/realtime.ts), so nothing is shown twice or skipped. Terminals live in
 * the process that opened them (./live.ts), and so do their logs: an attach that reaches another process answers gone.
 */
import type { RealtimeEvent } from '../../../src/api/contract/index.ts';
import { terminalEvent } from '../../../src/api/worker/code-terminal.ts';
import type { HostEvent } from '../../../packages/tool-host/src/protocol/tools.ts';
import {
  TerminalLogs,
  type TerminalLogOptions,
  type TerminalServerFrame,
} from '../../../packages/tool-host/src/wire/terminal.ts';

/** Characters kept per terminal for a resume (about a few screens of scrollback times a hundred). */
export const TERMINAL_LOG_CHARS = 256_000;

export class TerminalStreams {
  readonly #listeners = new Set<(event: HostEvent) => void>();
  readonly #logs: TerminalLogs;
  readonly #publish: (userId: string, event: RealtimeEvent) => void;
  /** Whose each terminal is (an entry is removed when its open failed: its log then publishes nothing). */
  readonly #owners = new Map<string, string>();

  constructor(publish: (userId: string, event: RealtimeEvent) => void, options: TerminalLogOptions = {}) {
    this.#publish = publish;
    this.#logs = new TerminalLogs(
      {
        subscribe: (listener) => {
          this.#listeners.add(listener);
          return () => {
            this.#listeners.delete(listener);
          };
        },
      },
      { maxChars: TERMINAL_LOG_CHARS, ...options },
    );
  }

  #emit(event: HostEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  /** Starts `terminalId`'s log; its live output goes to `userId`. */
  open(terminalId: string, userId: string): void {
    this.#owners.set(terminalId, userId);
    this.#logs.track(terminalId);
    this.#logs.attach(terminalId, null, (frame) => {
      const owner = this.#owners.get(terminalId);
      if (owner !== undefined) this.#publish(owner, terminalEvent(frame));
    });
  }

  /** The terminal never opened: its log ends without a word to anyone. */
  abandon(terminalId: string): void {
    this.#owners.delete(terminalId);
    this.exit(terminalId, null);
  }

  output(terminalId: string, data: string): void {
    this.#emit({ kind: 'pty.output', ptyId: terminalId, data });
  }

  /** The shell ended (idempotent: the log keeps the first exit). */
  exit(terminalId: string, exitCode: number | null): void {
    this.#emit({ kind: 'pty.exit', ptyId: terminalId, exitCode });
  }

  /** Where the terminal's output ends now (null: no log). */
  head(terminalId: string): number | null {
    return this.#logs.head(terminalId);
  }

  /** Answers an attach through `reply`: the replay after `fromOffset` (live output keeps going to the owner). */
  replay(terminalId: string, fromOffset: number | null, reply: (event: RealtimeEvent) => void): void {
    const send = (frame: TerminalServerFrame): void => {
      reply(terminalEvent(frame));
    };
    if (fromOffset === null) {
      // "From now": nothing to replay, but the client must learn where now is, and that an ended shell ended.
      const head = this.#logs.head(terminalId);
      if (head === null) reply({ type: 'code.terminal.gone', terminalId });
      else this.#logs.attach(terminalId, head, send)();
      return;
    }
    this.#logs.attach(terminalId, fromOffset, send)();
  }

  dispose(): void {
    this.#logs.dispose();
    this.#owners.clear();
  }
}
