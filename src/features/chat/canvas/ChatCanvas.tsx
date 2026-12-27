/**
 * The chat canvas's host: a document (capability `chat.canvas`) or an app (capability `apps.inChat`) beside the open
 * conversation, one at a time. ConversationView has two hook points: `useChatCanvas` (its state, the document in
 * context for a send) and `<ChatCanvas>` around the conversation (thread and composer).
 *
 *  - Open state lives in the URL (`?canvas=<documentId>`, CANVAS_PARAM; `?canvasApp=<appId>`, CANVAS_APP_PARAM), so a
 *    reload or a shared link reopens it. Opening from the app pushes a history entry (marked in its state), so Close
 *    pops it and Back closes it; one that arrived with the URL closes by replacing the URL without the parameter.
 *    Another conversation's URL has no parameter: the canvas belongs to one conversation.
 *  - Layouts: expanded puts the canvas in the secondary pane of a SplitPane beside the conversation (its size kept on
 *    the device, STORAGE_KEYS.chatCanvas); medium and compact open it in a Sheet over the conversation. The
 *    conversation is the SplitPane's primary in every layout and state, which with no secondary takes no part in
 *    layout (`withoutSecondary="unwrap"`), so it lays out as without the canvas, and neither opening the canvas nor a
 *    layout change remounts the timeline. Only assistant conversations have a canvas (messenger ones have their own panels).
 *  - When a reply in this conversation completes with a `document` or `app` part, the canvas opens on it (an edit of
 *    the open document shows its new version) and the opening is announced; focus stays where the user is on
 *    expanded (the Sheet, being modal, takes it).
 *  - Focus: Open on a card moves focus to the panel's title; Close returns it to that card's Open, else to the
 *    composer.
 *  - The panels (./CanvasPanel.tsx, ./AppPanel.tsx) are their own lazy chunks, loaded the first time one opens.
 */
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { cx } from '../../../app/markdown/props.ts';
import { useShellLayout } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Sheet, Spinner, SplitPane } from '@cuckcode/ui';
import { readConversationSize, writeConversationSize } from './canvas-state.ts';
import { CanvasCardsContext } from './context.ts';
import type { ChatCanvasControl } from './use-chat-canvas.ts';
import styles from './canvas.module.css';

const CanvasPanel = lazy(() => import('./CanvasPanel.tsx').then((module) => ({ default: module.CanvasPanel })));
/** The app panel exists only in builds that show apps in the chat (`apps.inChat`). */
const AppPanel = CAPABILITIES.apps.inChat
  ? lazy(() => import('./AppPanel.tsx').then((module) => ({ default: module.AppPanel })))
  : null;

export interface ChatCanvasProps {
  readonly canvas: ChatCanvasControl;
  /** The conversation (thread and composer): it keeps its place in the tree whatever the canvas does. */
  readonly children: ReactNode;
}

export function ChatCanvas({ canvas, children }: ChatCanvasProps) {
  const t = useCopy();
  const { layout } = useShellLayout();
  const [defaultSize] = useState(() => readConversationSize());
  const { documentId, appId, source, focusTitle, close } = canvas;
  const beside = layout === 'expanded';
  const isOpen = documentId !== null || appId !== null;
  const splitOpen = beside && isOpen;
  const loading = <Spinner label={t('chat.canvas.loading')} />;

  const panel = (presentation: 'pane' | 'sheet'): ReactNode =>
    documentId !== null ? (
      <CanvasPanel
        key={documentId}
        source={source}
        documentId={documentId}
        presentation={presentation}
        focusTitle={presentation === 'sheet' || focusTitle}
        onClose={close}
      />
    ) : appId !== null && AppPanel !== null ? (
      <AppPanel
        key={appId}
        appId={appId}
        presentation={presentation}
        focusTitle={presentation === 'sheet' || focusTitle}
        onClose={close}
      />
    ) : null;

  return (
    <CanvasCardsContext value={canvas.cards}>
      <div className={cx(styles['host'], splitOpen && styles['host-open'])}>
        <SplitPane
          label={t('chat.canvas.resize')}
          defaultSize={defaultSize}
          onSizeChange={writeConversationSize}
          min="30%"
          max="75%"
          withoutSecondary="unwrap"
          primary={<div className={cx(styles['slot'], splitOpen && styles['slot-open'])}>{children}</div>}
          secondary={splitOpen ? <Suspense fallback={loading}>{panel('pane')}</Suspense> : null}
        />
      </div>
      {beside ? null : (
        <Sheet
          open={isOpen}
          onOpenChange={(next) => {
            if (!next) close();
          }}
          title={appId !== null ? t('chat.apps.panel') : t('chat.canvas.label')}
        >
          {isOpen ? <Suspense fallback={loading}>{panel('sheet')}</Suspense> : null}
        </Sheet>
      )}
    </CanvasCardsContext>
  );
}
