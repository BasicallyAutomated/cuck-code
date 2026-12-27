/**
 * What a screen reader hears of a chat on sessions (the Chat tab's announcements, kept on the one chat), through the
 * app's one live region (useAnnounce, packages/ui's Announcer): a reply that ended, once, as it ended ("Response
 * complete", "Response stopped", or assertively "The response failed" with its reason, also for a send refused before
 * its reply began), and an earlier page of the history once it is in ("Loaded 2 earlier messages"; pages load only when
 * the person asks: "Load earlier", or scrolling to the top). Never per streamed word: only a turn ending or a page
 * arriving says anything. A turn has ended when the chat no longer runs and either a run was heard, or its newest
 * message (or its turn error) is new since the last change heard: a quick reply can start and end between two of the
 * controller's notices, which come at most every NOTIFY_RUNNING_MS while it runs (as ./one-chat-canvas.tsx reads it).
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useAnnounce } from '@cuckcode/ui';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { messageKey, type AgentController, type AgentState } from '../../state/agent.ts';

type Copy = ReturnType<typeof useCopy>;

/** Whether a turn ended between `was` and `now` (never on the chat's first load, nor while it runs). */
function turnEnded(was: AgentState, now: AgentState): boolean {
  if (was.status !== 'ready' || now.status !== 'ready' || now.running) return false;
  if (was.running) return true;
  const last = now.messages.at(-1);
  const isNew = last !== undefined && !was.messages.some((message) => messageKey(message) === messageKey(last));
  return isNew || (now.turnError !== null && now.turnError !== was.turnError);
}

/** What the end of the turn `now` says (null: nothing to say), and the key that makes it said once. */
function replyEnd(
  now: AgentState,
  t: Copy,
): { readonly key: string; readonly text: CopyText; readonly urgent: boolean } | null {
  const last = now.messages.at(-1);
  const reply = last?.role === 'assistant' ? last : undefined;
  const key = `${last === undefined ? '' : messageKey(last)}:${reply?.status ?? 'none'}`;
  if (reply?.status === 'complete') return { key, text: t('chat.announce.complete'), urgent: false };
  if (reply?.status === 'stopped') return { key, text: t('chat.announce.stopped'), urgent: false };
  const code = reply?.status === 'error' ? (reply.error?.code ?? now.turnError?.code) : now.turnError?.code;
  if (code === undefined) return null;
  return { key, text: t('chat.announce.failed', { reason: t(`errors.code.${code}`) }), urgent: true };
}

export function useReplyAnnouncements(agent: AgentController): void {
  const t = useCopy();
  const announce = useAnnounce();
  // Read by the one subscription (a new subscription would lose the turn it was watching).
  const latest = useRef({ t, announce });
  useLayoutEffect(() => {
    latest.current = { t, announce };
  });
  useEffect(() => {
    let before = agent.state();
    let told: string | null = null;
    return agent.subscribe(() => {
      const { t, announce } = latest.current;
      const now = agent.state();
      const was = before;
      before = now;
      if (turnEnded(was, now)) {
        const end = replyEnd(now, t);
        if (end !== null && end.key !== told) {
          told = end.key;
          announce(end.text, end.urgent ? 'assertive' : 'polite');
        }
      }
      if (was.loadingOlder && !now.loadingOlder && now.olderError === null) {
        const added = now.messages.length - was.messages.length;
        if (added > 0) {
          const count = formatCount(added);
          announce(
            pluralForm(added) === 'one'
              ? t('chat.timeline.loadedOlder.one', { count })
              : t('chat.timeline.loadedOlder.other', { count }),
          );
        }
      }
    });
  }, [agent]);
}
