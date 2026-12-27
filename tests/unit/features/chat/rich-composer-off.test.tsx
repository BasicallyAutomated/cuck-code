/**
 * The composer with `chat.richComposer` off (the default): the plain ComposerField text area, never the rich-text
 * editor (and so never its lazy chunk). On: rich-composer.test.tsx.
 * Since one chat step 17 (owner-approved test update) this is the new chat's composer, the one the Chat tab keeps.
 */
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openNewChat, screen } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { richComposer: false } }),
);

stubJsdomScrollerHeight();

class NoResizeObserver {
  observe(): void {
    // jsdom lays nothing out.
  }
  unobserve(): void {
    // Nothing observed.
  }
  disconnect(): void {
    // Nothing observed.
  }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoResizeObserver);
});

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.unstubAllGlobals();
});

describe('the composer, rich text off', () => {
  it('is the plain text field', async () => {
    const env = createChatTestEnv();
    openNewChat(env);
    await screen.findByRole('textbox', { name: t('chat.composer.label') });
    const field = screen.getByRole('textbox', { name: t('chat.composer.label') });
    expect(field.tagName).toBe('TEXTAREA');
    expect(document.querySelector('[data-ui="rich-text-editor"]')).toBeNull();
  });
});
