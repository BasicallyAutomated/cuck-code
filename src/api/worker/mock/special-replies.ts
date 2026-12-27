/**
 * The chat's special replies to a send: asking for a draft (or to shorten the document in context) gets the canvas's
 * reply (./canvas.ts); else asking for an app (a habit tracker, a quote calculator…) gets an app reply (the create_app
 * tool, ./app-replies.ts); asking for a picture gets an image reply (./images-reply.ts); and a send in a conversation
 * that searches knowledge bases gets an answer citing their documents (./agent-replies.ts).
 *
 * They use the state the documents, apps, images and agents fragments lend (SPECIAL_REPLY_APIS), so MockBackend loads
 * this module and those fragments on the first send, not at start-up (mock-backend.ts › startStream).
 */
import {
  agentsApi,
  appsApi,
  documentsApi,
  imagesApi,
  type MessagePart,
  type SendMessageRequest,
} from '../../contract/index.ts';
import type { MockStreamVariants } from '../../../mocks/types.ts';
import { planKnowledgeReply } from './agent-replies.ts';
import { planAppReply } from './app-replies.ts';
import { planCanvasReply } from './canvas.ts';
import type { MockContext } from './context.ts';
import { planImageReply } from './images-reply.ts';

/** The fragments whose lent state the special replies read (`mock.documents`, `mock.apps`, …). */
export const SPECIAL_REPLY_APIS = [documentsApi, appsApi, imagesApi, agentsApi] as const;

export interface SpecialReply {
  readonly script: MockStreamVariants;
  /** Binds a script part to this request (the canvas's document, the app, the picture, a citation). */
  bind(part: MessagePart): MessagePart;
}

/** The special reply a send gets, or null for the model's ordinary reply. */
export function planSpecialReply(
  mock: MockContext,
  conversationId: string,
  request: SendMessageRequest,
): SpecialReply | null {
  return (
    planCanvasReply(mock, request) ??
    planAppReply(mock, request) ??
    planImageReply(mock, conversationId, request) ??
    planKnowledgeReply(mock, conversationId, request)
  );
}
