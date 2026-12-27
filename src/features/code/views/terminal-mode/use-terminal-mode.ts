/**
 * Terminal mode (2026-11-29; src/api/contract/session-terminal.ts): a code session opened in its harness's own
 * terminal on the server's machine — Claude Code itself on a Claude Code session, the Cuck Code CLI on a Cuck Code one
 * — swapped in for the chat. The switch only changes what the panel shows: the terminal keeps running behind the chat
 * until its program exits (`/exit`) or the person ends it, and while it runs it is the session's one writer (the
 * composer waits, the server refuses a message with `session_in_terminal`).
 *
 * The terminal is followed over the app's realtime connection like the Code tab's own (../../../../app/code/terminal):
 * from offset 0, so a page that comes back to a running one sees what it printed. When it ends, the session's state is
 * read again (the server answers once the terminal's turns are read into the chat) and the chat is reloaded.
 * Offered on a server session whose harness can open a terminal here (`available`), never on a projectless chat (it
 * has no server), and only while the build has terminals (`code.terminal`).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createRealtimeTransport, type WorkspaceTerminal } from '@cuckcode/ui/code';
import { useToast } from '@cuckcode/ui';
import { CAPABILITIES } from '../../../../../config/capabilities.ts';
import type { ApiErrorBody, CodeSessionTerminalHarness, CodeTerminal } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { followTerminal } from '../../../../app/code/terminal/follow-terminal.ts';
import { createTerminalLink } from '../../../../app/code/terminal/terminal-link.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

const TERMINALS: boolean = CAPABILITIES.code.terminal;

/** The size a terminal opens at; the page's terminal sends its own once it has measured itself. */
export const OPEN_SIZE = { cols: 100, rows: 30 } as const;

export const terminalModeKey = (sessionId: string) => [...CODE_QUERY_KEY, 'session-terminal', sessionId] as const;

export type TerminalModeApi = Pick<
  ApiClient,
  'getCodeSessionTerminal' | 'openCodeSessionTerminal' | 'closeCodeSessionTerminal' | 'subscribe' | 'sendRealtime'
>;

export interface TerminalMode {
  /** The switch is offered for this session (its terminal can open here, or one is open). */
  readonly offered: boolean;
  readonly harness: CodeSessionTerminalHarness;
  /** The session is open in its terminal: the chat's composer waits. */
  readonly live: boolean;
  /** The panel shows the terminal (else the chat). */
  readonly showing: boolean;
  /** The followed terminal (its output, input and size), while one is open. */
  readonly terminal: WorkspaceTerminal | null;
  readonly opening: boolean;
  readonly ending: boolean;
  /** Why the last open failed (the pane offers to try again). */
  readonly openError: ApiErrorBody | null;
  /** The switch: shows the terminal (opening it when none is open), or the chat again. */
  toggle(): void;
  /** Ends the terminal (its turns come into the chat). */
  end(): void;
}

interface Followed {
  readonly id: string;
  readonly terminal: WorkspaceTerminal;
}

/**
 * The terminal the panel follows, outside React (the hook reads it with useSyncExternalStore): `follow` subscribes to
 * one terminal and answers how to stop; stopping never closes the terminal on the server (it outlives the view).
 */
function createFollower(api: TerminalModeApi) {
  let current: Followed | null = null;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  return {
    current: (): Followed | null => current,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    follow: (sessionId: string, opened: Pick<CodeTerminal, 'id' | 'projectId' | 'shell'>): (() => void) => {
      const link = createTerminalLink(api);
      const { terminal, unfollow } = followTerminal(createRealtimeTransport(link), opened, () =>
        api.closeCodeSessionTerminal(sessionId).then(() => undefined),
      );
      const mine: Followed = { id: opened.id, terminal };
      current = mine;
      notify();
      return () => {
        unfollow();
        link.dispose();
        if (current === mine) {
          current = null;
          notify();
        }
      };
    },
  };
}

export function useTerminalMode(
  api: TerminalModeApi,
  session: { readonly id: string; readonly toolHost: string; readonly status: string } | null,
  onEnded: () => void,
): TerminalMode {
  const t = useCopy();
  const toast = useToast();
  const client = useQueryClient();
  const sessionId = session?.id ?? null;
  const served = TERMINALS && session !== null && session.toolHost === 'server';
  const key = terminalModeKey(sessionId ?? '');
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.getCodeSessionTerminal(sessionId ?? '', { signal }),
    enabled: served,
    retry: false,
  });
  // The person's choice for this session; none yet: the terminal shows while one is open.
  const [choice, setChoice] = useState<{ readonly sessionId: string; readonly show: boolean } | null>(null);
  const [follower] = useState(() => createFollower(api));
  const followed = useSyncExternalStore(follower.subscribe, follower.current);
  const opened = served ? (query.data?.terminal ?? null) : null;
  const id = opened?.status === 'open' ? opened.id : null;
  const channel = opened?.projectId ?? null;
  const shell = opened?.shell ?? null;
  // Followed once per terminal (its id): a later answer naming the same terminal keeps the subscription.
  useEffect(
    () =>
      sessionId === null || id === null || channel === null || shell === null
        ? undefined
        : follower.follow(sessionId, { id, projectId: channel, shell }),
    [follower, sessionId, id, channel, shell],
  );
  // It ended (`/exit`, or ended from elsewhere): the server answers once its turns are in the chat, then the chat
  // reloads and shows again.
  useEffect(
    () =>
      followed?.terminal.onExit(() => {
        setChoice(null);
        void client.invalidateQueries({ queryKey: terminalModeKey(sessionId ?? '') }).then(onEnded);
      }),
    [followed, client, sessionId, onEnded],
  );
  const open = useMutation({
    mutationFn: () => api.openCodeSessionTerminal(sessionId ?? '', OPEN_SIZE),
    onSuccess: (answer) => {
      client.setQueryData(terminalModeKey(answer.sessionId), answer);
    },
  });
  const close = useMutation({
    mutationFn: () => api.closeCodeSessionTerminal(sessionId ?? ''),
    onSuccess: (answer) => {
      client.setQueryData(terminalModeKey(answer.sessionId), answer);
      setChoice(null);
      onEnded();
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.terminalMode.endFailed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
        tone: 'danger',
      });
    },
  });
  const view = served ? query.data : undefined;
  const live = (view?.terminal ?? null) !== null;
  const chosen = choice?.sessionId === sessionId ? choice.show : null;
  const showing = served && (chosen ?? live);
  return {
    offered: served && view !== undefined && (view.available || live) && session.status !== 'closed',
    harness: view?.harness ?? 'claude-code',
    live,
    showing,
    terminal: followed !== null && followed.id === id ? followed.terminal : null,
    opening: open.isPending,
    ending: close.isPending,
    openError: open.isError ? toApiErrorBody(open.error) : null,
    toggle: () => {
      if (sessionId === null) return;
      if (showing) {
        setChoice({ sessionId, show: false });
        // What the terminal did so far is in the chat now (its turns are read in as they finish).
        onEnded();
        return;
      }
      setChoice({ sessionId, show: true });
      if (!live) open.mutate();
    },
    end: () => {
      if (live && !close.isPending) close.mutate();
    },
  };
}
