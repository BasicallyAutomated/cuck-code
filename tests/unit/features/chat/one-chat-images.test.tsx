/**
 * Pictures on a chat on sessions (`media.imageGeneration`): a reply's `image_generation` part draws the shared
 * generation card (src/app/images/GenerationCard.tsx: its pictures, choose, Upscale, Regenerate) where it came in the
 * reply. Over the real one-chat surface in the Chat tab's SessionThread and the mock's seeded generations.
 *
 * Negative control: after one chat step 17 the Chat tab's chats drew no picture card (the part was passed over).
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { t } from '../../../../src/copy/index.ts';
import { SEED_GENERATIONS } from '../../../../src/mocks/images.mock.ts';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    media: { imageGeneration: true },
  }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

const seeded = SEED_GENERATIONS.at(-1);

describe('pictures on a chat on sessions', () => {
  it('pins the switch on', () => {
    expect(CAPABILITIES.media.imageGeneration).toBe(true);
  });

  it('a reply’s generated pictures show their card with its actions', async () => {
    if (seeded === undefined) throw new Error('a seeded generation expected');
    await openChatWithReply([{ type: 'image_generation', generationId: seeded.id, prompt: seeded.prompt }]);
    expect(
      await screen.findByRole(
        'group',
        { name: t('media.generation.variations', { prompt: seeded.prompt }) },
        { timeout: 8000 },
      ),
    ).toBeTruthy();
    expect(await screen.findByRole('button', { name: t('media.generation.upscale') })).toBeTruthy();
  });
});
