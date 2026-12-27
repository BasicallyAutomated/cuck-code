/**
 * The info line under an assistant reply (2026-11-25):
 * the model that wrote it, who routed and reviewed it, the calls and their cost, and, in the warning tone and first,
 * when it ran on another model than the one picked for the message. Pressing it opens the details
 * (./MessageCallsDetails.tsx). While the reply runs (`live`) it polls, so it fills in as the calls are made.
 *
 * Every surface that draws an assistant reply puts it under the reply: the Code tab's agent column (desk and phone),
 * its projectless chats, and the Chat tab (and so the hosted build, which is the same app).
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ModelTrail, type ModelTrailPhrase } from '@cuckcode/chat-ui';
import { useCopy } from '../../copy/index.ts';
import { useServices } from '../services.ts';
import { MessageCallsDetails } from './MessageCallsDetails.tsx';
import { messageCallsQuery, type MessageCallsSource } from './queries.ts';
import { trailPhrases } from './summary.ts';

export function MessageCallsLine({
  source,
  live,
}: {
  readonly source: MessageCallsSource;
  /** The reply is streaming here: read its calls again until it ends. */
  readonly live: boolean;
}) {
  const t = useCopy();
  const { api } = useServices();
  const calls = useQuery(messageCallsQuery(api, source, live));
  const [open, setOpen] = useState(false);
  // The reply just ended: one last read picks up its final calls (the last step's row, the engine's reported cost).
  const { refetch } = calls;
  const wasLive = useRef(live);
  useEffect(() => {
    if (wasLive.current && !live) void refetch();
    wasLive.current = live;
  }, [live, refetch]);
  const phrases: ModelTrailPhrase[] =
    calls.status === 'pending'
      ? [{ key: 'loading', text: t('messageCalls.line.loading') }]
      : calls.status === 'error'
        ? [{ key: 'error', text: t('messageCalls.line.error') }]
        : trailPhrases(t, calls.data);
  return (
    <>
      <ModelTrail
        phrases={phrases}
        open={open}
        onOpen={() => {
          setOpen(true);
        }}
      />
      {open ? <MessageCallsDetails source={source} live={live} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}
