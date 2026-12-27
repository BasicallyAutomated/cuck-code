/**
 * One terminal of the server workspace (./server-backend.ts) followed over the kit's realtime transport (A1.12): its
 * output from offset 0 (what the shell printed before the subscription is replayed first), a reset starts the screen
 * over, the end or a terminal that is gone reports the exit, and input and size are actions the transport sends once
 * the connection is open (keystrokes a few ms apart as one action, INPUT_COALESCE_MS).
 */
import type { CodeTerminal } from '../../../api/contract/index.ts';
import {
  appendCapped,
  outputChannel,
  type RealtimeTransport,
  type TextChunk,
  type TextEnd,
  type WorkspaceTerminal,
} from '@cuckcode/ui/code';
import { uuidv7 } from '../../../lib/uuid.ts';
import { terminalChannel } from './terminal-link.ts';

/**
 * Keystrokes within this many ms go as ONE input action: the realtime connection allows 30 actions a second per
 * connection (REALTIME_ACTIONS_PER_SECOND) and drops, then closes on, a flood, which fast typing or a paste is.
 */
export const INPUT_COALESCE_MS = 8;

/** ESC c, a terminal's full reset (xterm clears its screen and scrollback). */
const RESET_SCREEN = '\u001bc';

export interface FollowedTerminal {
  readonly terminal: WorkspaceTerminal;
  /** Stops following it (no close on the server). */
  readonly unfollow: () => void;
}

export function followTerminal(
  transport: RealtimeTransport,
  opened: Pick<CodeTerminal, 'id' | 'projectId' | 'shell'>,
  close: () => Promise<void>,
): FollowedTerminal {
  const channel = terminalChannel(opened.projectId, opened.id);
  const output = outputChannel();
  const exits = new Set<(exitCode: number | null) => void>();
  let text = '';
  let typed = '';
  let typing: ReturnType<typeof setTimeout> | undefined;
  const sendTyped = (): void => {
    clearTimeout(typing);
    typing = undefined;
    if (typed === '') return;
    const data = typed;
    typed = '';
    void transport.send({ channel, type: 'input', payload: { data }, id: uuidv7() });
  };
  const unfollow = transport.subscribe<TextChunk, TextEnd>(channel, 0, {
    event: ({ payload }) => {
      text = appendCapped(text, payload.data);
      output.write(payload.data);
    },
    reset: () => {
      // What came before is gone: start the screen over (RIS) and keep only what follows. `output.clear()` would
      // drop the terminal view's subscription instead.
      text = RESET_SCREEN;
      output.write(RESET_SCREEN);
    },
    end: ({ exitCode }) => {
      for (const listener of exits) listener(exitCode);
    },
    gone: () => {
      for (const listener of exits) listener(null);
    },
  });
  const terminal: WorkspaceTerminal = {
    id: opened.id,
    shell: opened.shell,
    output,
    scrollback: () => text,
    input: (data) => {
      typed += data;
      typing ??= setTimeout(sendTyped, INPUT_COALESCE_MS);
    },
    resize: (cols, rows) => {
      sendTyped();
      void transport.send({ channel, type: 'resize', payload: { cols, rows }, id: uuidv7() });
    },
    onExit: (listener) => {
      exits.add(listener);
      return () => {
        exits.delete(listener);
      };
    },
    close: async () => {
      sendTyped();
      await close();
      unfollow();
    },
  };
  return { terminal, unfollow };
}
