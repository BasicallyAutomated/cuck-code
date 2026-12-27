/**
 * `?shared=<id>` (capability `reach.shareTarget`; the share page's "New chat" and conversation destinations): the
 * shared text and link go into the composer's draft — of the new chat, or of the open conversation — for the user to
 * read and send; nothing is sent on its own. The share is then forgotten and the param leaves the URL (replace, so
 * Back never repeats it). A share that is gone (used, expired) changes nothing.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { forgetShared, readShared, SHARED_PARAM, sharedText } from '../../app/share/shared.ts';
import type { ChatRuntime } from './state/runtime.ts';
import { mergeDraft, NEW_CHAT_DRAFT } from './state/ui-store.ts';
import { useUpdateSearchParams } from '../../app/url-search.ts';

export function useSharedDraft(runtime: ChatRuntime, conversationId: string | null): void {
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  // The arrival's location state (on a phone: open the new-chat composer) survives dropping the param.
  const arrival: unknown = useLocation().state;
  const shareId = params.get(SHARED_PARAM);
  const taken = useRef<string | null>(null);

  useEffect(() => {
    if (shareId === null || taken.current === shareId) return;
    taken.current = shareId;
    const key = conversationId ?? NEW_CHAT_DRAFT;
    void readShared(shareId).then(async (item) => {
      if (item !== null) {
        const { drafts, setDraft } = runtime.ui.store.getState();
        setDraft(key, mergeDraft(drafts[key] ?? '', sharedText(item)));
        await forgetShared(shareId);
      }
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete(SHARED_PARAM);
          return next;
        },
        { replace: true, state: arrival },
      );
    });
  }, [shareId, conversationId, runtime, setParams, arrival]);
}

/** Builds without the share target: nothing to read. */
export function useInertSharedDraft(): void {
  // Intentionally empty: the switch is off.
}
