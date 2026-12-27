/**
 * The core of the mock dataset: the variants of the fragments on api.worker's boot path (the core entries of
 * src/api/worker/mock/fragments.ts: the shell and the chat), with the conversations, the messenger seed and the
 * backend errors the core serves. MockBackend builds only this at start-up; every other fragment brings its own
 * variants (`MockFragment.data`) when it loads. ./index.ts composes the complete dataset (tests, types).
 */
import { createAuthMocks } from './auth.mock.ts';
import { createBillingMocks } from './billing.mock.ts';
import { createCallsMocks } from './calls.mock.ts';
import { createChatMocks, createConversationMutation, proxyMediaMock } from './chat.mock.ts';
import { createDisplayPreferencesMocks } from './display-preferences.mock.ts';
import { backendErrors } from './errors.ts';
import { createFlagsMocks } from './flags.mock.ts';
import { createLifecycleMocks } from './lifecycle.mock.ts';
import { createMessagingMocks } from './messaging.mock.ts';
import { createModelMocks } from './models.ts';
import { createModerationMocks } from './moderation.mock.ts';
import { createNotificationMocks } from './notifications.mock.ts';
import { realtimeMock } from './realtime.mock.ts';
import { settingsMock, updateSettingsMutation } from './settings.mock.ts';
import { createUploadMocks } from './uploads.mock.ts';
import { createPlaybackMocks } from './video.mock.ts';
import { createVoiceMocks } from './voice.mock.ts';

export function createCoreMockDataset(seed: number) {
  const messaging = createMessagingMocks();
  const chat = createChatMocks(seed, messaging.seed.conversations);
  return {
    /** Variants per endpoint (the scenario grammar's `endpointId:variant` addresses these). */
    endpoints: {
      ...chat.endpoints,
      createConversation: createConversationMutation,
      getSettings: settingsMock,
      updateSettings: updateSettingsMutation,
      proxyMedia: proxyMediaMock,
      // The 3D model proxy (the media API, capability `threeD`).
      ...createModelMocks(),
      ...createNotificationMocks(),
      ...createAuthMocks(),
      ...createUploadMocks(),
      realtime: realtimeMock,
      ...messaging.endpoints,
      ...createVoiceMocks(),
      ...createCallsMocks(),
      ...createPlaybackMocks(),
      ...createBillingMocks(),
      ...createFlagsMocks(),
      ...createLifecycleMocks(),
      ...createDisplayPreferencesMocks(),
      ...createModerationMocks(),
    },
    /** Full conversation records (the list variant holds their summaries). */
    conversations: chat.conversations,
    /** Messenger mode: the messenger conversations' threads, thread replies, read markers and reactions. */
    messaging: { ...messaging.seed, errors: messaging.errors },
    errors: backendErrors,
  };
}
