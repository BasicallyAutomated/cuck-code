/**
 * The messenger API over HTTP (contract: src/api/contract/messaging.ts): schemas and routes. `fetchAudio` answers
 * bytes, accepted only as one of AUDIO_TYPES (asked for in `Accept`, checked on the answer), so the blob: URL the UI
 * plays it from is typed as exactly that.
 */
import * as z from 'zod';
import { AUDIO_TYPES, type messagingApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { count, cursorPageSchema, id, timestamp } from '../schemas.ts';
import { messagePageSchema, messageSchema, participantSchema, personSchema, reactionSummarySchema } from './chat.ts';
import { mimeEssence } from '../mime.ts';
import type { HttpRoutesFor } from './types.ts';

const AUDIO: ReadonlySet<string> = new Set(AUDIO_TYPES);
const ACCEPT = AUDIO_TYPES.join(', ');
const HEADER = { contentType: 'content-type' } as const;
const DETAIL = { notAudio: 'expected an audio response' } as const;

export const participantPageSchema = cursorPageSchema(participantSchema);
export const contactPageSchema = cursorPageSchema(personSchema);

export const postMessageRequestSchema = z
  .object({
    clientMessageId: z.string().min(1),
    content: z.string(),
    replyToId: id.exactOptional(),
    threadId: id.exactOptional(),
    attachmentIds: z.array(id).readonly().exactOptional(),
  })
  .readonly();

export const updateMessageRequestSchema = z.object({ content: z.string().min(1) }).readonly();

export const deleteMessageResultSchema = z
  .object({ conversationId: id, messageId: id, deletedAt: timestamp })
  .readonly();

export const setReactionRequestSchema = z.object({ emoji: z.string().min(1), reacted: z.boolean() }).readonly();

export const messageReactionsSchema = z
  .object({ messageId: id, reactions: z.array(reactionSummarySchema).readonly() })
  .readonly();

export const markConversationReadRequestSchema = z.object({ messageId: id }).readonly();

export const readStateSchema = z
  .object({ conversationId: id, lastReadMessageId: id.nullable(), unreadCount: count })
  .readonly();

export const readMarkerSchema = z
  .object({ personId: id, readMessageId: id.nullable(), deliveredMessageId: id.nullable() })
  .readonly();

export const readMarkersSchema = z
  .object({ conversationId: id, markers: z.array(readMarkerSchema).readonly() })
  .readonly();

// @gen:schemas

export const messagingHttp = {
  listParticipants: participantPageSchema,
  postMessage: messageSchema,
  updateMessage: messageSchema,
  deleteMessage: deleteMessageResultSchema,
  setReaction: messageReactionsSchema,
  listThreadReplies: messagePageSchema,
  markConversationRead: readStateSchema,
  listReadMarkers: readMarkersSchema,
  // The attachment id is logged; nothing else about the file is.
  fetchAudio: (http, params, ctx) =>
    http.logged('fetchAudio', params.path, ctx, async (signal) => {
      const response = await http.request('fetchAudio', params, signal, { accept: ACCEPT });
      const type = mimeEssence(response.headers.get(HEADER.contentType));
      if (!AUDIO.has(type)) throw new ApiFailure(http.detail('unknown', DETAIL.notAudio, response));
      let blob: Blob;
      try {
        blob = await response.blob();
      } catch (error) {
        throw http.networkFailure(error, signal);
      }
      return blob.type === type ? blob : blob.slice(0, blob.size, type);
    }),
  listContacts: contactPageSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof messagingApi>;
