/** The Chat tab's canvas on a chat on sessions, its two views (./session-canvas.ts says what they do). */
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { MessagePart } from '../../../api/contract/index.ts';
import type { CanvasSendContext, CanvasSource } from '../../../app/session-chat/types.ts';
import { ChatCanvas } from './ChatCanvas.tsx';
import { ReplyApps } from './ReplyApps.tsx';
import { ReplyDocuments } from './ReplyDocuments.tsx';
import { useChatCanvas } from './use-chat-canvas.ts';

export function SessionCanvasPart({ part }: { readonly part: MessagePart }) {
  if (part.type === 'document' && CAPABILITIES.chat.canvas) return <ReplyDocuments documents={[part]} />;
  if (part.type === 'app' && CAPABILITIES.apps.inChat) return <ReplyApps apps={[part]} />;
  return null;
}

export function SessionCanvasBeside({
  chatId,
  source,
  sendContext: sendContextRef,
  composerRef: surfaceComposer,
  children,
}: {
  readonly chatId: string;
  readonly source: CanvasSource;
  /** Where the surface reads what its sends carry (the document in context: "make it shorter" edits it). */
  readonly sendContext?: { current: (() => CanvasSendContext) | null };
  /** The surface's composer: Close hands focus back to the card that opened the canvas, else to it. */
  readonly composerRef?: RefObject<HTMLTextAreaElement | null>;
  readonly children: ReactNode;
}) {
  const noComposer = useRef<HTMLTextAreaElement>(null);
  const composerRef = surfaceComposer ?? noComposer;
  const canvas = useChatCanvas({ conversationId: chatId, source, composerRef, active: true });
  const read = canvas.sendContext;
  useEffect(() => {
    if (sendContextRef === undefined) return undefined;
    sendContextRef.current = read;
    return () => {
      if (sendContextRef.current === read) sendContextRef.current = null;
    };
  }, [sendContextRef, read]);
  return <ChatCanvas canvas={canvas}>{children}</ChatCanvas>;
}
