/** chat: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  Conversation,
  DeleteConversationResult,
  EditMessageRequest,
  ListModelsResult,
  ModelInfo,
  RegenerateMessageRequest,
  SelectMessageVersionResult,
  SendMessageRequest,
  SetMessageFeedbackRequest,
  SetMessageFeedbackResult,
  StopMessageResult,
  UpdateConversationRequest,
} from '../../../../src/api/contract/index.ts';
import {
  conversationSchema,
  deleteConversationResultSchema,
  editMessageRequestSchema,
  listModelsResultSchema,
  modelInfoSchema,
  regenerateMessageRequestSchema,
  selectMessageVersionResultSchema,
  sendMessageRequestSchema,
  setMessageFeedbackRequestSchema,
  setMessageFeedbackResultSchema,
  stopMessageResultSchema,
  updateConversationRequestSchema,
} from '../../../../src/api/worker/http/chat.ts';

describe('chat schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof modelInfoSchema>>().toEqualTypeOf<ModelInfo>();
    expectTypeOf<z.infer<typeof listModelsResultSchema>>().toEqualTypeOf<ListModelsResult>();
    expectTypeOf<z.infer<typeof conversationSchema>>().toEqualTypeOf<Conversation>();
    expectTypeOf<z.infer<typeof updateConversationRequestSchema>>().toEqualTypeOf<UpdateConversationRequest>();
    expectTypeOf<z.infer<typeof deleteConversationResultSchema>>().toEqualTypeOf<DeleteConversationResult>();
    expectTypeOf<z.infer<typeof setMessageFeedbackResultSchema>>().toEqualTypeOf<SetMessageFeedbackResult>();
    expectTypeOf<z.infer<typeof setMessageFeedbackRequestSchema>>().toEqualTypeOf<SetMessageFeedbackRequest>();
    expectTypeOf<z.infer<typeof selectMessageVersionResultSchema>>().toEqualTypeOf<SelectMessageVersionResult>();
    expectTypeOf<z.infer<typeof editMessageRequestSchema>>().toEqualTypeOf<EditMessageRequest>();
    expectTypeOf<z.infer<typeof sendMessageRequestSchema>>().toEqualTypeOf<SendMessageRequest>();
    expectTypeOf<z.infer<typeof regenerateMessageRequestSchema>>().toEqualTypeOf<RegenerateMessageRequest>();
    expectTypeOf<z.infer<typeof stopMessageResultSchema>>().toEqualTypeOf<StopMessageResult>();
    // @gen:schema-types
  });
});
