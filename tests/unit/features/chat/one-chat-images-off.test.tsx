/**
 * `media.imageGeneration` off on a chat on sessions: a reply's `image_generation` part is passed over (no picture card,
 * no generation request), while the reply's words still show.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { t } from '../../../../src/copy/index.ts';
import { SEED_GENERATIONS } from '../../../../src/mocks/images.mock.ts';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { createChatTestEnv } from '../../chat/harness.tsx';
import { openChatWithReply } from './one-chat-reply.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    media: { imageGeneration: false },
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

describe('media.imageGeneration off on a chat on sessions', () => {
  it('pins the switch off', () => {
    expect(CAPABILITIES.media.imageGeneration).toBe(false);
  });

  it('a reply’s generated pictures draw no card; its words show', async () => {
    if (seeded === undefined) throw new Error('a seeded generation expected');
    const env = createChatTestEnv();
    const getGeneration = vi.spyOn(env.services.api, 'getImageGeneration');
    await openChatWithReply([{ type: 'image_generation', generationId: seeded.id, prompt: seeded.prompt }], {}, env);
    expect(await screen.findByText('Here it is.', {}, { timeout: 8000 })).toBeTruthy();
    expect(
      screen.queryByRole('group', { name: t('media.generation.variations', { prompt: seeded.prompt }) }),
    ).toBeNull();
    expect(getGeneration).not.toHaveBeenCalled();
  });
});
