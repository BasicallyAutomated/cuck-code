/** Sharing (an app-level contract): each HTTP schema infers exactly its contract interface. The organisations' half went in L.11. */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  ConversationShare,
  NotificationSubject,
  ShareConversationRequest,
  SharedConversation,
  ShareLink,
} from '../../../src/api/contract/index.ts';
import { notificationSubjectSchema } from '../../../src/api/worker/http/notifications.ts';
import {
  conversationShareSchema,
  shareConversationRequestSchema,
  sharedConversationSchema,
  shareLinkSchema,
} from '../../../src/api/worker/http/sharing.ts';

describe('sharing schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof shareLinkSchema>>().toEqualTypeOf<ShareLink>();
    expectTypeOf<z.infer<typeof conversationShareSchema>>().toEqualTypeOf<ConversationShare>();
    expectTypeOf<z.infer<typeof shareConversationRequestSchema>>().toEqualTypeOf<ShareConversationRequest>();
    expectTypeOf<z.infer<typeof sharedConversationSchema>>().toEqualTypeOf<SharedConversation>();
    expectTypeOf<z.infer<typeof notificationSubjectSchema>>().toEqualTypeOf<NotificationSubject>();
  });
});
