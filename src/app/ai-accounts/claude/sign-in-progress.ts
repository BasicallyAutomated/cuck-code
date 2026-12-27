/**
 * The sign-in proxy's progress (2026-11-24): what Claude Code's sign-in terminal shows, read on the server
 * (`GET /v1/ai-claude-sign-ins/:accountId/terminals/:terminalId`). The card asks again whenever the terminal prints
 * something (./SignInTerminal.tsx); this poll is the net under that, for a stream that never arrives (a realtime
 * connection that does not open): every second while Claude Code is starting or checking the code, backing off to
 * 8 s while it waits for the person (who is in Anthropic's page), every 8 s while the screen is unreadable, and not at
 * all once the sign-in has finished.
 */
import { queryOptions } from '@tanstack/react-query';
import type { ClaudeSignInProgress, Id } from '../../../api/contract/index.ts';
import type { SignInApi } from './sign-in-api.ts';

export const signInProgressKey = (accountId: Id, terminalId: Id) =>
  ['ai-claude-sign-in-progress', accountId, terminalId] as const;

export const FINISHED_STAGES: ReadonlySet<ClaudeSignInProgress['stage']> = new Set([
  'signed-in',
  'signed-out',
  'failed',
]);

export const PROGRESS_POLL_MS = { fast: 1_000, slowest: 8_000 } as const;

/** The next poll's delay: `polls` is how many answers have come so far. */
export function nextPoll(progress: ClaudeSignInProgress | undefined, polls: number): number | false {
  if (progress === undefined) return PROGRESS_POLL_MS.fast;
  if (FINISHED_STAGES.has(progress.stage)) return false;
  // Nothing readable for a minute: the person is answering in the terminal, whose output asks again by itself.
  if (progress.stage === 'unreadable') return PROGRESS_POLL_MS.slowest;
  if (progress.stage !== 'waiting-for-code') return PROGRESS_POLL_MS.fast;
  return Math.min(PROGRESS_POLL_MS.slowest, PROGRESS_POLL_MS.fast * 2 ** Math.max(0, polls - 1));
}

export const signInProgressQuery = (signIn: SignInApi, accountId: Id, terminalId: Id) =>
  queryOptions({
    queryKey: signInProgressKey(accountId, terminalId),
    queryFn: ({ signal }) => signIn.progress(accountId, terminalId, { signal }),
    refetchInterval: (query) => nextPoll(query.state.data, query.state.dataUpdateCount),
    refetchIntervalInBackground: false,
    retry: 1,
  });
