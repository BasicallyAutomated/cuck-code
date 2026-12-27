/**
 * Export switched off (config/capabilities.ts › export): no Export… item in the conversation's More menu (which
 * still holds the conversation actions), no print route, and no export request. The document page's half lives with
 * the documents feature (tests/unit/features/documents/export-off.test.tsx), so removing that tab takes it.
 */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useConversationExport, useDocumentExport } from '../../../src/app/export/use-export.tsx';
import { buildRoutes, printRoutes } from '../../../src/app/router.tsx';
import { t } from '../../../src/copy/index.ts';
import { MESSENGER_IDS } from '../../../src/mocks/messaging.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../chat/harness.tsx';
import { openConversation, waitForMessages } from '../features/chat/conversation.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    messaging: { enabled: true },
    export: { conversations: false, documents: false, pdf: false },
    chat: { conversationActions: true },
  }),
);

stubJsdomScrollerHeight();

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

describe('export off', () => {
  it('the hooks give nothing and there is no print route', () => {
    expect(renderHook(() => useConversationExport()).result.current).toBeNull();
    expect(renderHook(() => useDocumentExport()).result.current).toBeNull();
    expect(printRoutes()).toEqual([]);
    expect(JSON.stringify(buildRoutes(false))).not.toContain('print');
  });

  it('the conversation menu has no Export…', async () => {
    const env = createChatTestEnv();
    // A messenger conversation: the chat store's view draws those only since one chat step 17 (owner-approved test
    // update; an assistant chat is the one chat's surface).
    openConversation(env, MESSENGER_IDS.alex);
    await waitForMessages(8);
    fireEvent.click(screen.getByRole('button', { name: t('chat.thread.actions') }));
    await screen.findByRole('menuitem', { name: t('chat.sidebar.actions.rename') });
    expect(screen.queryByRole('menuitem', { name: t('exporting.action') })).toBeNull();
    const log = await env.apiHandle.requestLog();
    expect(log.filter((entry) => entry.endpoint === 'listMessages').length).toBeLessThanOrEqual(1);
  });
});
