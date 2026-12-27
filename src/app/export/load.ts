/**
 * Loading what an export is made of, through the app's API client (no export endpoint): a conversation and its
 * whole history (the newest page, then every older page by `prevCursor`), or a document. An id the chat store does
 * not know may be a chat on sessions (the one chat, 17d): its session is read the same way, as an assistant
 * conversation (its title, its messages on show, oldest first). Query keys and options
 * for the ExportDialog and the print view, which share the cache: opening the print view after the dialog loads
 * nothing again.
 *
 * A document's footnote citations become a numbered "Sources" section here (`documents.citations`), so every
 * format (markdown, HTML, the print view) lists them the same way.
 */
import { queryOptions } from '@tanstack/react-query';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { ApiClient } from '../../api/client.ts';
import { MAX_PAGE_LIMIT, type Conversation, type MarkdownDocument, type Message } from '../../api/contract/index.ts';
import { toApiErrorBody } from '../shell/async-state.ts';
import { t } from '../../copy/index.ts';
import { citationsForExport } from '@cuckcode/ui';
import { activeBranch, type ConversationExport } from './conversation.ts';

/** Stops a history that never ends (a server bug) after this many pages (20,000 messages at the page limit). */
export const MAX_HISTORY_PAGES = 200;

/** What reading an export of a conversation needs of the API (and of a chat on sessions, when it can read one). */
type ConversationExportApi = Pick<ApiClient, 'getConversation' | 'listMessages'> &
  Partial<Pick<ApiClient, 'getCodeSession' | 'listCodeSessionMessages'>>;
type SessionExportApi = Pick<ApiClient, 'getCodeSession' | 'listCodeSessionMessages'>;

/** A chat on sessions as an export reads it: the session as an assistant conversation, and its messages on show. */
async function loadSessionExport(
  api: SessionExportApi,
  sessionId: string,
  options: { readonly signal?: AbortSignal },
): Promise<ConversationExport> {
  const session = await api.getCodeSession(sessionId, options);
  const messages: Message[] = [];
  let page = await api.listCodeSessionMessages(sessionId, { limit: MAX_PAGE_LIMIT }, options);
  messages.unshift(...page.data);
  for (let count = 1; page.prevCursor !== null && count < MAX_HISTORY_PAGES; count++) {
    page = await api.listCodeSessionMessages(sessionId, { limit: MAX_PAGE_LIMIT, before: page.prevCursor }, options);
    messages.unshift(...page.data);
  }
  const conversation: Conversation = {
    id: session.id,
    kind: 'assistant',
    title: session.title,
    preview: '',
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: messages.length,
    participants: [],
    unreadCount: 0,
    pinned: false,
    lastReadMessageId: null,
  };
  return { conversation, messages };
}

export async function loadConversationExport(
  api: ConversationExportApi,
  conversationId: string,
  signal?: AbortSignal,
): Promise<ConversationExport> {
  const options = signal === undefined ? {} : { signal };
  // Not a conversation of the chat store: a chat on sessions, read from its session.
  const { getCodeSession, listCodeSessionMessages } = api;
  const sessions =
    getCodeSession === undefined || listCodeSessionMessages === undefined
      ? null
      : { getCodeSession, listCodeSessionMessages };
  const found = await api.getConversation(conversationId, options).catch((error: unknown) => {
    if (sessions !== null && toApiErrorBody(error).code === 'not_found') return null;
    throw error;
  });
  if (found === null) {
    // Only a not-found with the session methods at hand comes here.
    if (sessions === null) throw new Error('export: the conversation was not found');
    return loadSessionExport(sessions, conversationId, options);
  }
  const [conversation, history] = await Promise.all([
    Promise.resolve(found),
    (async () => {
      const messages: Message[] = [];
      let page = await api.listMessages(conversationId, { limit: MAX_PAGE_LIMIT }, options);
      messages.push(...page.data);
      for (let count = 1; page.prevCursor !== null && count < MAX_HISTORY_PAGES; count++) {
        page = await api.listMessages(conversationId, { limit: MAX_PAGE_LIMIT, before: page.prevCursor }, options);
        messages.push(...page.data);
      }
      return messages;
    })(),
  ]);
  return { conversation, messages: activeBranch(history) };
}

export const exportKeys = {
  conversation: (conversationId: string) => ['export', 'conversation', conversationId] as const,
  document: (documentId: string) => ['export', 'document', documentId] as const,
};

/**
 * Stale at once: every dialog that opens loads again, so an export holds what the server has now (the print view
 * opened from the dialog shows the dialog's load while it refreshes).
 */
const EXPORT_STALE_MS = 0;

export function conversationExportQuery(api: ApiClient, conversationId: string) {
  return queryOptions({
    queryKey: exportKeys.conversation(conversationId),
    queryFn: ({ signal }) => loadConversationExport(api, conversationId, signal),
    staleTime: EXPORT_STALE_MS,
    retry: false,
  });
}

/** The document as it is exported: its citations as a numbered Sources section (with `documents.citations`). */
export function exportedDocument(document: MarkdownDocument): MarkdownDocument {
  if (!CAPABILITIES.documents.citations) return document;
  const body = citationsForExport(document.body, t('ui.richText.citation.sources'));
  return body === document.body ? document : { ...document, body };
}

export function documentExportQuery(api: ApiClient, documentId: string) {
  return queryOptions({
    queryKey: exportKeys.document(documentId),
    queryFn: async ({ signal }) => exportedDocument(await api.getDocument(documentId, { signal })),
    staleTime: EXPORT_STALE_MS,
    retry: false,
  });
}
