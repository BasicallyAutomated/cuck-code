/**
 * Which sessions are open in their terminal now (terminal mode, ./service.ts): held in this server process, like the
 * terminals themselves (a restart ends them). While a session is held here it has ONE writer, its terminal: a message
 * sent in the chat is refused (`refuseWhileInTerminal`, `session_in_terminal`), and so is a change of harness. A held
 * session is not a live turn (../live.ts): the transcript reader must go on reading what the terminal writes.
 *
 * A session stays held from the moment its terminal starts opening until the last read of its turns after the program
 * ended (`ending`), so no message can start a turn that would take those turns' place first.
 */
import type { CodeSessionTerminalHarness, CodeTerminal } from '../../../../src/api/contract/index.ts';
import { HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';

/** The terminal's key in the code module's live work (its realtime channel's project part: no `:` in it). */
export const sessionTerminalKey = (sessionId: string): string => `session-terminal.${sessionId}`;

export interface HeldTerminal {
  readonly sessionId: string;
  readonly userId: string;
  readonly harness: CodeSessionTerminalHarness;
  /** `opening` until its program runs, `open` while it does, `ending` from its exit to the last read of its turns. */
  state: 'opening' | 'open' | 'ending';
  /** The terminal as the code module answers it (null while it opens). */
  view: CodeTerminal | null;
  /**
   * The secret its own program's messages carry (a Cuck Code CLI writes through this server, `SESSION_WRITER_HEADER`);
   * null for Claude Code, whose turns come from its transcript and never through a message here.
   */
  readonly writer: string | null;
  /** Ends the terminal's program (null while it opens). */
  close: (() => Promise<void>) | null;
  /** Settles once the session is let go of (its last read done). */
  readonly released: Promise<void>;
  readonly release: () => void;
}

const held = new WeakMap<AppServices, Map<string, HeldTerminal>>();

function heldOf(services: AppServices): Map<string, HeldTerminal> {
  let map = held.get(services);
  if (map === undefined) {
    map = new Map();
    held.set(services, map);
  }
  return map;
}

/** The session's terminal, when one holds it (opening, open or ending). */
export function heldTerminal(services: AppServices, sessionId: string): HeldTerminal | null {
  return held.get(services)?.get(sessionId) ?? null;
}

/** Whether the session is open in its terminal: its one writer until that terminal ends. */
export const isInTerminal = (services: AppServices, sessionId: string): boolean =>
  heldTerminal(services, sessionId) !== null;

export const IN_TERMINAL_MESSAGE =
  'This session is open in its terminal: end the terminal session (or type /exit in it) to chat here.';

/**
 * Refuses a message (or a change of harness) on a session open in its terminal; `writer`: the secret the request
 * carries, which lets the terminal's own program (a Cuck Code CLI) write.
 */
export function refuseWhileInTerminal(services: AppServices, sessionId: string, writer?: string): void {
  const held = heldTerminal(services, sessionId);
  if (held === null || (held.writer !== null && writer === held.writer)) return;
  throw new HttpError('session_in_terminal', IN_TERMINAL_MESSAGE);
}

/**
 * Refuses a turn that starts while the session is open in a terminal that writes no messages here (Claude Code's):
 * a loop, a schedule or a message that passed the route's check a moment before the terminal opened. A Cuck Code
 * terminal's CLI starts its turns here itself, so its session is checked at the route only (`refuseWhileInTerminal`).
 */
export function refuseTurnWhileInTerminal(services: AppServices, sessionId: string): void {
  const held = heldTerminal(services, sessionId);
  if (held !== null && held.writer === null) throw new HttpError('session_in_terminal', IN_TERMINAL_MESSAGE);
}

/** Holds the session for a terminal that is starting to open; null when another one already holds it. */
export function holdSession(
  services: AppServices,
  entry: Pick<HeldTerminal, 'sessionId' | 'userId' | 'harness' | 'writer'>,
): HeldTerminal | null {
  const map = heldOf(services);
  if (map.has(entry.sessionId)) return null;
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const terminal: HeldTerminal = {
    ...entry,
    state: 'opening',
    view: null,
    close: null,
    released,
    release: () => {
      if (map.get(entry.sessionId) === terminal) map.delete(entry.sessionId);
      release();
    },
  };
  map.set(entry.sessionId, terminal);
  return terminal;
}

/** Every session held now (shutdown ends their terminals). */
export function heldTerminals(services: AppServices): readonly HeldTerminal[] {
  return [...(held.get(services)?.values() ?? [])];
}
