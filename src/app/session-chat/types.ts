/**
 * The one chat's surface (one-chat step 15a): a feature that draws a session's conversation whole (the Code tab's
 * projectless chat: its transcript, composer, versions, steering, Archive, Delete and Clear) offers it in its manifest
 * (`FeatureManifest.sessionChat`); another feature (the Chat tab) shows it in its own page through `SessionChat`
 * (./index.tsx), never importing the first. With no feature offering it (the Code tab removed, or `code.enabled` off)
 * there is none, and the host draws its own (the Chat tab's chat store, as before).
 */
import type { ComponentType, ReactNode, RefObject } from 'react';
import type { Attachment, Message, MessagePart } from '../../api/contract/index.ts';
import type { CopyText } from '../../copy/index.ts';

/**
 * A chat as a canvas beside it reads it (the Chat tab's canvas, src/features/chat/canvas): its loaded messages, oldest
 * first, their changes, and a reply that settled (`completed`: it finished as `complete`). The Chat tab's own
 * conversations make one from their timeline; a chat on sessions from its agent's state.
 */
export interface CanvasSource {
  readonly messages: () => readonly Message[];
  readonly subscribe: (listener: () => void) => () => void;
  readonly onReplySettled: (listener: (completed: boolean) => void) => () => void;
}

/** What a send carries for the canvas: the document in front of the person (`CodeMessageContext.documentId`). */
export interface CanvasSendContext {
  readonly documentId?: string;
}

/**
 * The host's canvas for the chat (the Chat tab's: a reply's documents and apps, opened beside the chat): the surface
 * draws a reply's `document` and `app` parts with `Part` where they came, and lays itself out inside `Beside`,
 * which reads the chat through `source` and provides what the cards need. `Beside` puts in `sendContext` what a
 * send then carries (the document open, else the newest one the chat's replies wrote: "make it shorter" edits it), and
 * hands focus to `composerRef` (the surface's composer) when a canvas that opened on its own closes.
 */
export interface SessionChatCanvas {
  readonly Part: ComponentType<{ readonly part: MessagePart }>;
  readonly Beside: ComponentType<{
    readonly chatId: string;
    readonly source: CanvasSource;
    readonly sendContext?: { current: (() => CanvasSendContext) | null };
    readonly composerRef?: RefObject<HTMLTextAreaElement | null>;
    readonly children: ReactNode;
  }>;
}

/** How the host page places the chat. */
export interface SessionChatHost {
  /** Where a chat opens in the host: the URL follows the chat on show (another one picked, or a new one started). */
  readonly pathOf: (sessionId: string) => string;
  /** The header's back control (the compact layout's way to the list); null: none. */
  readonly back: { readonly to: string; readonly label: CopyText } | null;
  /** Where the page goes when the chat leaves (archived, or moved to the Trash). */
  readonly leftTo: string;
  /** The host's canvas beside the chat (the Chat tab's documents and apps); absent: none. */
  readonly canvas?: SessionChatCanvas;
  /** The host's own header actions for the open chat (the Chat tab's Share), after the surface's; absent: none. */
  readonly actions?: (chat: { readonly id: string; readonly title: string }) => ReactNode;
}

/** A new chat's first message, written before the chat existed (the Chat tab's New chat): sent once it opens. */
export interface SessionChatOpening {
  readonly text: string;
  readonly attachments: readonly Attachment[];
}

/**
 * A message the host's URL names (the Chat tab's `?message=` deep link): once it is in the loaded transcript the
 * surface marks it, brings it into view and focuses it, then calls `onShown` (the host drops its param). A message
 * outside the loaded history is not fetched: the chat opens at its latest, as the Chat tab's links do.
 */
export interface SessionChatLink {
  /** Its id, its reply id, or the turn a Chat-tab message became (the person's words: `<turn>:in`). */
  readonly messageId: string;
  readonly onShown: () => void;
}

export interface SessionChatProps {
  readonly sessionId: string;
  readonly host: SessionChatHost;
  /** Sent as the chat's first message once it has opened; `onOpened` then tells the host (it forgets it). */
  readonly opening?: SessionChatOpening;
  readonly onOpened?: () => void;
  /** The message the host's URL names, or none. */
  readonly link?: SessionChatLink;
  /**
   * Where focus goes as the chat appears (the host's navigation said so: the compact list opened it, or a new chat's
   * first message was sent): its heading once it names the chat, or its composer. Once per chat shown.
   */
  readonly initialFocus?: 'heading' | 'composer';
  /** The host's handle on the chat's composer field (the host's "focus the composer" shortcut). */
  readonly composerRef?: RefObject<HTMLTextAreaElement | null>;
}

/** What a feature offers (see the header). */
export interface FeatureSessionChat {
  /** The surface, lazy (the offering feature's catalog loads with it). */
  readonly load: () => Promise<{ readonly SessionChat: ComponentType<SessionChatProps> }>;
  /** Where a project's session opens (a link or a search can name one; it opens in its project). */
  readonly projectSessionPath: (projectId: string, sessionId: string) => string;
}
