/**
 * The sample data's own person: the one person the app acts as (the mock session, ./auth.mock.ts), as the people
 * directory and the media proxy know them. L.11 removed the profile (`GET /v1/me`); this is what the other mocks
 * still need of it: an id, a name, an email and a picture the media proxy serves.
 */
import type { MockMedia } from './chat.mock.ts';

/** The remote URL of the person's picture; MockBackend.fetchImage answers it with PROFILE_AVATAR_MEDIA. */
export const PROFILE_AVATAR_URL = 'https://example.com/avatars/me.png';

export const MOCK_PERSON = {
  id: 'user-001',
  displayName: 'Robin Ashby',
  email: 'robin.ashby@example.com',
  avatarUrl: PROFILE_AVATAR_URL,
} as const;

/**
 * The avatar: a 96×96 PNG of a soft abstract portrait (a slate head and shoulders on a warm dawn-to-sky
 * gradient), square so it crops cleanly to a circle. PNG because the media proxy never serves SVG
 * (MEDIA_PROXY_TYPES).
 */
export const PROFILE_AVATAR_MEDIA: MockMedia = {
  mimeType: 'image/png',
  base64:
    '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',
};
