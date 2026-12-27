/**
 * The runtime schemas (src/api/worker/schemas.ts) and the contract interfaces (src/api/contract) are the
 * same types — proven at compile time — and every mock variant the backend can serve validates against
 * them (so the stub data really is a valid first draft of the contract).
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import {
  MEDIA_PROXY_TYPES,
  type ApiError,
  type ApiErrorBody,
  type Conversation,
  type ConversationSummary,
  type CreateConversationRequest,
  type CursorPage,
  type DashboardWidget,
  type MetricFormat,
  type Message,
  type RegenerateMessageRequest,
  type SendMessageRequest,
  type Settings,
  type SettingsPatch,
  type StatWidget,
  type StreamEvent,
  type TimeSeriesWidget,
  type AppNotification,
  type Attachment,
  type MarkNotificationsReadRequest,
  type MessagePart,
  type NotificationCount,
  type Participant,
  type Person,
  type ReactionSummary,
  type RealtimeEvent,
  type RealtimeServerFrame,
  type Session,
  type UploadSession,
  type ServiceStatusQuery,
  ENDPOINT_IDS,
  endpointDef,
} from '../../../src/api/contract/index.ts';
import { apiErrorBodySchema, apiErrorSchema, isPathSafeId } from '../../../src/api/worker/schemas.ts';
import { sessionSchema } from '../../../src/api/worker/http/auth.ts';
import { serviceStatusQuerySchema } from '../../../src/api/worker/http/lifecycle.ts';
import {
  conversationPageSchema,
  conversationSchema,
  conversationSummarySchema,
  createConversationRequestSchema,
  messagePageSchema,
  messagePartSchema,
  messageSchema,
  participantSchema,
  personSchema,
  reactionSummarySchema,
  regenerateMessageRequestSchema,
  sendMessageRequestSchema,
  streamEventSchema,
} from '../../../src/api/worker/http/chat.ts';
import {
  dashboardWidgetSchema,
  metricFormatSchema,
  statWidgetSchema,
  timeSeriesWidgetSchema,
} from '../../../src/api/worker/http/widgets.ts';
import {
  markNotificationsReadRequestSchema,
  notificationCountSchema,
  notificationPageSchema,
  notificationSchema,
} from '../../../src/api/worker/http/notifications.ts';
import { realtimeEventSchema, realtimeServerFrameSchema } from '../../../src/api/worker/http/realtime.ts';
import { settingsPatchSchema, settingsSchema } from '../../../src/api/worker/http/settings.ts';
import { attachmentSchema, uploadSessionSchema } from '../../../src/api/worker/http/uploads.ts';
import { loadHttpRoutes } from '../../../src/api/worker/http/routes.ts';
import { MOCK_CONVERSATION_IDS, generateThread } from '../../../src/mocks/chat.mock.ts';
import { backendErrors } from '../../../src/mocks/errors.ts';
import { createMockDataset } from '../../../src/mocks/index.ts';
import { PROFILE_AVATAR_MEDIA } from '../../../src/mocks/person.mock.ts';
import { SAMPLE_SETTINGS_PATCH } from '../../../src/mocks/settings.mock.ts';
import type { MockStreamVariants } from '../../../src/mocks/types.ts';

describe('schemas ⇄ contract interfaces (compile-time equality)', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof apiErrorBodySchema>>().toEqualTypeOf<ApiErrorBody>();
    expectTypeOf<z.infer<typeof apiErrorSchema>>().toEqualTypeOf<ApiError>();
    expectTypeOf<z.infer<typeof conversationSummarySchema>>().toEqualTypeOf<ConversationSummary>();
    expectTypeOf<z.infer<typeof conversationSchema>>().toEqualTypeOf<Conversation>();
    expectTypeOf<z.infer<typeof messageSchema>>().toEqualTypeOf<Message>();
    expectTypeOf<z.infer<typeof settingsSchema>>().toEqualTypeOf<Settings>();
    expectTypeOf<z.infer<typeof settingsPatchSchema>>().toEqualTypeOf<SettingsPatch>();
    expectTypeOf<z.infer<typeof metricFormatSchema>>().toEqualTypeOf<MetricFormat>();
    expectTypeOf<z.infer<typeof dashboardWidgetSchema>>().toEqualTypeOf<DashboardWidget>();
    expectTypeOf<z.infer<typeof statWidgetSchema>>().toEqualTypeOf<StatWidget>();
    expectTypeOf<z.infer<typeof timeSeriesWidgetSchema>>().toEqualTypeOf<TimeSeriesWidget>();
    expectTypeOf<z.infer<typeof streamEventSchema>>().toEqualTypeOf<StreamEvent>();
    expectTypeOf<z.infer<typeof createConversationRequestSchema>>().toEqualTypeOf<CreateConversationRequest>();
    expectTypeOf<z.infer<typeof sendMessageRequestSchema>>().toEqualTypeOf<SendMessageRequest>();
    expectTypeOf<z.infer<typeof regenerateMessageRequestSchema>>().toEqualTypeOf<RegenerateMessageRequest>();
    expectTypeOf<z.infer<typeof conversationPageSchema>>().toEqualTypeOf<CursorPage<ConversationSummary>>();
    expectTypeOf<z.infer<typeof messagePageSchema>>().toEqualTypeOf<CursorPage<Message>>();
    // Contract groundwork: people, message parts, notifications, auth, uploads, realtime.
    expectTypeOf<z.infer<typeof personSchema>>().toEqualTypeOf<Person>();
    expectTypeOf<z.infer<typeof participantSchema>>().toEqualTypeOf<Participant>();
    expectTypeOf<z.infer<typeof messagePartSchema>>().toEqualTypeOf<MessagePart>();
    expectTypeOf<z.infer<typeof reactionSummarySchema>>().toEqualTypeOf<ReactionSummary>();
    expectTypeOf<z.infer<typeof attachmentSchema>>().toEqualTypeOf<Attachment>();
    expectTypeOf<z.infer<typeof uploadSessionSchema>>().toEqualTypeOf<UploadSession>();
    expectTypeOf<z.infer<typeof notificationSchema>>().toEqualTypeOf<AppNotification>();
    expectTypeOf<z.infer<typeof notificationPageSchema>>().toEqualTypeOf<CursorPage<AppNotification>>();
    expectTypeOf<z.infer<typeof notificationCountSchema>>().toEqualTypeOf<NotificationCount>();
    expectTypeOf<z.infer<typeof markNotificationsReadRequestSchema>>().toEqualTypeOf<MarkNotificationsReadRequest>();
    expectTypeOf<z.infer<typeof sessionSchema>>().toEqualTypeOf<Session>();
    expectTypeOf<z.infer<typeof serviceStatusQuerySchema>>().toEqualTypeOf<ServiceStatusQuery>();
    expectTypeOf<z.infer<typeof realtimeEventSchema>>().toEqualTypeOf<RealtimeEvent>();
    expectTypeOf<z.infer<typeof realtimeServerFrameSchema>>().toEqualTypeOf<RealtimeServerFrame>();
  });

  it('rejects what the interfaces reject at runtime too', () => {
    const message = generateThread(1, 2, MOCK_CONVERSATION_IDS.welcome)[1];
    expect(messageSchema.safeParse({ ...message, position: 0 }).success).toBe(false);
    expect(messageSchema.safeParse({ ...message, role: 'system' }).success).toBe(false);
    expect(messageSchema.safeParse({ ...message, clientMessageId: undefined }).success).toBe(false);
    expect(
      apiErrorSchema.safeParse({ error: { code: 'teapot', message: '', retryable: false, requestId: '' } }).success,
    ).toBe(false);
    expect(streamEventSchema.safeParse({ type: 'message.delta', messageId: 'm', seq: -1, delta: 'x' }).success).toBe(
      false,
    );
    expect(settingsPatchSchema.safeParse({ general: { sendOnEnter: 'yes' } }).success).toBe(false);
  });

  it('ids stay opaque but are never empty or a URL dot segment (they become path parameters)', () => {
    const message = generateThread(1, 2, MOCK_CONVERSATION_IDS.welcome)[1];
    for (const unsafe of ['', '.', '..']) {
      expect(messageSchema.safeParse({ ...message, id: unsafe }).success, unsafe).toBe(false);
      expect(messageSchema.safeParse({ ...message, conversationId: unsafe }).success, unsafe).toBe(false);
      expect(
        streamEventSchema.safeParse({ type: 'message.delta', messageId: unsafe, seq: 1, delta: 'x' }).success,
        unsafe,
      ).toBe(false);
      expect(isPathSafeId(unsafe), unsafe).toBe(false);
    }
    for (const opaque of ['...', '.a', 'a.', '%2e%2e', 'a/b', 'conv 1', '会话']) {
      expect(messageSchema.safeParse({ ...message, id: opaque }).success, opaque).toBe(true);
      expect(isPathSafeId(opaque), opaque).toBe(true);
    }
  });
});

/** The image type a file's magic bytes declare (enough to tell MEDIA_PROXY_TYPES apart), or null. */
function sniffImageType(base64: string): string | null {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 12) === 'ftypavif') return 'image/avif';
  return null;
}

function expectValidScript(script: MockStreamVariants): void {
  for (const events of [script.populated, script.empty, script.errorMidStream]) {
    for (const event of events) expect(streamEventSchema.parse(event)).toEqual(event);
  }
  expect(apiErrorSchema.parse(script.errorBeforeStart)).toEqual(script.errorBeforeStart);
  expect(script.loading.firstTokenDelayMs).toBeGreaterThan(0);
}

describe.each([1, 42])('every mock variant validates against the contract (seed %i)', (seed) => {
  const { endpoints, conversations, errors } = createMockDataset(seed);

  it('core list and read endpoints (all four variants; feature endpoints: the generic test below)', () => {
    const pageVariants = [
      [endpoints.listConversations, conversationPageSchema],
      [endpoints.listMessages, messagePageSchema],
    ] as const;
    for (const [variants, schema] of pageVariants) {
      expect(schema.parse(variants.populated)).toEqual(variants.populated);
      expect(schema.parse(variants.empty)).toEqual(variants.empty);
      expect(apiErrorSchema.parse(variants.error)).toEqual(variants.error);
      expect(variants.loading.delayMs).toBeGreaterThan(0);
    }
    for (const variant of [endpoints.getConversation.populated, endpoints.getConversation.empty]) {
      expect(conversationSchema.parse(variant)).toEqual(variant);
    }
    expect(settingsSchema.parse(endpoints.getSettings.populated)).toEqual(endpoints.getSettings.populated);
    expect(settingsSchema.parse(endpoints.getSettings.empty)).toEqual(endpoints.getSettings.empty);
    // The read endpoints' error and loading variants (proxyMedia's payloads have their own test below).
    for (const variants of [endpoints.getConversation, endpoints.getSettings, endpoints.proxyMedia]) {
      expect(apiErrorSchema.parse(variants.error)).toEqual(variants.error);
      expect(variants.loading.delayMs).toBeGreaterThan(0);
    }
    for (const record of conversations) expect(conversationSchema.parse(record)).toEqual(record);
  });

  it('mutation variants', () => {
    expect(conversationSchema.parse(endpoints.createConversation.success)).toEqual(
      endpoints.createConversation.success,
    );
    expect(messageSchema.parse(endpoints.sendMessage.mutation.success)).toEqual(endpoints.sendMessage.mutation.success);
    expect(messageSchema.parse(endpoints.regenerateMessage.mutation.success)).toEqual(
      endpoints.regenerateMessage.mutation.success,
    );
    expect(settingsSchema.parse(endpoints.updateSettings.success)).toEqual(endpoints.updateSettings.success);
    expect(settingsPatchSchema.parse(SAMPLE_SETTINGS_PATCH)).toEqual(SAMPLE_SETTINGS_PATCH);
    expect(endpoints.cancelMessage.success).toBeNull();
    for (const variants of [
      endpoints.createConversation,
      endpoints.sendMessage.mutation,
      endpoints.regenerateMessage.mutation,
      endpoints.cancelMessage,
      endpoints.updateSettings,
    ]) {
      expect(apiErrorSchema.parse(variants.error)).toEqual(variants.error);
    }
    for (const error of Object.values(errors)) expect(apiErrorSchema.parse(error)).toEqual(error);
    expect(backendErrors).toBe(errors);
  });

  it('media proxy placeholders are raster types HttpBackend accepts, and their bytes are that type', () => {
    const { populated, empty, error, loading } = endpoints.proxyMedia;
    for (const media of [populated, empty, PROFILE_AVATAR_MEDIA]) {
      expect(MEDIA_PROXY_TYPES).toContain(media.mimeType);
      expect(sniffImageType(media.base64)).toBe(media.mimeType);
    }
    expect(apiErrorSchema.parse(error)).toEqual(error);
    expect(loading.delayMs).toBeGreaterThan(0);
  });

  it('stream scripts (every event of every variant)', () => {
    expectValidScript(endpoints.sendMessage.stream);
    expectValidScript(endpoints.regenerateMessage.stream);
  });

  it('generated threads, including both ends of the 10,000-message thread', () => {
    for (const record of conversations) {
      if (record.messageCount > 400) continue;
      const thread = generateThread(seed, record.messageCount, record.id);
      expect(messagePageSchema.parse({ data: thread, prevCursor: null, nextCursor: null }).data).toEqual(thread);
    }
    const huge = generateThread(seed, 10_000, MOCK_CONVERSATION_IDS.huge);
    for (const message of [...huge.slice(0, 200), ...huge.slice(-200)]) {
      expect(messageSchema.parse(message)).toEqual(message);
    }
  });
});

describe('every request endpoint (generic: a new endpoint is covered without editing this file)', () => {
  const { endpoints } = createMockDataset(1);

  it('has mock variants that validate against its HTTP route schema', async () => {
    const routes: Readonly<Record<string, unknown>> = await loadHttpRoutes();
    for (const id of ENDPOINT_IDS) {
      if (endpointDef(id).kind !== 'request') continue;
      const route: unknown = routes[id];
      expect(route, id).toBeDefined();
      const variants = endpoints[id] as Readonly<Record<string, unknown>>;
      expect(apiErrorSchema.parse(variants['error']), id).toEqual(variants['error']);
      // Custom routes (a Blob, the auth token handling) are covered by http-backend.test.ts.
      if (typeof route === 'function') continue;
      const schema = route as z.ZodType;
      for (const name of ['populated', 'empty', 'success']) {
        if (!(name in variants)) continue;
        expect(schema.parse(variants[name]), `${id}.${name}`).toEqual(variants[name]);
      }
    }
  });

  it('realtime frames and the session validate', () => {
    const message = generateThread(1, 2, MOCK_CONVERSATION_IDS.welcome)[1];
    const frame = { kind: 'event', cursor: 'c1', event: { type: 'message.created', message } };
    expect(realtimeServerFrameSchema.parse(frame)).toEqual(frame);
    expect(realtimeServerFrameSchema.safeParse({ kind: 'event', cursor: '', event: frame.event }).success).toBe(false);
    expect(realtimeEventSchema.safeParse({ type: 'typing', conversationId: 'c', personId: 'p' }).success).toBe(false);
    const session = endpoints.getSession.populated;
    expect(sessionSchema.parse(session)).toEqual(session);
  });
});
