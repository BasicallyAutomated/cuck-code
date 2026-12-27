/**
 * The model picked on the New chat screen carries into the chat on sessions (one chat, lane 15d item 6): the first
 * message starts the projectless chat with that model (`startProjectlessChat { modelId }`), the one its replies then
 * run on; with no pick, the start names none (the defaults answer). Against the in-process mock backend.
 *
 * Negative control: before this, the start named no model, so the chat answered on the defaults whatever was picked.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CodeSession } from '../../../../src/api/contract/index.ts';
import { NewChatView } from '../../../../src/features/chat/NewChatView.tsx';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { modelPicker: true },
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

async function startWith(pick: string | null) {
  const env = createChatTestEnv();
  if (pick !== null) env.runtime.ui.store.getState().setModel(pick);
  const start = vi.spyOn(env.services.api, 'startProjectlessChat');
  render(
    <TestProviders services={env.services}>
      <MemoryRouter initialEntries={['/chat']}>
        <NewChatView
          initialFocus={null}
          compact={false}
          touch={false}
          sendOnEnter
          composerRef={createRef()}
          scopeRef={createRef()}
          composerShortcuts=""
          short={false}
        />
      </MemoryRouter>
    </TestProviders>,
  );
  const field = await screen.findByRole('textbox');
  fireEvent.change(field, { target: { value: 'Plan a trip' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => {
    expect(start).toHaveBeenCalledTimes(1);
  });
  const chat = (await start.mock.results[0]?.value) as CodeSession;
  return { request: start.mock.calls[0]?.[0], chat };
}

describe('New chat’s model on sessions', () => {
  it('starts the chat with the model picked on the New chat screen, kept on its session', async () => {
    const { request, chat } = await startWith('model-picked');
    expect(request).toEqual(expect.objectContaining({ modelId: 'model-picked' }));
    expect(chat.modelId).toBe('model-picked');
  });

  it('names no model when none was picked', async () => {
    const { request } = await startWith(null);
    expect(request).not.toHaveProperty('modelId');
  });
});
