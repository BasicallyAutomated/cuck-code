/**
 * The chat canvas's state for one conversation (./ChatCanvas.tsx describes the behaviour): what is open beside it —
 * a document (`?canvas=`, capability `chat.canvas`) or an app (`?canvasApp=`, capability `apps.inChat`), one at a
 * time — from the URL, opening and closing (history entries, focus return), opening on a reply's document or app, the
 * cards' stable context value, and the document in context for a send.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Id, Message } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useAnnounce } from '@cuckcode/ui';
import type { CanvasSource } from '../../../app/session-chat/types.ts';
import {
  appPartsOf,
  documentInContext,
  documentPartsOf,
  readCanvasAppParam,
  readCanvasParam,
  withCanvasAppParam,
  withCanvasParam,
} from './canvas-state.ts';
import { appsPathOf, documentsPathOf, type CanvasCards } from './context.ts';

/** Documents open beside the conversation (`chat.canvas`). */
const DOCUMENTS: boolean = CAPABILITIES.chat.canvas;
/** Apps open beside the conversation (`apps.inChat`). */
const APPS: boolean = CAPABILITIES.apps.inChat;

/** How long a settled reply is looked for in the timeline (its rows may be inserted after the stream ends). */
const SETTLED_REPLY_WAIT_MS = 10_000;

/** What can be open beside the conversation. */
interface Target {
  readonly kind: 'document' | 'app';
  readonly id: Id;
}

const partKey = (kind: Target['kind'], part: { readonly version: number }, id: Id): string =>
  `${kind}:${id}:${String(part.version)}`;

/** The keys of the documents and apps a message's parts name (what a reply already showed). */
function partKeysOf(message: Message): string[] {
  return [
    ...(DOCUMENTS ? documentPartsOf(message.parts).map((part) => partKey('document', part, part.documentId)) : []),
    ...(APPS ? appPartsOf(message.parts).map((part) => partKey('app', part, part.appId)) : []),
  ];
}

/** Location state marking a canvas the app opened (Close then goes Back). */
const OPENED_IN_APP = 'canvasOpenedInApp';

const stateRecord = (state: unknown): Readonly<Record<string, unknown>> =>
  typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {};

/** The search with `target` open (or nothing open for null). */
function searchWith(search: string, target: Target | null): string {
  if (target === null) return withCanvasAppParam(withCanvasParam(search, null), null);
  return target.kind === 'document' ? withCanvasParam(search, target.id) : withCanvasAppParam(search, target.id);
}

export interface ChatCanvasOptions {
  readonly conversationId: Id;
  /** The chat as the canvas reads it (a chat on sessions makes its own: ./session-canvas.ts). */
  readonly source: CanvasSource;
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  /**
   * The conversation may have a canvas: an assistant conversation. A messenger one (direct, group, channel) has its
   * own side panels instead: there `?canvas=` and `?canvasApp=` are ignored and nothing opens (one side panel at a
   * time).
   */
  readonly active: boolean;
}

export interface ChatCanvasControl {
  readonly conversationId: Id;
  /** The conversation as the canvas reads it. */
  readonly source: CanvasSource;
  /** The document open in the canvas, or null. */
  readonly documentId: Id | null;
  /** The app open beside the conversation, or null (never both). */
  readonly appId: Id | null;
  /** Move focus to the title once the document or app shows (an open the user asked for). */
  readonly focusTitle: boolean;
  readonly cards: CanvasCards;
  readonly close: () => void;
  /** What a send carries for the canvas: the document in context, if any. */
  readonly sendContext: () => { readonly documentId?: Id };
}

export function useChatCanvas({ conversationId, source, composerRef, active }: ChatCanvasOptions): ChatCanvasControl {
  const t = useCopy();
  const announce = useAnnounce();
  const location = useLocation();
  const navigate = useNavigate();
  const documentId = active && DOCUMENTS ? readCanvasParam(location.search) : null;
  const appId = active && APPS && documentId === null ? readCanvasAppParam(location.search) : null;
  const target: Target | null =
    documentId !== null ? { kind: 'document', id: documentId } : appId !== null ? { kind: 'app', id: appId } : null;
  const openedInApp = stateRecord(location.state)[OPENED_IN_APP] === true;
  const [focusTitle, setFocusTitle] = useState(false);
  /** Where focus goes back to when the canvas closes (the card's Open), if anywhere. */
  const returnTo = useRef<HTMLElement | null>(null);

  // Read by stable callbacks (the cards' context never changes, so no row re-renders).
  const latest = useRef({ location, target, documentId, openedInApp });
  useLayoutEffect(() => {
    latest.current = { location, target, documentId, openedInApp };
  });

  const open = useCallback(
    (next: Target, from: HTMLElement | null, focus: boolean): void => {
      const { location: here, target: current, openedInApp: inApp } = latest.current;
      returnTo.current = from;
      setFocusTitle(focus);
      if (current?.kind === next.kind && current.id === next.id) return;
      void navigate(
        { pathname: here.pathname, search: searchWith(here.search, next), hash: here.hash },
        // Switching what is open keeps the entry the first open pushed.
        current === null
          ? { state: { ...stateRecord(here.state), [OPENED_IN_APP]: true } }
          : { replace: true, state: { ...stateRecord(here.state), [OPENED_IN_APP]: inApp } },
      );
    },
    [navigate],
  );

  const close = useCallback((): void => {
    const { location: here, target: current, openedInApp: inApp } = latest.current;
    if (current === null) return;
    if (inApp) {
      void navigate(-1);
      return;
    }
    void navigate(
      { pathname: here.pathname, search: searchWith(here.search, null), hash: here.hash },
      { replace: true, state: here.state as unknown },
    );
  }, [navigate]);

  // Closed: focus goes back to the card that opened it, else to the composer (unless the user is elsewhere).
  const isOpen = target !== null;
  const wasOpen = useRef(isOpen);
  useEffect(() => {
    if (wasOpen.current && !isOpen) {
      setFocusTitle(false);
      const back = returnTo.current;
      returnTo.current = null;
      const focused = document.activeElement;
      const lost = focused === null || focused === document.body || !focused.isConnected;
      if (back?.isConnected === true) back.focus();
      else if (lost) composerRef.current?.focus();
    }
    wasOpen.current = isOpen;
  }, [isOpen, composerRef]);

  // A reply that wrote or edited a document, or made or changed an app, opens it beside the conversation. The reply
  // may reach the timeline after its stream settles (its rows wait for the user's message to be parsed), so a settled
  // reply is looked for in the newest row until it shows up (or a while has passed). What is already on screen never
  // reopens. A reply with both opens its app (the newer kind of answer).
  useEffect(() => {
    if (!active) return undefined;
    const seen = new Set(source.messages().flatMap(partKeysOf));
    let waitingSince: number | null = null;
    const check = (): void => {
      if (waitingSince === null) return;
      if (Date.now() - waitingSince > SETTLED_REPLY_WAIT_MS) {
        waitingSince = null;
        return;
      }
      const message = source.messages().at(-1);
      if (message?.role !== 'assistant' || message.status !== 'complete') return;
      const app = APPS ? appPartsOf(message.parts).at(-1) : undefined;
      const documentPart = DOCUMENTS ? documentPartsOf(message.parts).at(-1) : undefined;
      const next =
        app !== undefined
          ? { target: { kind: 'app', id: app.appId } as const, key: partKey('app', app, app.appId), title: app.title }
          : documentPart !== undefined
            ? {
                target: { kind: 'document', id: documentPart.documentId } as const,
                key: partKey('document', documentPart, documentPart.documentId),
                title: documentPart.title,
              }
            : null;
      if (next === null || seen.has(next.key)) return;
      waitingSince = null;
      for (const key of partKeysOf(message)) seen.add(key);
      const current = latest.current.target;
      const already = current?.kind === next.target.kind && current.id === next.target.id;
      // Opened on its own: Close hands focus to the composer, where the next request is written.
      open(next.target, composerRef.current, false);
      if (already) return;
      if (next.target.kind === 'app') {
        announce(
          t('chat.apps.announce.opened', { title: next.title.trim() === '' ? t('chat.apps.untitled') : next.title }),
        );
      } else {
        announce(
          t('chat.canvas.announce.opened', {
            title: next.title.trim() === '' ? t('chat.canvas.untitled') : next.title,
          }),
        );
      }
    };
    const offIndex = source.subscribe(check);
    const offSettled = source.onReplySettled((completed) => {
      if (!completed) return;
      waitingSince = Date.now();
      check();
    });
    return () => {
      offIndex();
      offSettled();
    };
  }, [active, source, open, announce, t, composerRef]);

  const cards = useMemo<CanvasCards>(
    () => ({
      open: (next, from) => {
        open({ kind: 'document', id: next }, from, true);
      },
      documentsPath: documentsPathOf,
      openApp: (next, from) => {
        open({ kind: 'app', id: next }, from, true);
      },
      appsPath: appsPathOf,
    }),
    [open],
  );

  const sendContext = useCallback((): { readonly documentId?: Id } => {
    if (!active || !DOCUMENTS) return {};
    const inContext = documentInContext(latest.current.documentId, source.messages());
    return inContext === null ? {} : { documentId: inContext };
  }, [active, source]);

  return { conversationId, source, documentId, appId, focusTitle, cards, close, sendContext };
}
