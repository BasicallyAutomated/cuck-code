/**
 * A Claude Code session's Ultrareview in the composer (2026-11-28): the options menu's row, its start dialog, and
 * the latest review's line above the composer (./UltrareviewPanel.tsx). The latest review is read while the session
 * runs on Claude Code here (`getCodeUltrareview`), again every few seconds while one runs (it takes 5 to 15 minutes and
 * goes on without the page), and a start (`startCodeUltrareview`) shows the running review at once.
 * ../use-session-actions.tsx adds the row to the menu and hands the panels the node.
 */
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ComposerMenuItem } from '@cuckcode/chat-ui';
import { useToast } from '@cuckcode/ui';
import type { CodeUltrareview } from '../../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../../api/index.ts';
import { toApiErrorBody } from '../../../../../app/shell/index.ts';
import { useCopy } from '../../../../../copy/index.ts';
import { UltrareviewDialog, UltrareviewStatus } from './UltrareviewPanel.tsx';

export type UltrareviewApi = Pick<ApiClient, 'getCodeUltrareview' | 'startCodeUltrareview'>;

/** How often a running review is read again. */
export const ULTRAREVIEW_POLL_MS = 5_000;

export const ultrareviewKey = (sessionId: string) => ['code', 'ultrareview', sessionId] as const;

export interface UltrareviewActions {
  /** The options menu's row (none off Claude Code). */
  readonly rows: readonly ComposerMenuItem[];
  /** The dialog and the latest review's line, drawn above the composer (null off Claude Code). */
  readonly node: ReactNode;
}

export function useUltrareviewActions(
  api: UltrareviewApi,
  options: {
    readonly sessionId: string | null;
    /** The session runs on Claude Code here, in a project. */
    readonly reviewable: boolean;
    /** A turn runs (a review waits for it, and so does "Fix these findings"). */
    readonly running: boolean;
    /** The session's Claude account (its label): whose free runs and usage credits pay. */
    readonly account: string;
    /** Sends a message to the agent ("Fix these findings"). */
    readonly send: (content: string) => void;
  },
): UltrareviewActions {
  const { sessionId, reviewable, running, account, send } = options;
  const t = useCopy();
  const toast = useToast();
  const client = useQueryClient();
  const id = sessionId ?? '';
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ultrareviewKey(id),
    queryFn: ({ signal }) => api.getCodeUltrareview(id, { signal }),
    enabled: sessionId !== null && reviewable,
    retry: false,
    refetchInterval: (state) => (state.state.data?.review?.state === 'running' ? ULTRAREVIEW_POLL_MS : false),
  });
  const start = useMutation({
    mutationFn: (target: string | null) => api.startCodeUltrareview(id, target === null ? {} : { target }),
    onSuccess: (review: CodeUltrareview) => {
      client.setQueryData(ultrareviewKey(review.sessionId), { sessionId: review.sessionId, review });
      setOpen(false);
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.ultrareview.startFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  if (!reviewable || sessionId === null) return { rows: [], node: null };
  const review = query.data?.review ?? null;
  const rows: ComposerMenuItem[] = [
    {
      kind: 'action',
      id: 'ultrareview',
      icon: 'review',
      label: t('code.agent.ultrareview.action'),
      ...(running
        ? { disabledReason: t('code.agent.ultrareview.busyTurn') }
        : review?.state === 'running'
          ? { disabledReason: t('code.agent.ultrareview.busyReview') }
          : {}),
      onSelect: () => {
        setOpen(true);
      },
    },
  ];
  const node = (
    <>
      {open ? (
        <UltrareviewDialog
          account={account}
          pending={start.isPending}
          onClose={() => {
            setOpen(false);
          }}
          onStart={(target) => {
            start.mutate(target);
          }}
        />
      ) : null}
      {review === null ? null : <UltrareviewStatus review={review} busy={running} onFix={send} />}
    </>
  );
  return { rows, node };
}
