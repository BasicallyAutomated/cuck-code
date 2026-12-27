/**
 * `/loop` in the composer (A5.5): the text goes to the app, which parses it and clamps the count to its own maximum
 * (server/features/schedules/loops.ts); each run is one of the session's turns. While it runs the composer shows its
 * progress, polls it every two seconds and reloads the transcript after each run, so the turns appear as they end.
 */
import { useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../../../../api/index.ts';
import type { CodeLoop } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

export const LOOP_POLL_MS = 2_000;
/** The command word the app parses (server/features/schedules/loop.ts › `parseLoop`): a machine string. */
const LOOP_COMMAND = '/loop' as const;

export interface LoopNotice {
  readonly tone: 'info' | 'warning';
  readonly text: string;
}

export function useLoopCommand(
  api: Pick<ApiClient, 'startCodeSessionLoop' | 'getCodeSessionLoop'>,
  sessionId: string | null,
  reload: () => void,
): { readonly notice: LoopNotice | null; run(text: string): boolean } {
  const t = useCopy();
  const [loop, setLoop] = useState<CodeLoop | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const seen = useRef(0);
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);
  const running = loop?.state === 'running';
  const loopSession = loop?.sessionId ?? null;

  useEffect(() => {
    if (!running || loopSession === null) return undefined;
    const timer = setInterval(() => {
      void api.getCodeSessionLoop(loopSession).then(
        (answer) => {
          const next = answer.loop;
          if (next === null) return;
          if (next.iterations !== seen.current || next.state === 'done') {
            seen.current = next.iterations;
            reloadRef.current();
          }
          setLoop(next);
        },
        () => undefined,
      );
    }, LOOP_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [api, running, loopSession]);

  const notice: LoopNotice | null =
    refused !== null
      ? { tone: 'warning', text: t('code.unattended.loop.refused', { reason: refused }) }
      : loop === null
        ? null
        : loop.state === 'running'
          ? {
              tone: 'info',
              text:
                loop.iterations === 0
                  ? t('code.unattended.loop.started', { max: loop.maxIterations })
                  : t('code.unattended.loop.progress', { count: loop.iterations + 1, max: loop.maxIterations }),
            }
          : loop.stoppedBy === 'failed'
            ? { tone: 'warning', text: t('code.unattended.loop.failed', { detail: loop.detail ?? '' }) }
            : {
                tone: 'info',
                text: t(`code.unattended.loop.${loop.stoppedBy ?? 'cancelled'}`, { count: loop.iterations }),
              };

  return {
    notice,
    run(text) {
      if (sessionId === null) return false;
      setRefused(null);
      seen.current = 0;
      void api.startCodeSessionLoop(sessionId, { text: `${LOOP_COMMAND} ${text}` }).then(
        (answer) => {
          setLoop(answer.loop);
        },
        (error: unknown) => {
          setRefused(toApiErrorBody(error).message);
        },
      );
      return true;
    },
  };
}
