/** messaging: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  CursorPage,
  DeleteMessageResult,
  MarkConversationReadRequest,
  MessageReactions,
  Participant,
  Person,
  PostMessageRequest,
  ReadMarker,
  ReadMarkers,
  ReadState,
  SetReactionRequest,
  UpdateMessageRequest,
} from '../../../../src/api/contract/index.ts';
import {
  contactPageSchema,
  deleteMessageResultSchema,
  markConversationReadRequestSchema,
  messageReactionsSchema,
  participantPageSchema,
  postMessageRequestSchema,
  readMarkerSchema,
  readMarkersSchema,
  readStateSchema,
  setReactionRequestSchema,
  updateMessageRequestSchema,
} from '../../../../src/api/worker/http/messaging.ts';

describe('messaging schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof participantPageSchema>>().toEqualTypeOf<CursorPage<Participant>>();
    expectTypeOf<z.infer<typeof postMessageRequestSchema>>().toEqualTypeOf<PostMessageRequest>();
    expectTypeOf<z.infer<typeof updateMessageRequestSchema>>().toEqualTypeOf<UpdateMessageRequest>();
    expectTypeOf<z.infer<typeof deleteMessageResultSchema>>().toEqualTypeOf<DeleteMessageResult>();
    expectTypeOf<z.infer<typeof setReactionRequestSchema>>().toEqualTypeOf<SetReactionRequest>();
    expectTypeOf<z.infer<typeof messageReactionsSchema>>().toEqualTypeOf<MessageReactions>();
    expectTypeOf<z.infer<typeof markConversationReadRequestSchema>>().toEqualTypeOf<MarkConversationReadRequest>();
    expectTypeOf<z.infer<typeof readStateSchema>>().toEqualTypeOf<ReadState>();
    expectTypeOf<z.infer<typeof readMarkerSchema>>().toEqualTypeOf<ReadMarker>();
    expectTypeOf<z.infer<typeof readMarkersSchema>>().toEqualTypeOf<ReadMarkers>();
    expectTypeOf<z.infer<typeof contactPageSchema>>().toEqualTypeOf<CursorPage<Person>>();
    // @gen:schema-types
  });
});
