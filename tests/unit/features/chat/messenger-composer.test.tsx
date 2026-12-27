/**
 * One chat plan item "the Chat Composer becomes messenger-only": the Chat tab's own Composer
 * (src/features/chat/composer/Composer.tsx) draws the messenger's field only, whatever it is given (no agent line, no
 * options menu); New chat writes in the session composer (./new-chat-composer.test.tsx).
 *
 * Negative control: the Chat tab's Composer drew the one chat composer line (with its options) for anything that was
 * not a messenger conversation.
 */
import { cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Composer } from '../../../../src/features/chat/composer/Composer.tsx';
import { createChatUiStore } from '../../../../src/features/chat/state/ui-store.ts';
import { createSafeStorage } from '../../../../src/lib/storage.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import { screen } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    chat: { richComposer: false },
  }),
);

afterEach(cleanup);

describe('the Chat composer is messenger-only', () => {
  it('the Chat composer draws the messenger field only: no agent line, no options menu', async () => {
    const ui = createChatUiStore(createSafeStorage(() => null));
    render(
      <TestProviders services={createTestServices()}>
        <Composer
          draftKey="c1"
          store={ui.store}
          canSend
          touch={false}
          sendOnEnter
          onSend={() => true}
          textAreaRef={createRef()}
          actionRef={createRef()}
        />
      </TestProviders>,
    );
    expect(await screen.findByRole('textbox', { name: t('chat.composer.label') })).toBeTruthy();
    expect(document.querySelector('[data-ui="agent-composer"]')).toBeNull();
    expect(document.querySelector('[data-ui="composer-menu-trigger"]')).toBeNull();
    ui.dispose();
  });
});
