/**
 * The chat canvas's replies in the mock (src/mocks/chat.mock.ts › CANVAS_REPLY): which sends get one, and the
 * document work each does. A send asking for a draft writes a new document; one asking to make the document in
 * context shorter (`SendMessageRequest.documentId`, when that document exists) edits it, a new version. The
 * document is written when the reply's `document` part plays (so a reply that fails before it writes nothing), and
 * the script's template part is bound to the real document then and in the terminal message.
 */
import type { MarkdownDocument, MessagePart, SendMessageRequest } from '../../contract/index.ts';
import { CANVAS_REPLY, canvasDraftStream, canvasEditStream } from '../../../mocks/chat.mock.ts';
import type { MockStreamVariants } from '../../../mocks/types.ts';
import type { MockContext } from './context.ts';

export interface CanvasReply {
  readonly script: MockStreamVariants;
  /** It edits the document in context (a new version) rather than writing a new one. */
  readonly edits: boolean;
  /** A script part bound to the real document (written the first time); other parts pass through. */
  bind(part: MessagePart): MessagePart;
}

/** The canvas reply a send gets, or null for an ordinary one. */
export function planCanvasReply(
  mock: MockContext,
  request: Pick<SendMessageRequest, 'content' | 'documentId'>,
): CanvasReply | null {
  const inContext = request.documentId === undefined ? undefined : mock.documents.get(request.documentId);
  const target = inContext !== undefined && CANVAS_REPLY.shortenAsk.test(request.content) ? inContext : null;
  if (target === null && !CANVAS_REPLY.draftAsk.test(request.content)) return null;

  let written: MessagePart | null = null;
  const write = (template: Extract<MessagePart, { readonly type: 'document' }>): MessagePart => {
    const now = mock.iso();
    // An edit starts from the newest copy: the user may have saved since the request named the document.
    const latest = target === null ? undefined : (mock.documents.get(target.id) ?? target);
    const document: MarkdownDocument =
      latest === undefined
        ? {
            id: mock.newId(),
            title: CANVAS_REPLY.title,
            body: CANVAS_REPLY.body,
            createdAt: now,
            updatedAt: now,
            version: 1,
          }
        : { ...latest, body: CANVAS_REPLY.shorterBody, updatedAt: now, version: latest.version + 1 };
    mock.documents.put(document, { author: 'assistant', action: template.action, summary: template.summary });
    return { ...template, documentId: document.id, title: document.title, version: document.version };
  };

  return {
    script: target === null ? canvasDraftStream : canvasEditStream,
    edits: target !== null,
    bind(part) {
      if (part.type !== 'document' || part.documentId !== CANVAS_REPLY.templateDocumentId) return part;
      written ??= write(part);
      return written;
    },
  };
}
